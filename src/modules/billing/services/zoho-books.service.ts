import { randomBytes } from "node:crypto";

import {
  ZohoError,
  type ZohoAccess,
  type ZohoInvoiceSummary,
  type ZohoLedgerApi,
  type ZohoPaymentMode,
  type ZohoPaymentSummary,
} from "../../../integrations/zoho/zoho-books.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import {
  ZohoActionNotAllowedError,
  ZohoBusyError,
  ZohoNotConfiguredError,
  ZohoRateLimitedError,
  ZohoRejectedError,
} from "../errors/billing.errors.js";
import type {
  ZohoBooksInvoice,
  ZohoBooksInvoiceQuery,
  ZohoBooksMirrorState,
  ZohoBooksPayment,
  ZohoBooksPaymentQuery,
  ZohoBooksRunKind,
  ZohoBooksStore,
} from "../types/zoho-books.types.js";
import { ZohoBooksAnalytics, type ZohoBooksOverview } from "./zoho-books-analytics.js";
import type { ZohoConnectionService } from "./zoho-connection.service.js";

/** Zoho allows ~100 calls a minute: one page every 0.7 s stays well under it. */
const PAGE_PAUSE_MS = 700;
/** a recent refresh stops at the first page with nothing new, and reads at most this many */
const RECENT_PAGES = 5;
/** a full refresh reads at most 100 pages of 200 (20,000 rows) of each */
const FULL_PAGES = 100;
/** a run whose heartbeat is older than this died; another may take over */
const STALE_RUN_MS = 5 * 60_000;
/** everything is read again once a day, which also drops rows deleted in Zoho */
const FULL_EVERY_MS = 24 * 3_600_000;
/** staff may start a full refresh by hand at most this often */
const MANUAL_FULL_GAP_MS = 15 * 60_000;
/** one console reminder per invoice per 12 hours, whoever clicks */
const REMINDER_GAP_MS = 12 * 3_600_000;
/** the analytics read at most this many rows of each */
const ANALYTICS_CAP = 20_000;

const ymd = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const paise = (rupees: number) => Math.round(rupees * 100);

export interface ZohoBooksStatus extends ZohoBooksMirrorState {
  /** false until the first full refresh finished: the figures are not complete yet */
  ready: boolean;
}

/**
 * One more Zoho list the refresh copies along with invoices and payments (credit notes,
 * recurring invoices, expenses). Its own failure is logged and noted on it; it doesn't stop the
 * invoices and payments, except Zoho's call limit, which stops the whole run.
 */
export interface ZohoBooksMirrorSection<T = unknown> {
  name: string;
  page(api: ZohoLedgerApi, access: ZohoAccess, orgId: string, page: number): Promise<{ items: T[]; hasMore: boolean }>;
  /** saves a page; answers how many rows were new or changed */
  save(rows: T[], run: string): Promise<number>;
  /** after a complete full read: removes rows deleted in Zoho */
  removeNotSeen(run: string): Promise<number>;
  /** after each run that reached it: null = read fine */
  finished(error: string | null): Promise<void>;
}

export interface RecordPaymentInput {
  amountPaise: number;
  /** YYYY-MM-DD */
  date: string;
  mode: ZohoPaymentMode;
  referenceNumber: string;
  description: string;
}

/**
 * The console's Zoho Books dashboard: a local copy of every invoice and payment (Zoho has no
 * reports API and a daily call limit), the figures worked out from it, and the money actions
 * staff take on an invoice. Every action goes to Zoho first; the copy is then updated from
 * Zoho's answer, so it never says something Zoho doesn't.
 *
 * Safety (SERVER-SAFETY.md): one refresh at a time across servers (a lease with a heartbeat),
 * pages paced under Zoho's limit, a cap on pages and rows, a stop on "too many calls", and a
 * per-invoice guard so a double click acts once.
 */
export class ZohoBooksService {
  private readonly inFlight = new Set<string>();
  private readonly holder = `${process.pid}-${randomBytes(4).toString("hex")}`;
  private readonly sections: ZohoBooksMirrorSection[] = [];

  constructor(
    private readonly store: ZohoBooksStore,
    private readonly connection: ZohoConnectionService,
    private readonly api: ZohoLedgerApi | null,
    /** after a payment is recorded: lets billing renew a plan the invoice pays for */
    private readonly afterPaid: (invoiceId: string) => Promise<unknown>,
    private readonly gstPercent: () => Promise<number>,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
    private readonly pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  // ─── the copy ──────────────────────────────────────────────────────────────────────────

  /** Adds a Zoho list to every refresh, read after invoices and payments. */
  addSection<T>(section: ZohoBooksMirrorSection<T>): void {
    this.sections.push(section as ZohoBooksMirrorSection);
  }

  async status(): Promise<ZohoBooksStatus> {
    const state = await this.store.mirrorState();
    return { ...state, ready: state.lastFullAt !== null };
  }

  /**
   * The 30-minute tick: a full read when the last one is a day old (or never ran), otherwise
   * only what changed. Never throws.
   */
  async scheduledRefresh(): Promise<void> {
    try {
      const state = await this.store.mirrorState();
      const fullDue = !state.lastFullAt || this.now().getTime() - state.lastFullAt.getTime() > FULL_EVERY_MS;
      await this.run(fullDue ? "full" : "recent");
    } catch (err) {
      this.logger.warn({ err }, "Zoho Books copy refresh failed; next try in 30 minutes");
    }
  }

  /**
   * Staff's "Refresh": starts in the background and answers at once (a full read can take a few
   * minutes); the console polls status(). Refused while another refresh runs.
   */
  async startRefresh(kind: ZohoBooksRunKind): Promise<ZohoBooksStatus> {
    this.mustApi();
    const state = await this.store.mirrorState();
    if (state.running && state.running.heartbeatAt.getTime() > this.now().getTime() - STALE_RUN_MS)
      throw new ZohoBusyError("A refresh is already running. It will finish by itself.");
    if (kind === "full" && state.lastFullAt && this.now().getTime() - state.lastFullAt.getTime() < MANUAL_FULL_GAP_MS)
      throw new ZohoBusyError("Everything was read from Zoho in the last 15 minutes. Use a quick refresh instead.");
    void this.run(kind).catch((err: unknown) => this.logger.warn({ err, kind }, "Zoho Books refresh failed"));
    return this.status();
  }

  /** One refresh, if this server gets the lease. Answers false when another one runs. */
  async run(kind: ZohoBooksRunKind): Promise<boolean> {
    const api = this.mustApi();
    const now = this.now();
    if (!(await this.store.claimRun(this.holder, kind, now, new Date(now.getTime() - STALE_RUN_MS)))) return false;
    const run = `${kind}-${now.getTime()}-${randomBytes(6).toString("hex")}`;
    let error: string | null = null;
    try {
      const { connection, access } = await this.connection.session();
      const invoicesDone = await this.readAll(kind, (page) => api.invoicePage(access, connection.orgId, page), (rows) =>
        this.store.saveInvoices(rows.map((r) => this.invoiceRow(r, run))),
      );
      const paymentsDone = await this.readAll(kind, (page) => api.paymentPage(access, connection.orgId, page), (rows) =>
        this.store.savePayments(rows.map((r) => this.paymentRow(r, run))),
      );
      // only a complete read may say what is gone
      if (kind === "full" && invoicesDone && paymentsDone) {
        const removed = await this.store.removeNotSeen(run);
        if (removed.invoices || removed.payments) this.logger.info(removed, "Zoho Books copy: rows deleted in Zoho removed");
      }
      for (const section of this.sections) await this.readSection(section, kind, run, api, access, connection.orgId);
    } catch (err) {
      error = err instanceof ZohoError && ZohoBooksService.isRateLimit(err) ? "Zoho's call limit was reached; the next refresh continues" : ZohoBooksService.message(err);
      this.logger.warn({ err, kind }, "Zoho Books copy refresh stopped");
    } finally {
      await this.store.finishRun(this.holder, kind, error, this.now());
    }
    return true;
  }

  private async readSection(
    section: ZohoBooksMirrorSection,
    kind: ZohoBooksRunKind,
    run: string,
    api: ZohoLedgerApi,
    access: ZohoAccess,
    orgId: string,
  ): Promise<void> {
    await this.pause(PAGE_PAUSE_MS);
    try {
      const done = await this.readAll(kind, (n) => section.page(api, access, orgId, n), (rows) => section.save(rows, run));
      if (kind === "full" && done) {
        const removed = await section.removeNotSeen(run);
        if (removed) this.logger.info({ section: section.name, removed }, "Zoho Books copy: rows deleted in Zoho removed");
      }
      await section.finished(null);
    } catch (err) {
      if (err instanceof ZohoError && ZohoBooksService.isRateLimit(err)) throw err;
      this.logger.warn({ err, section: section.name }, "Zoho Books copy: this list could not be read");
      await section.finished(ZohoBooksService.message(err)).catch(() => undefined);
    }
  }

  /**
   * Reads pages until Zoho has no more (full) or until a page brings nothing new (recent).
   * Answers true when it reached the end.
   */
  private async readAll<T>(
    kind: ZohoBooksRunKind,
    page: (n: number) => Promise<{ items: T[]; hasMore: boolean }>,
    save: (rows: T[]) => Promise<number>,
  ): Promise<boolean> {
    const max = kind === "full" ? FULL_PAGES : RECENT_PAGES;
    for (let n = 1; n <= max; n += 1) {
      if (n > 1) await this.pause(PAGE_PAUSE_MS);
      const { items, hasMore } = await page(n);
      const changed = await save(items);
      await this.store.heartbeat(this.holder, this.now());
      if (!hasMore) return true;
      if (kind === "recent" && changed === 0) return false;
    }
    if (kind === "full") this.logger.warn({ pages: max }, "Zoho Books copy: page cap reached, the oldest rows were not read");
    return false;
  }

  // ─── reading ───────────────────────────────────────────────────────────────────────────

  async overview(range: { from: string; to: string }, customerIds: string[] | null): Promise<ZohoBooksOverview> {
    const [invoices, payments, gstPercent] = await Promise.all([
      this.store.allInvoices(customerIds, ANALYTICS_CAP),
      this.store.allPayments(customerIds, ANALYTICS_CAP),
      this.gstPercent(),
    ]);
    return ZohoBooksAnalytics.overview({
      invoices,
      payments,
      from: range.from,
      to: range.to,
      today: this.today(),
      gstPercent,
      truncated: invoices.length >= ANALYTICS_CAP || payments.length >= ANALYTICS_CAP,
    });
  }

  async invoices(query: Omit<ZohoBooksInvoiceQuery, "today">) {
    const today = this.today();
    const page = await this.store.listInvoices({ ...query, today });
    return {
      total: page.total,
      items: page.items.map((i) => ({ ...i, displayStatus: ZohoBooksAnalytics.displayStatus(i, today) })),
    };
  }

  payments(query: ZohoBooksPaymentQuery): Promise<{ items: ZohoBooksPayment[]; total: number }> {
    return this.store.listPayments(query);
  }

  paymentModes(): Promise<string[]> {
    return this.store.paymentModes();
  }

  invoice(invoiceId: string): Promise<ZohoBooksInvoice | null> {
    return this.store.invoice(invoiceId);
  }

  today(): string {
    return ymd(this.now());
  }

  // ─── actions ───────────────────────────────────────────────────────────────────────────

  /**
   * Reads one invoice from Zoho into the copy, after something outside this service changed it
   * (a credit note applied to it). An invoice that became paid renews its plan, as a payment does.
   */
  async syncInvoice(invoiceId: string): Promise<ZohoBooksInvoice | null> {
    const api = this.mustApi();
    const { connection, access } = await this.connection.session();
    const before = await this.store.invoice(invoiceId);
    const fresh = await api.invoiceSummary(access, connection.orgId, invoiceId);
    if (!fresh) return before;
    await this.store.saveInvoices([this.invoiceRow(fresh, before?.seenRun ?? "action")]);
    if (fresh.status === "paid" && before?.status !== "paid")
      await this.afterPaid(invoiceId).catch((err: unknown) =>
        this.logger.warn({ err, invoiceId }, "Zoho invoice paid; plan renewal waits for the 30-minute check"),
      );
    return this.store.invoice(invoiceId);
  }

  /** Zoho's payment reminder email. Once per invoice per 12 hours from the console. */
  async remind(invoiceId: string): Promise<{ invoice: ZohoBooksInvoice; to: string[] }> {
    return this.act(invoiceId, async (invoice, api, access, orgId) => {
      if (invoice.balancePaise <= 0 || ["draft", "void", "paid"].includes(invoice.status))
        throw new ZohoActionNotAllowedError("Only a sent invoice with money still due can be reminded.");
      const now = this.now();
      if (!(await this.store.claimReminder(invoiceId, now, new Date(now.getTime() - REMINDER_GAP_MS))))
        throw new ZohoBusyError("A reminder for this invoice went out in the last 12 hours.");
      try {
        return { to: (await api.sendReminder(access, orgId, invoiceId)).to };
      } catch (err) {
        await this.store.releaseReminder(invoiceId);
        throw err;
      }
    });
  }

  async markSent(invoiceId: string) {
    return this.act(invoiceId, async (invoice, api, access, orgId) => {
      if (invoice.status !== "draft") throw new ZohoActionNotAllowedError("Only a draft can be marked as sent.");
      await api.markSent(access, orgId, invoiceId);
      return {};
    });
  }

  /** Cancels an invoice that nobody paid any of. */
  async void(invoiceId: string) {
    return this.act(invoiceId, async (invoice, api, access, orgId) => {
      if (invoice.status === "void") throw new ZohoActionNotAllowedError("This invoice is already void.");
      if (invoice.balancePaise < invoice.totalPaise)
        throw new ZohoActionNotAllowedError("Money was already received on this invoice. Delete that payment in Zoho first.");
      await api.voidInvoice(access, orgId, invoiceId);
      return {};
    });
  }

  /** Gives up the unpaid balance (bad debt). */
  async writeOff(invoiceId: string) {
    return this.act(invoiceId, async (invoice, api, access, orgId) => {
      if (invoice.balancePaise <= 0 || ["draft", "void"].includes(invoice.status))
        throw new ZohoActionNotAllowedError("Only a sent invoice with money still due can be written off.");
      await api.writeOff(access, orgId, invoiceId);
      return { amountPaise: invoice.balancePaise };
    });
  }

  /** Money received outside Zoho's payment page (bank transfer, UPI, cheque). */
  async recordPayment(invoiceId: string, input: RecordPaymentInput) {
    const result = await this.act(invoiceId, async (invoice, api, access, orgId) => {
      if (["draft", "void"].includes(invoice.status) || invoice.balancePaise <= 0)
        throw new ZohoActionNotAllowedError("Only a sent invoice with money still due can take a payment.");
      if (input.amountPaise > invoice.balancePaise)
        throw new ZohoActionNotAllowedError("The amount is more than what is still due on this invoice.");
      if (input.date > this.today()) throw new ZohoActionNotAllowedError("The payment date can't be in the future.");
      const made = await api.recordPayment(access, orgId, {
        customerId: invoice.customerId,
        invoiceId,
        amount: input.amountPaise / 100,
        date: input.date,
        mode: input.mode,
        referenceNumber: input.referenceNumber,
        description: input.description,
      });
      return made;
    });
    // a plan invoice that is now paid renews the plan, as when Zoho's webhook says so
    if (result.invoice.status === "paid")
      await this.afterPaid(invoiceId).catch((err: unknown) =>
        this.logger.warn({ err, invoiceId }, "Zoho payment recorded; plan renewal waits for the 30-minute check"),
      );
    return result;
  }

  /**
   * One action on one invoice: the guard against double clicks, Zoho's latest state first (the
   * copy may be 30 minutes old), Zoho's errors in words staff can act on, and the copy updated
   * from Zoho afterwards.
   */
  private async act<R extends object>(
    invoiceId: string,
    action: (invoice: ZohoBooksInvoice, api: ZohoLedgerApi, access: ZohoAccess, orgId: string) => Promise<R>,
  ): Promise<R & { invoice: ZohoBooksInvoice }> {
    const api = this.mustApi();
    if (this.inFlight.has(invoiceId)) throw new ZohoBusyError("This invoice is being changed already. Wait a moment.");
    this.inFlight.add(invoiceId);
    try {
      const { connection, access } = await this.connection.session();
      const fresh = await api.invoiceSummary(access, connection.orgId, invoiceId);
      if (!fresh) throw new ZohoActionNotAllowedError("This invoice is no longer in Zoho Books.");
      const run = (await this.store.invoice(invoiceId))?.seenRun ?? "action";
      await this.store.saveInvoices([this.invoiceRow(fresh, run)]);
      const before = (await this.store.invoice(invoiceId))!;
      const result = await action(before, api, access, connection.orgId);
      const after = await api.invoiceSummary(access, connection.orgId, invoiceId);
      if (after) await this.store.saveInvoices([this.invoiceRow(after, run)]);
      return { ...result, invoice: (await this.store.invoice(invoiceId)) ?? before };
    } catch (err) {
      throw ZohoBooksService.forStaff(err);
    } finally {
      this.inFlight.delete(invoiceId);
    }
  }

  private invoiceRow(i: ZohoInvoiceSummary, run: string): Omit<ZohoBooksInvoice, "remindedAt"> {
    return {
      invoiceId: i.invoiceId,
      number: i.number,
      status: i.status,
      customerId: i.customerId,
      customerName: i.customerName,
      referenceNumber: i.referenceNumber,
      date: i.date,
      dueDate: i.dueDate,
      totalPaise: paise(i.total),
      balancePaise: paise(i.balance),
      writeOffPaise: paise(i.writeOffAmount),
      currency: i.currencyCode,
      invoiceUrl: i.invoiceUrl,
      lastPaymentDate: i.lastPaymentDate,
      remindersSent: i.remindersSent,
      lastReminderSentDate: i.lastReminderSentDate,
      lastModifiedTime: i.lastModifiedTime,
      seenRun: run,
      syncedAt: this.now(),
    };
  }

  private paymentRow(p: ZohoPaymentSummary, run: string): ZohoBooksPayment {
    return {
      paymentId: p.paymentId,
      number: p.number,
      customerId: p.customerId,
      customerName: p.customerName,
      mode: p.mode,
      date: p.date,
      amountPaise: paise(p.amount),
      unusedPaise: paise(p.unusedAmount),
      referenceNumber: p.referenceNumber,
      invoiceNumbers: p.invoiceNumbers,
      lastModifiedTime: p.lastModifiedTime,
      seenRun: run,
      syncedAt: this.now(),
    };
  }

  private mustApi(): ZohoLedgerApi {
    if (!this.api || !this.connection.configured) throw new ZohoNotConfiguredError();
    return this.api;
  }

  /** Zoho's refusals in words staff can act on (call limit, or Zoho's own message); anything else as it is. */
  static forStaff(err: unknown): unknown {
    if (err instanceof ZohoError) return ZohoBooksService.isRateLimit(err) ? new ZohoRateLimitedError() : new ZohoRejectedError(err.message);
    return err;
  }

  /** HTTP 429, or Zoho's own "too many requests" codes */
  static isRateLimit(err: ZohoError): boolean {
    return err.status === 429 || err.zohoCode === 44 || err.zohoCode === 45 || err.zohoCode === 1070;
  }

  static message(err: unknown): string {
    return (err instanceof Error ? err.message : String(err)).slice(0, 300);
  }
}
