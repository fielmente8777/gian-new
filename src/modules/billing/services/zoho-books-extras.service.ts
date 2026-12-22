import {
  ZOHO_EXPENSE_ACCOUNT_TYPES,
  ZOHO_PAID_THROUGH_ACCOUNT_TYPES,
  type ZohoAccount,
  type ZohoCreditNoteSummary,
  type ZohoExpenseSummary,
  type ZohoRecurringSummary,
} from "../../../integrations/zoho/zoho-books-extras.js";
import type { ZohoAccess, ZohoLedgerApi, ZohoPaymentMode } from "../../../integrations/zoho/zoho-books.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { ZohoActionNotAllowedError, ZohoBusyError, ZohoNotConfiguredError } from "../errors/billing.errors.js";
import type { ZohoBooksInvoice, ZohoBooksStore } from "../types/zoho-books.types.js";
import type {
  ZohoBooksCreditNote,
  ZohoBooksExpense,
  ZohoBooksExtraSection,
  ZohoBooksExtrasState,
  ZohoBooksExtrasStore,
  ZohoBooksRecurring,
  ZohoCreditNoteQuery,
  ZohoExpenseQuery,
  ZohoRecurringQuery,
} from "../types/zoho-books-extras.types.js";
import {
  ZohoBooksExtrasAnalytics,
  type CreditNoteSummary,
  type ExpenseSummary,
  type RecurringSummary,
} from "./zoho-books-extras-analytics.js";
import { ZohoBooksService, type ZohoBooksMirrorSection } from "./zoho-books.service.js";
import type { ZohoConnectionService } from "./zoho-connection.service.js";

/** the summaries read at most this many rows */
const SUMMARY_CAP = 20_000;
/** the chart of accounts is read from Zoho at most this often */
const ACCOUNTS_TTL_MS = 10 * 60_000;

const ymd = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const paise = (rupees: number) => Math.round(rupees * 100);

export interface NewCreditNoteInput {
  customerId: string;
  /** YYYY-MM-DD */
  date: string;
  referenceNumber: string;
  /** what the credit is for, one line each */
  lines: { description: string; amountPaise: number }[];
  /** GST added on top of each line; null = none */
  taxId: string | null;
  notes: string;
  /** use the new credit on this invoice straight away (as much as both allow) */
  applyToInvoiceId: string | null;
}

export interface RefundInput {
  amountPaise: number;
  /** YYYY-MM-DD */
  date: string;
  mode: ZohoPaymentMode;
  /** the bank or cash account the money left from */
  fromAccountId: string;
  referenceNumber: string;
  description: string;
}

export interface NewExpenseInput {
  /** the category: an expense account */
  accountId: string;
  paidThroughAccountId: string;
  /** YYYY-MM-DD */
  date: string;
  amountPaise: number;
  taxId: string | null;
  /** the amount already includes the tax */
  isInclusiveTax: boolean;
  referenceNumber: string;
  description: string;
}

export interface ExpenseAccounts {
  /** expense categories */
  expense: ZohoAccount[];
  /** where money is paid from (bank, cash, card) */
  paidThrough: ZohoAccount[];
}

/**
 * Credit notes, recurring invoices and expenses on the console's Zoho Books dashboard. Their
 * copy is read by the same refresh as the invoices (sections() is added to ZohoBooksService);
 * the pages read the copy, and every action goes to Zoho first, then the copy is updated from
 * Zoho's answer.
 *
 * Safety: one action per record at a time (a double click acts once), Zoho's latest state is
 * read before acting, amounts are checked against what Zoho says is left.
 */
export class ZohoBooksExtrasService {
  private readonly inFlight = new Set<string>();
  private accountsCache: { at: number; accounts: ZohoAccount[] } | null = null;

  constructor(
    private readonly store: ZohoBooksExtrasStore,
    private readonly books: ZohoBooksService,
    private readonly booksStore: Pick<ZohoBooksStore, "allPayments" | "invoice">,
    private readonly connection: ZohoConnectionService,
    private readonly api: ZohoLedgerApi | null,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The three lists the Zoho Books refresh copies along with invoices and payments. */
  sections(): ZohoBooksMirrorSection[] {
    const section = <Z, R>(
      name: ZohoBooksExtraSection,
      page: (api: ZohoLedgerApi, access: ZohoAccess, orgId: string, n: number) => Promise<{ items: Z[]; hasMore: boolean }>,
      row: (z: Z, run: string) => R,
      save: (rows: R[]) => Promise<number>,
    ): ZohoBooksMirrorSection<Z> => ({
      name,
      page,
      save: (items, run) => save(items.map((z) => row(z, run))),
      removeNotSeen: (run) => this.store.removeNotSeen(name, run),
      finished: (error) => this.store.sectionRead(name, error, this.now()),
    });
    return [
      section(
        "credit_notes",
        (api, access, orgId, n) => api.creditNotePage(access, orgId, n),
        (c, run) => this.creditNoteRow(c, run),
        (rows) => this.store.saveCreditNotes(rows),
      ),
      section(
        "recurring",
        (api, access, orgId, n) => api.recurringPage(access, orgId, n),
        (r, run) => this.recurringRow(r, run),
        (rows) => this.store.saveRecurring(rows),
      ),
      section(
        "expenses",
        (api, access, orgId, n) => api.expensePage(access, orgId, n),
        (e, run) => this.expenseRow(e, run),
        (rows) => this.store.saveExpenses(rows),
      ),
    ] as ZohoBooksMirrorSection[];
  }

  state(): Promise<ZohoBooksExtrasState> {
    return this.store.state();
  }

  // ─── credit notes ────────────────────────────────────────────────────────────────────

  creditNotes(query: ZohoCreditNoteQuery) {
    return this.store.listCreditNotes(query);
  }

  async creditNoteSummary(customerIds: string[] | null): Promise<CreditNoteSummary> {
    return ZohoBooksExtrasAnalytics.creditNotes(await this.store.allCreditNotes(customerIds, SUMMARY_CAP));
  }

  creditNote(creditNoteId: string): Promise<ZohoBooksCreditNote | null> {
    return this.store.creditNote(creditNoteId);
  }

  /** A credit note in Zoho (a refund owed, a discount after the fact), optionally used on an invoice at once. */
  async createCreditNote(input: NewCreditNoteInput): Promise<{
    creditNote: ZohoBooksCreditNote;
    applied: { invoice: ZohoBooksInvoice | null; amountPaise: number } | null;
    applyError: string | null;
  }> {
    if (input.date > this.today()) throw new ZohoActionNotAllowedError("The credit note date can't be in the future.");
    if (!input.lines.length || input.lines.some((l) => l.amountPaise <= 0))
      throw new ZohoActionNotAllowedError("Every line needs an amount.");
    if (input.taxId) await this.mustTax(input.taxId);
    if (input.applyToInvoiceId) {
      const invoice = await this.booksStore.invoice(input.applyToInvoiceId);
      if (invoice && invoice.customerId !== input.customerId)
        throw new ZohoActionNotAllowedError("That invoice belongs to another customer.");
    }

    const created = await this.zoho(`credit:new:${input.customerId}`, async (api, access, orgId) =>
      api.createCreditNote(access, orgId, {
        customerId: input.customerId,
        date: input.date,
        referenceNumber: input.referenceNumber,
        notes: input.notes,
        lineItems: input.lines.map((l) => ({
          name: "Credit",
          description: l.description,
          rate: l.amountPaise / 100,
          quantity: 1,
          taxId: input.taxId,
        })),
      }),
    );
    await this.store.saveCreditNotes([this.creditNoteRow(created, "action")]);
    let creditNote = (await this.store.creditNote(created.creditNoteId))!;
    if (!input.applyToInvoiceId) return { creditNote, applied: null, applyError: null };

    // the credit note is made; using it is a second step that may fail on its own
    try {
      const invoice = await this.books.syncInvoice(input.applyToInvoiceId);
      const amountPaise = Math.min(creditNote.balancePaise, invoice?.balancePaise ?? 0);
      if (amountPaise <= 0) return { creditNote, applied: null, applyError: "Nothing is due on that invoice." };
      const result = await this.applyCreditNote(creditNote.creditNoteId, input.applyToInvoiceId, amountPaise);
      creditNote = result.creditNote;
      return { creditNote, applied: { invoice: result.invoice, amountPaise }, applyError: null };
    } catch (err) {
      this.logger.warn({ err, creditNoteId: creditNote.creditNoteId }, "Credit note made but not applied to the invoice");
      return { creditNote, applied: null, applyError: ZohoBooksService.message(err) };
    }
  }

  /** Uses credit to pay (part of) an invoice of the same customer. */
  async applyCreditNote(creditNoteId: string, invoiceId: string, amountPaise: number) {
    return this.onCreditNote(creditNoteId, async (note, api, access, orgId) => {
      if (note.status === "void" || note.status === "draft" || note.balancePaise <= 0)
        throw new ZohoActionNotAllowedError("This credit note has no credit left to use.");
      if (amountPaise > note.balancePaise)
        throw new ZohoActionNotAllowedError("That is more than the credit left on this credit note.");
      const invoice = await this.books.syncInvoice(invoiceId);
      if (!invoice) throw new ZohoActionNotAllowedError("That invoice is no longer in Zoho Books.");
      if (invoice.customerId !== note.customerId)
        throw new ZohoActionNotAllowedError("Credit can only be used on an invoice of the same customer.");
      if (["draft", "void"].includes(invoice.status) || invoice.balancePaise <= 0)
        throw new ZohoActionNotAllowedError("Nothing is due on that invoice.");
      if (amountPaise > invoice.balancePaise)
        throw new ZohoActionNotAllowedError("That is more than what is still due on the invoice.");
      await api.applyCreditNote(access, orgId, note.creditNoteId, invoiceId, amountPaise / 100);
      // the invoice may now be paid: that renews a plan invoice
      return { invoice: await this.books.syncInvoice(invoiceId) };
    });
  }

  /** Pays credit back to the customer from a bank or cash account. */
  async refundCreditNote(creditNoteId: string, input: RefundInput) {
    if (input.date > this.today()) throw new ZohoActionNotAllowedError("The refund date can't be in the future.");
    const accounts = await this.expenseAccounts();
    if (!accounts.paidThrough.some((a) => a.accountId === input.fromAccountId))
      throw new ZohoActionNotAllowedError("Pick the bank or cash account the money left from.");
    return this.onCreditNote(creditNoteId, async (note, api, access, orgId) => {
      if (note.status === "void" || note.status === "draft" || note.balancePaise <= 0)
        throw new ZohoActionNotAllowedError("This credit note has no credit left to refund.");
      if (input.amountPaise > note.balancePaise)
        throw new ZohoActionNotAllowedError("That is more than the credit left on this credit note.");
      await api.refundCreditNote(access, orgId, note.creditNoteId, {
        date: input.date,
        amount: input.amountPaise / 100,
        mode: input.mode,
        fromAccountId: input.fromAccountId,
        referenceNumber: input.referenceNumber,
        description: input.description,
      });
      return {};
    });
  }

  /** Cancels a credit note none of which was used or refunded. */
  async voidCreditNote(creditNoteId: string) {
    return this.onCreditNote(creditNoteId, async (note, api, access, orgId) => {
      if (note.status === "void") throw new ZohoActionNotAllowedError("This credit note is already void.");
      if (note.balancePaise < note.totalPaise)
        throw new ZohoActionNotAllowedError("Some of this credit was already used or refunded. Undo that in Zoho first.");
      await api.voidCreditNote(access, orgId, note.creditNoteId);
      return {};
    });
  }

  // ─── recurring invoices ──────────────────────────────────────────────────────────────

  recurringList(query: ZohoRecurringQuery) {
    return this.store.listRecurring(query);
  }

  async recurringSummary(customerIds: string[] | null): Promise<RecurringSummary> {
    return ZohoBooksExtrasAnalytics.recurring(await this.store.allRecurring(customerIds, SUMMARY_CAP), this.today());
  }

  recurring(recurringId: string): Promise<ZohoBooksRecurring | null> {
    return this.store.recurring(recurringId);
  }

  /** No more invoices from this profile until it is resumed. */
  async stopRecurring(recurringId: string) {
    return this.onRecurring(recurringId, async (profile, api, access, orgId) => {
      if (profile.status !== "active") throw new ZohoActionNotAllowedError("Only an active recurring invoice can be stopped.");
      await api.stopRecurring(access, orgId, recurringId);
    });
  }

  async resumeRecurring(recurringId: string) {
    return this.onRecurring(recurringId, async (profile, api, access, orgId) => {
      if (profile.status !== "stopped") throw new ZohoActionNotAllowedError("Only a stopped recurring invoice can be resumed.");
      await api.resumeRecurring(access, orgId, recurringId);
    });
  }

  // ─── expenses ────────────────────────────────────────────────────────────────────────

  async expenses(query: ZohoExpenseQuery) {
    const [page, categories] = await Promise.all([this.store.listExpenses(query), this.store.expenseCategories()]);
    return { ...page, categories };
  }

  /** Spending against money received, by category and by month (the 12 months ending with `to`). */
  async expenseSummary(range: { from: string; to: string }): Promise<ExpenseSummary> {
    const firstMonth = `${ZohoBooksExtrasAnalytics.lastMonths(range.to.slice(0, 7), 12)[0]}-01`;
    const from = firstMonth < range.from ? firstMonth : range.from;
    const [expenses, payments] = await Promise.all([
      this.store.expensesBetween(from, range.to, SUMMARY_CAP),
      this.booksStore.allPayments(null, SUMMARY_CAP),
    ]);
    return ZohoBooksExtrasAnalytics.expenses({
      expenses,
      payments,
      from: range.from,
      to: range.to,
      truncated: expenses.length >= SUMMARY_CAP || payments.length >= SUMMARY_CAP,
    });
  }

  expense(expenseId: string): Promise<ZohoBooksExpense | null> {
    return this.store.expense(expenseId);
  }

  /** Expense categories and where money is paid from, from Zoho's chart of accounts (cached 10 minutes). */
  async expenseAccounts(): Promise<ExpenseAccounts> {
    const now = this.now().getTime();
    if (!this.accountsCache || now - this.accountsCache.at > ACCOUNTS_TTL_MS) {
      const accounts = await this.zoho("accounts", (api, access, orgId) => api.accounts(access, orgId));
      this.accountsCache = { at: now, accounts };
    }
    const all = this.accountsCache.accounts.filter((a) => a.active);
    const of = (types: readonly string[]) =>
      all.filter((a) => types.includes(a.type)).sort((a, b) => a.name.localeCompare(b.name));
    return { expense: of(ZOHO_EXPENSE_ACCOUNT_TYPES), paidThrough: of(ZOHO_PAID_THROUGH_ACCOUNT_TYPES) };
  }

  async createExpense(input: NewExpenseInput): Promise<ZohoBooksExpense> {
    if (input.date > this.today()) throw new ZohoActionNotAllowedError("The expense date can't be in the future.");
    if (input.amountPaise <= 0) throw new ZohoActionNotAllowedError("Enter the amount spent.");
    const accounts = await this.expenseAccounts();
    if (!accounts.expense.some((a) => a.accountId === input.accountId))
      throw new ZohoActionNotAllowedError("Pick an expense category from the list.");
    if (!accounts.paidThrough.some((a) => a.accountId === input.paidThroughAccountId))
      throw new ZohoActionNotAllowedError("Pick the account it was paid from.");
    if (input.taxId) await this.mustTax(input.taxId);
    const made = await this.zoho(`expense:new:${input.date}:${input.amountPaise}`, (api, access, orgId) =>
      api.createExpense(access, orgId, {
        accountId: input.accountId,
        paidThroughAccountId: input.paidThroughAccountId,
        date: input.date,
        amount: input.amountPaise / 100,
        taxId: input.taxId,
        isInclusiveTax: input.isInclusiveTax,
        referenceNumber: input.referenceNumber,
        description: input.description,
      }),
    );
    await this.store.saveExpenses([this.expenseRow(made, "action")]);
    return (await this.store.expense(made.expenseId))!;
  }

  async deleteExpense(expenseId: string): Promise<ZohoBooksExpense> {
    return this.zoho(`expense:${expenseId}`, async (api, access, orgId) => {
      const fresh = await api.expense(access, orgId, expenseId);
      const known = await this.store.expense(expenseId);
      if (!fresh) {
        await this.store.removeExpense(expenseId);
        if (known) return known;
        throw new ZohoActionNotAllowedError("This expense is no longer in Zoho Books.");
      }
      if (fresh.status === "invoiced")
        throw new ZohoActionNotAllowedError("This expense was billed to a customer on an invoice. Remove it from that invoice in Zoho first.");
      await api.deleteExpense(access, orgId, expenseId);
      await this.store.removeExpense(expenseId);
      return known ?? this.expenseRow(fresh, "action");
    });
  }

  // ─── shared ──────────────────────────────────────────────────────────────────────────

  /** One credit note action: Zoho's latest state first, the copy updated from Zoho afterwards. */
  private async onCreditNote<R extends object>(
    creditNoteId: string,
    action: (note: ZohoBooksCreditNote, api: ZohoLedgerApi, access: ZohoAccess, orgId: string) => Promise<R>,
  ): Promise<R & { creditNote: ZohoBooksCreditNote }> {
    return this.zoho(`credit:${creditNoteId}`, async (api, access, orgId) => {
      const fresh = await api.creditNote(access, orgId, creditNoteId);
      if (!fresh) throw new ZohoActionNotAllowedError("This credit note is no longer in Zoho Books.");
      const run = (await this.store.creditNote(creditNoteId))?.seenRun ?? "action";
      await this.store.saveCreditNotes([this.creditNoteRow(fresh, run)]);
      const before = (await this.store.creditNote(creditNoteId))!;
      const result = await action(before, api, access, orgId);
      const after = await api.creditNote(access, orgId, creditNoteId);
      if (after) await this.store.saveCreditNotes([this.creditNoteRow(after, run)]);
      return { ...result, creditNote: (await this.store.creditNote(creditNoteId)) ?? before };
    });
  }

  private async onRecurring(
    recurringId: string,
    action: (profile: ZohoBooksRecurring, api: ZohoLedgerApi, access: ZohoAccess, orgId: string) => Promise<void>,
  ): Promise<ZohoBooksRecurring> {
    return this.zoho(`recurring:${recurringId}`, async (api, access, orgId) => {
      const fresh = await api.recurring(access, orgId, recurringId);
      if (!fresh) throw new ZohoActionNotAllowedError("This recurring invoice is no longer in Zoho Books.");
      const run = (await this.store.recurring(recurringId))?.seenRun ?? "action";
      await this.store.saveRecurring([this.recurringRow(fresh, run)]);
      await action((await this.store.recurring(recurringId))!, api, access, orgId);
      const after = await api.recurring(access, orgId, recurringId);
      if (after) await this.store.saveRecurring([this.recurringRow(after, run)]);
      return (await this.store.recurring(recurringId))!;
    });
  }

  /** The guard every Zoho call here goes through: one at a time per key, Zoho's errors in words. */
  private async zoho<R>(key: string, work: (api: ZohoLedgerApi, access: ZohoAccess, orgId: string) => Promise<R>): Promise<R> {
    if (!this.api || !this.connection.configured) throw new ZohoNotConfiguredError();
    if (this.inFlight.has(key)) throw new ZohoBusyError("This is being changed already. Wait a moment.");
    this.inFlight.add(key);
    try {
      const { connection, access } = await this.connection.session();
      return await work(this.api, access, connection.orgId);
    } catch (err) {
      throw ZohoBooksService.forStaff(err);
    } finally {
      this.inFlight.delete(key);
    }
  }

  private async mustTax(taxId: string): Promise<void> {
    if (!(await this.connection.taxes()).some((t) => t.id === taxId))
      throw new ZohoActionNotAllowedError("Pick a tax from the list.");
  }

  private today(): string {
    return ymd(this.now());
  }

  private creditNoteRow(c: ZohoCreditNoteSummary, run: string): ZohoBooksCreditNote {
    return {
      creditNoteId: c.creditNoteId,
      number: c.number,
      status: c.status,
      customerId: c.customerId,
      customerName: c.customerName,
      referenceNumber: c.referenceNumber,
      date: c.date,
      totalPaise: paise(c.total),
      balancePaise: paise(c.balance),
      currency: c.currencyCode,
      lastModifiedTime: c.lastModifiedTime,
      seenRun: run,
      syncedAt: this.now(),
    };
  }

  private recurringRow(r: ZohoRecurringSummary, run: string): ZohoBooksRecurring {
    return {
      recurringId: r.recurringId,
      name: r.name,
      status: r.status,
      customerId: r.customerId,
      customerName: r.customerName,
      frequency: r.frequency,
      repeatEvery: r.repeatEvery,
      startDate: r.startDate,
      endDate: r.endDate,
      nextInvoiceDate: r.nextInvoiceDate,
      lastSentDate: r.lastSentDate,
      totalPaise: paise(r.total),
      currency: r.currencyCode,
      lastModifiedTime: r.lastModifiedTime,
      seenRun: run,
      syncedAt: this.now(),
    };
  }

  private expenseRow(e: ZohoExpenseSummary, run: string): ZohoBooksExpense {
    return {
      expenseId: e.expenseId,
      date: e.date,
      accountName: e.accountName,
      paidThroughAccountName: e.paidThroughAccountName,
      description: e.description,
      totalPaise: paise(e.total),
      currency: e.currencyCode,
      isBillable: e.isBillable,
      referenceNumber: e.referenceNumber,
      customerId: e.customerId,
      customerName: e.customerName,
      vendorName: e.vendorName,
      status: e.status,
      lastModifiedTime: e.lastModifiedTime,
      seenRun: run,
      syncedAt: this.now(),
    };
  }
}
