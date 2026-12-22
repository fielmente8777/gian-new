import type {
  NewZohoCreditNote,
  NewZohoExpense,
  NewZohoRefund,
  ZohoAccount,
  ZohoCreditNoteSummary,
  ZohoExpenseSummary,
  ZohoRecurringSummary,
} from "../../../integrations/zoho/zoho-books-extras.js";
import {
  ZohoError,
  type NewZohoPayment,
  type ZohoInvoiceSummary,
  type ZohoLedgerApi,
  type ZohoPaymentSummary,
} from "../../../integrations/zoho/zoho-books.client.js";
import type { ZohoConnectionService } from "../services/zoho-connection.service.js";
import type {
  ZohoBooksInvoice,
  ZohoBooksInvoiceQuery,
  ZohoBooksMirrorState,
  ZohoBooksPayment,
  ZohoBooksPaymentQuery,
  ZohoBooksRunKind,
  ZohoBooksStore,
} from "../types/zoho-books.types.js";

const CLOSED = ["draft", "void"];

/** The Zoho dashboard's copy, in memory, with the same rules as the Mongo repository. */
export class InMemoryZohoBooksStore implements ZohoBooksStore {
  readonly invoiceRows = new Map<string, ZohoBooksInvoice>();
  readonly paymentRows = new Map<string, ZohoBooksPayment>();
  state: ZohoBooksMirrorState = {
    lastRecentAt: null,
    lastFullAt: null,
    lastError: null,
    lastErrorAt: null,
    running: null,
    invoices: 0,
    payments: 0,
  };

  async mirrorState() {
    return { ...this.state };
  }
  async claimRun(holder: string, kind: ZohoBooksRunKind, now: Date, staleBefore: Date) {
    if (this.state.running && this.state.running.heartbeatAt >= staleBefore) return false;
    this.state.running = { holder, kind, startedAt: now, heartbeatAt: now };
    return true;
  }
  async heartbeat(holder: string, now: Date) {
    if (this.state.running?.holder === holder) this.state.running.heartbeatAt = now;
  }
  async finishRun(holder: string, kind: ZohoBooksRunKind, error: string | null, now: Date) {
    if (this.state.running?.holder !== holder) return;
    this.state = {
      ...this.state,
      running: null,
      invoices: this.invoiceRows.size,
      payments: this.paymentRows.size,
      ...(error
        ? { lastError: error, lastErrorAt: now }
        : { lastError: null, lastErrorAt: null, lastRecentAt: now, ...(kind === "full" ? { lastFullAt: now } : {}) }),
    };
  }
  async saveInvoices(rows: Omit<ZohoBooksInvoice, "remindedAt">[]) {
    let changed = 0;
    for (const row of rows) {
      const known = this.invoiceRows.get(row.invoiceId);
      if (
        !known ||
        known.lastModifiedTime !== row.lastModifiedTime ||
        known.status !== row.status ||
        known.balancePaise !== row.balancePaise
      )
        changed += 1;
      this.invoiceRows.set(row.invoiceId, { ...row, remindedAt: known?.remindedAt ?? null });
    }
    return changed;
  }
  async savePayments(rows: ZohoBooksPayment[]) {
    let changed = 0;
    for (const row of rows) {
      const known = this.paymentRows.get(row.paymentId);
      if (!known || known.lastModifiedTime !== row.lastModifiedTime || known.amountPaise !== row.amountPaise) changed += 1;
      this.paymentRows.set(row.paymentId, { ...row });
    }
    return changed;
  }
  async removeNotSeen(run: string) {
    let invoices = 0;
    let payments = 0;
    for (const [k, v] of this.invoiceRows) if (v.seenRun !== run) (this.invoiceRows.delete(k), (invoices += 1));
    for (const [k, v] of this.paymentRows) if (v.seenRun !== run) (this.paymentRows.delete(k), (payments += 1));
    return { invoices, payments };
  }
  async countRows() {
    return { invoices: this.invoiceRows.size, payments: this.paymentRows.size };
  }
  async invoice(invoiceId: string) {
    const row = this.invoiceRows.get(invoiceId);
    return row ? { ...row } : null;
  }
  async claimReminder(invoiceId: string, now: Date, since: Date) {
    const row = this.invoiceRows.get(invoiceId);
    if (!row || (row.remindedAt && row.remindedAt >= since)) return false;
    row.remindedAt = now;
    return true;
  }
  async releaseReminder(invoiceId: string) {
    const row = this.invoiceRows.get(invoiceId);
    if (row) row.remindedAt = null;
  }
  async listInvoices(q: ZohoBooksInvoiceQuery) {
    const open = (i: ZohoBooksInvoice) => i.balancePaise > 0 && !CLOSED.includes(i.status);
    const rows = [...this.invoiceRows.values()].filter(
      (i) =>
        (!q.customerIds || q.customerIds.includes(i.customerId)) &&
        (!q.from || i.date >= q.from) &&
        (!q.to || i.date <= q.to) &&
        (!q.search || `${i.number} ${i.customerName}`.toLowerCase().includes(q.search.toLowerCase())) &&
        (q.status === "all" ||
          (q.status === "unpaid" && open(i)) ||
          (q.status === "overdue" && open(i) && i.dueDate !== "" && i.dueDate < q.today) ||
          (q.status === "partially_paid" && open(i) && i.balancePaise < i.totalPaise) ||
          i.status === q.status),
    );
    rows.sort((a, b) => b.date.localeCompare(a.date));
    return { items: rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), total: rows.length };
  }
  async listPayments(q: ZohoBooksPaymentQuery) {
    const rows = [...this.paymentRows.values()].filter(
      (p) => (!q.customerIds || q.customerIds.includes(p.customerId)) && (!q.mode || p.mode === q.mode),
    );
    return { items: rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), total: rows.length };
  }
  async allInvoices(customerIds: string[] | null, cap: number) {
    return [...this.invoiceRows.values()].filter((i) => !customerIds || customerIds.includes(i.customerId)).slice(0, cap);
  }
  async allPayments(customerIds: string[] | null, cap: number) {
    return [...this.paymentRows.values()].filter((p) => !customerIds || customerIds.includes(p.customerId)).slice(0, cap);
  }
  async paymentModes() {
    return [...new Set([...this.paymentRows.values()].map((p) => p.mode))].sort();
  }
}

/** Zoho Books' invoice and payment lists in memory, with call counts and a switchable rate limit. */
export class FakeZohoLedger implements ZohoLedgerApi {
  readonly invoices = new Map<string, ZohoInvoiceSummary>();
  readonly payments = new Map<string, ZohoPaymentSummary>();
  readonly calls: string[] = [];
  readonly reminders: { invoiceId: string; to: string[] }[] = [];
  readonly recorded: NewZohoPayment[] = [];
  readonly creditNotes = new Map<string, ZohoCreditNoteSummary>();
  readonly recurringProfiles = new Map<string, ZohoRecurringSummary>();
  readonly expenses = new Map<string, ZohoExpenseSummary>();
  readonly refunds: (NewZohoRefund & { creditNoteId: string })[] = [];
  readonly createdExpenses: NewZohoExpense[] = [];
  chart: ZohoAccount[] = [
    { accountId: "acc-rent", name: "Rent", type: "expense", active: true },
    { accountId: "acc-ads", name: "Advertising", type: "expense", active: true },
    { accountId: "acc-bank", name: "HDFC current", type: "bank", active: true },
    { accountId: "acc-cash", name: "Petty cash", type: "cash", active: true },
    { accountId: "acc-sales", name: "Sales", type: "income", active: true },
  ];
  /** these lists answer with an error (e.g. a Zoho feature that is off) */
  readonly failingLists = new Set<"creditNotePage" | "recurringPage" | "expensePage">();
  /** throw Zoho's "too many requests" from this call number on */
  rateLimitAfter = Infinity;
  pageSize = 2;
  contactEmail: string | null = "accounts@hotel.test";
  private seq = 0;

  addInvoice(partial: Partial<ZohoInvoiceSummary> & { invoiceId: string }): ZohoInvoiceSummary {
    const invoice: ZohoInvoiceSummary = {
      number: `INV-${partial.invoiceId}`,
      status: "sent",
      customerId: "cust-1",
      customerName: "Green Castle",
      referenceNumber: "",
      date: "2026-12-01",
      dueDate: "2026-12-15",
      total: 1180,
      balance: 1180,
      writeOffAmount: 0,
      currencyCode: "INR",
      invoiceUrl: null,
      lastPaymentDate: null,
      remindersSent: 0,
      lastReminderSentDate: null,
      lastModifiedTime: `2026-12-01T10:00:00+0530#${++this.seq}`,
      ...partial,
    };
    this.invoices.set(invoice.invoiceId, invoice);
    return invoice;
  }

  addPayment(partial: Partial<ZohoPaymentSummary> & { paymentId: string }): ZohoPaymentSummary {
    const payment: ZohoPaymentSummary = {
      number: `PAY-${partial.paymentId}`,
      customerId: "cust-1",
      customerName: "Green Castle",
      mode: "banktransfer",
      date: "2026-12-05",
      amount: 1180,
      unusedAmount: 0,
      referenceNumber: "",
      invoiceNumbers: "",
      lastModifiedTime: `2026-12-05T10:00:00+0530#${++this.seq}`,
      ...partial,
    };
    this.payments.set(payment.paymentId, payment);
    return payment;
  }

  /** a change in Zoho: bumps the change time, so it sorts first */
  touch(invoiceId: string, changes: Partial<ZohoInvoiceSummary>) {
    const known = this.invoices.get(invoiceId)!;
    this.invoices.set(invoiceId, { ...known, ...changes, lastModifiedTime: `2026-12-30T10:00:00+0530#${++this.seq}` });
  }

  private call(name: string) {
    this.calls.push(name);
    if (this.calls.length > this.rateLimitAfter) throw new ZohoError(429, "Too many requests", 44);
  }

  private page<T>(rows: T[], page: number) {
    const items = rows.slice((page - 1) * this.pageSize, page * this.pageSize);
    return { items, hasMore: page * this.pageSize < rows.length };
  }

  async invoicePage(_t: unknown, _org: string, page: number) {
    this.call("invoicePage");
    const rows = [...this.invoices.values()].sort((a, b) => b.lastModifiedTime.localeCompare(a.lastModifiedTime));
    return this.page(rows, page);
  }
  async invoiceSummary(_t: unknown, _org: string, invoiceId: string) {
    this.call("invoiceSummary");
    const row = this.invoices.get(invoiceId);
    return row ? { ...row } : null;
  }
  async paymentPage(_t: unknown, _org: string, page: number) {
    this.call("paymentPage");
    const rows = [...this.payments.values()].sort((a, b) => b.date.localeCompare(a.date));
    return this.page(rows, page);
  }
  async sendReminder(_t: unknown, _org: string, invoiceId: string) {
    this.call("sendReminder");
    if (!this.contactEmail) throw new ZohoError(422, "This customer has no email address in Zoho Books", null);
    this.reminders.push({ invoiceId, to: [this.contactEmail] });
    this.touch(invoiceId, { remindersSent: (this.invoices.get(invoiceId)?.remindersSent ?? 0) + 1 });
    return { to: [this.contactEmail] };
  }
  async voidInvoice(_t: unknown, _org: string, invoiceId: string) {
    this.call("voidInvoice");
    this.touch(invoiceId, { status: "void", balance: 0 });
  }
  async writeOff(_t: unknown, _org: string, invoiceId: string) {
    this.call("writeOff");
    const inv = this.invoices.get(invoiceId)!;
    this.touch(invoiceId, { status: "paid", writeOffAmount: inv.balance, balance: 0 });
  }
  async markSent(_t: unknown, _org: string, invoiceId: string) {
    this.call("markSent");
    this.touch(invoiceId, { status: "sent" });
  }
  async recordPayment(_t: unknown, _org: string, input: NewZohoPayment) {
    this.call("recordPayment");
    this.recorded.push(input);
    const inv = this.invoices.get(input.invoiceId)!;
    const balance = Math.round((inv.balance - input.amount) * 100) / 100;
    this.touch(input.invoiceId, { balance, status: balance <= 0 ? "paid" : "partially_paid", lastPaymentDate: input.date });
    const paymentId = `pay-${++this.seq}`;
    this.addPayment({ paymentId, amount: input.amount, date: input.date, mode: input.mode, customerId: inv.customerId });
    return { paymentId };
  }

  // ─── credit notes, recurring invoices, expenses ──────────────────────────────────────

  addCreditNote(partial: Partial<ZohoCreditNoteSummary> & { creditNoteId: string }): ZohoCreditNoteSummary {
    const note: ZohoCreditNoteSummary = {
      number: `CN-${partial.creditNoteId}`,
      status: "open",
      customerId: "cust-1",
      customerName: "Green Castle",
      referenceNumber: "",
      date: "2026-12-10",
      total: 500,
      balance: 500,
      currencyCode: "INR",
      lastModifiedTime: `2026-12-10T10:00:00+0530#${++this.seq}`,
      ...partial,
    };
    this.creditNotes.set(note.creditNoteId, note);
    return note;
  }

  addRecurring(partial: Partial<ZohoRecurringSummary> & { recurringId: string }): ZohoRecurringSummary {
    const profile: ZohoRecurringSummary = {
      name: `Monthly ${partial.recurringId}`,
      status: "active",
      customerId: "cust-1",
      customerName: "Green Castle",
      frequency: "months",
      repeatEvery: 1,
      startDate: "2026-01-01",
      endDate: "",
      nextInvoiceDate: "2027-01-01",
      lastSentDate: "2026-12-01",
      total: 1180,
      currencyCode: "INR",
      lastModifiedTime: `2026-12-01T10:00:00+0530#${++this.seq}`,
      ...partial,
    };
    this.recurringProfiles.set(profile.recurringId, profile);
    return profile;
  }

  addExpense(partial: Partial<ZohoExpenseSummary> & { expenseId: string }): ZohoExpenseSummary {
    const expense: ZohoExpenseSummary = {
      date: "2026-12-12",
      accountName: "Rent",
      paidThroughAccountName: "HDFC current",
      description: "",
      total: 2000,
      currencyCode: "INR",
      isBillable: false,
      referenceNumber: "",
      customerId: "",
      customerName: "",
      vendorName: "",
      status: "non-billable",
      lastModifiedTime: `2026-12-12T10:00:00+0530#${++this.seq}`,
      ...partial,
    };
    this.expenses.set(expense.expenseId, expense);
    return expense;
  }

  private list<T>(name: "creditNotePage" | "recurringPage" | "expensePage", rows: T[], page: number) {
    this.call(name);
    if (this.failingLists.has(name)) throw new ZohoError(400, "This feature is not enabled for your organization", 1002);
    return this.page(rows, page);
  }

  async creditNotePage(_t: unknown, _org: string, page: number) {
    return this.list("creditNotePage", [...this.creditNotes.values()].sort((a, b) => b.date.localeCompare(a.date)), page);
  }
  async creditNote(_t: unknown, _org: string, id: string) {
    this.call("creditNote");
    const row = this.creditNotes.get(id);
    return row ? { ...row } : null;
  }
  async createCreditNote(_t: unknown, _org: string, input: NewZohoCreditNote) {
    this.call("createCreditNote");
    const total = input.lineItems.reduce((s, l) => s + l.rate * l.quantity, 0) * (input.lineItems[0]?.taxId ? 1.18 : 1);
    return this.addCreditNote({
      creditNoteId: `cn-${++this.seq}`,
      customerId: input.customerId,
      date: input.date,
      referenceNumber: input.referenceNumber,
      total: Math.round(total * 100) / 100,
      balance: Math.round(total * 100) / 100,
    });
  }
  async applyCreditNote(_t: unknown, _org: string, id: string, invoiceId: string, amount: number) {
    this.call("applyCreditNote");
    const note = this.creditNotes.get(id)!;
    const left = Math.round((note.balance - amount) * 100) / 100;
    this.creditNotes.set(id, { ...note, balance: left, status: left <= 0 ? "closed" : "open" });
    const inv = this.invoices.get(invoiceId)!;
    const balance = Math.round((inv.balance - amount) * 100) / 100;
    this.touch(invoiceId, { balance, status: balance <= 0 ? "paid" : "partially_paid" });
  }
  async refundCreditNote(_t: unknown, _org: string, id: string, input: NewZohoRefund) {
    this.call("refundCreditNote");
    this.refunds.push({ ...input, creditNoteId: id });
    const note = this.creditNotes.get(id)!;
    const left = Math.round((note.balance - input.amount) * 100) / 100;
    this.creditNotes.set(id, { ...note, balance: left, status: left <= 0 ? "closed" : "open" });
  }
  async voidCreditNote(_t: unknown, _org: string, id: string) {
    this.call("voidCreditNote");
    this.creditNotes.set(id, { ...this.creditNotes.get(id)!, status: "void", balance: 0 });
  }

  async recurringPage(_t: unknown, _org: string, page: number) {
    return this.list("recurringPage", [...this.recurringProfiles.values()], page);
  }
  async recurring(_t: unknown, _org: string, id: string) {
    this.call("recurring");
    const row = this.recurringProfiles.get(id);
    return row ? { ...row } : null;
  }
  async stopRecurring(_t: unknown, _org: string, id: string) {
    this.call("stopRecurring");
    this.recurringProfiles.set(id, { ...this.recurringProfiles.get(id)!, status: "stopped" });
  }
  async resumeRecurring(_t: unknown, _org: string, id: string) {
    this.call("resumeRecurring");
    this.recurringProfiles.set(id, { ...this.recurringProfiles.get(id)!, status: "active" });
  }

  async expensePage(_t: unknown, _org: string, page: number) {
    return this.list("expensePage", [...this.expenses.values()].sort((a, b) => b.date.localeCompare(a.date)), page);
  }
  async expense(_t: unknown, _org: string, id: string) {
    this.call("expense");
    const row = this.expenses.get(id);
    return row ? { ...row } : null;
  }
  async createExpense(_t: unknown, _org: string, input: NewZohoExpense) {
    this.call("createExpense");
    this.createdExpenses.push(input);
    return this.addExpense({
      expenseId: `ex-${++this.seq}`,
      date: input.date,
      total: input.amount,
      accountName: this.chart.find((a) => a.accountId === input.accountId)?.name ?? "",
      description: input.description,
      referenceNumber: input.referenceNumber,
    });
  }
  async deleteExpense(_t: unknown, _org: string, id: string) {
    this.call("deleteExpense");
    this.expenses.delete(id);
  }
  async accounts() {
    this.call("accounts");
    return this.chart.map((a) => ({ ...a }));
  }
}

/** A connected Zoho organisation, without the OAuth part (tested in zoho.test.ts). */
export const connectedZoho = {
  configured: true,
  taxes: async () => [{ id: "tax-gst18", name: "GST18", percentage: 18 }],
  session: async () => ({
    connection: { orgId: "org-1" },
    access: { accessToken: "token", apiDomain: "https://zoho.test" },
  }),
} as unknown as ZohoConnectionService;
