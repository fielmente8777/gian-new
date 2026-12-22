import type { ZohoPaymentMode } from "../../../integrations/zoho/zoho-books.client.js";
import type {
  BillingPort,
  NewCreditNoteInput,
  NewExpenseInput,
  ZohoCreditNoteFilter,
  ZohoRecurringFilter,
} from "../../billing/index.js";
import { ClientNotFoundError, CompanyWideOnlyError } from "../errors/admin.errors.js";
import type { AdminAuditAction, AdminRecord } from "../types/admin.types.js";
import { AdminPermissions } from "./admin-permissions.service.js";
import type { AdminZohoBooksService } from "./admin-zoho-books.service.js";

type Extras = BillingPort["zoho"]["extras"];

export interface BooksCreditNoteQuery {
  status: ZohoCreditNoteFilter;
  search: string | null;
  from: string | null;
  to: string | null;
  customerId: string | null;
  page: number;
  pageSize: number;
}

export interface BooksRecurringQuery {
  status: ZohoRecurringFilter;
  search: string | null;
  customerId: string | null;
  page: number;
  pageSize: number;
}

export interface BooksExpenseQuery {
  category: string | null;
  search: string | null;
  from: string | null;
  to: string | null;
  page: number;
  pageSize: number;
}

export interface BooksRefundBody {
  amountPaise: number;
  date: string;
  mode: ZohoPaymentMode;
  fromAccountId: string;
  referenceNumber: string;
  note: string;
}

/**
 * Credit notes, recurring invoices and expenses on the console's Zoho Books dashboard.
 *
 * Who sees what: staff limited to some properties see only credit notes and recurring invoices
 * of the Zoho customers linked to their clients, and no expenses (company spending). Every
 * money action is logged.
 */
export class AdminZohoBooksExtrasService {
  constructor(
    private readonly billing: BillingPort,
    private readonly books: AdminZohoBooksService,
  ) {}

  private get extras(): Extras {
    return this.billing.zoho.extras;
  }

  state() {
    return this.extras.state();
  }

  // ─── credit notes ────────────────────────────────────────────────────────────────────

  async creditNotes(admin: AdminRecord, query: BooksCreditNoteQuery) {
    const customerIds = await this.books.customerScope(admin);
    const [page, summary] = await Promise.all([
      this.extras.creditNotes({ ...query, customerIds }),
      this.extras.creditNoteSummary(customerIds),
    ]);
    const names = await this.books.hotelsOf(page.items.map((c) => c.customerId));
    return {
      total: page.total,
      page: query.page,
      pageSize: query.pageSize,
      summary,
      items: page.items.map((c) => ({ ...c, client: names.get(c.customerId) ?? null })),
    };
  }

  async createCreditNote(admin: AdminRecord, input: NewCreditNoteInput, ip?: string) {
    await this.visibleCustomer(admin, input.customerId);
    if (input.applyToInvoiceId) await this.books.visibleInvoice(admin, input.applyToInvoiceId);
    const result = await this.extras.createCreditNote(input);
    const note = result.creditNote;
    await this.logCustomer(admin, "zoho.credit_note_created", note.customerId, {
      creditNote: note.number,
      creditNoteId: note.creditNoteId,
      zohoCustomer: note.customerName,
      totalPaise: note.totalPaise,
      reference: input.referenceNumber,
    }, ip);
    if (result.applied)
      await this.logCustomer(admin, "zoho.credit_note_applied", note.customerId, {
        creditNote: note.number,
        creditNoteId: note.creditNoteId,
        invoice: result.applied.invoice?.number ?? null,
        invoiceId: input.applyToInvoiceId,
        amountPaise: result.applied.amountPaise,
      }, ip);
    return result;
  }

  async applyCreditNote(admin: AdminRecord, creditNoteId: string, invoiceId: string, amountPaise: number, ip?: string) {
    await this.visibleCreditNote(admin, creditNoteId);
    await this.books.visibleInvoice(admin, invoiceId);
    const result = await this.extras.applyCreditNote(creditNoteId, invoiceId, amountPaise);
    await this.logCustomer(admin, "zoho.credit_note_applied", result.creditNote.customerId, {
      creditNote: result.creditNote.number,
      creditNoteId,
      invoice: result.invoice?.number ?? null,
      invoiceId,
      amountPaise,
    }, ip);
    return result;
  }

  async refundCreditNote(admin: AdminRecord, creditNoteId: string, body: BooksRefundBody, ip?: string) {
    await this.visibleCreditNote(admin, creditNoteId);
    const result = await this.extras.refundCreditNote(creditNoteId, {
      amountPaise: body.amountPaise,
      date: body.date,
      mode: body.mode,
      fromAccountId: body.fromAccountId,
      referenceNumber: body.referenceNumber,
      description: body.note || `Refunded from the Eazotel admin console by ${admin.email}`,
    });
    await this.logCustomer(admin, "zoho.credit_note_refunded", result.creditNote.customerId, {
      creditNote: result.creditNote.number,
      creditNoteId,
      amountPaise: body.amountPaise,
      date: body.date,
      mode: body.mode,
      reference: body.referenceNumber,
    }, ip);
    return result;
  }

  async voidCreditNote(admin: AdminRecord, creditNoteId: string, reason: string, ip?: string) {
    await this.visibleCreditNote(admin, creditNoteId);
    const result = await this.extras.voidCreditNote(creditNoteId);
    await this.logCustomer(admin, "zoho.credit_note_voided", result.creditNote.customerId, {
      creditNote: result.creditNote.number,
      creditNoteId,
      totalPaise: result.creditNote.totalPaise,
      reason,
    }, ip);
    return result;
  }

  // ─── recurring invoices ──────────────────────────────────────────────────────────────

  async recurring(admin: AdminRecord, query: BooksRecurringQuery) {
    const customerIds = await this.books.customerScope(admin);
    const [page, summary] = await Promise.all([
      this.extras.recurringList({ ...query, customerIds }),
      this.extras.recurringSummary(customerIds),
    ]);
    const names = await this.books.hotelsOf([...page.items, ...summary.upcoming].map((r) => r.customerId));
    const withClient = <T extends { customerId: string }>(r: T) => ({ ...r, client: names.get(r.customerId) ?? null });
    return {
      total: page.total,
      page: query.page,
      pageSize: query.pageSize,
      summary: { ...summary, upcoming: summary.upcoming.map(withClient) },
      items: page.items.map(withClient),
    };
  }

  async stopRecurring(admin: AdminRecord, recurringId: string, reason: string, ip?: string) {
    await this.visibleRecurring(admin, recurringId);
    const profile = await this.extras.stopRecurring(recurringId);
    await this.logCustomer(admin, "zoho.recurring_stopped", profile.customerId, {
      recurring: profile.name,
      recurringId,
      totalPaise: profile.totalPaise,
      reason,
    }, ip);
    return { recurring: profile };
  }

  async resumeRecurring(admin: AdminRecord, recurringId: string, ip?: string) {
    await this.visibleRecurring(admin, recurringId);
    const profile = await this.extras.resumeRecurring(recurringId);
    await this.logCustomer(admin, "zoho.recurring_resumed", profile.customerId, {
      recurring: profile.name,
      recurringId,
      nextInvoiceDate: profile.nextInvoiceDate,
    }, ip);
    return { recurring: profile };
  }

  // ─── expenses (staff who see every client only) ──────────────────────────────────────

  expenses(admin: AdminRecord, query: BooksExpenseQuery) {
    this.companyWide(admin);
    return this.extras.expenses(query).then((page) => ({ ...page, page: query.page, pageSize: query.pageSize }));
  }

  expenseSummary(admin: AdminRecord, range: { from: string; to: string }) {
    this.companyWide(admin);
    return this.extras.expenseSummary(range);
  }

  /** What the "Add expense" form picks from: categories, paid-from accounts and Zoho's taxes. */
  async expenseOptions(admin: AdminRecord) {
    this.companyWide(admin);
    const [accounts, taxes] = await Promise.all([this.extras.expenseAccounts(), this.billing.zoho.connection.taxes()]);
    return { ...accounts, taxes };
  }

  /** Paid-from accounts for a credit note refund (anyone who may manage billing). */
  async refundAccounts() {
    return { paidThrough: (await this.extras.expenseAccounts()).paidThrough };
  }

  async createExpense(admin: AdminRecord, input: NewExpenseInput, ip?: string) {
    this.companyWide(admin);
    const expense = await this.extras.createExpense(input);
    await this.books.log(admin, "zoho.expense_added", null, {
      expenseId: expense.expenseId,
      category: expense.accountName,
      amountPaise: expense.totalPaise,
      date: expense.date,
      reference: expense.referenceNumber,
      description: expense.description,
    }, ip);
    return { expense };
  }

  async deleteExpense(admin: AdminRecord, expenseId: string, reason: string, ip?: string) {
    this.companyWide(admin);
    const expense = await this.extras.deleteExpense(expenseId);
    await this.books.log(admin, "zoho.expense_deleted", null, {
      expenseId,
      category: expense.accountName,
      amountPaise: expense.totalPaise,
      date: expense.date,
      reason,
    }, ip);
    return { expense };
  }

  // ─── who may see what ────────────────────────────────────────────────────────────────

  private companyWide(admin: AdminRecord): void {
    if (!AdminPermissions.seesAllClients(admin)) throw new CompanyWideOnlyError();
  }

  private async visibleCustomer(admin: AdminRecord, customerId: string): Promise<void> {
    const customerIds = await this.books.customerScope(admin);
    if (customerIds && !customerIds.includes(customerId)) throw new ClientNotFoundError();
  }

  private async visibleCreditNote(admin: AdminRecord, creditNoteId: string): Promise<void> {
    const customerIds = await this.books.customerScope(admin);
    if (!customerIds) return;
    const note = await this.extras.creditNote(creditNoteId);
    if (!note || !customerIds.includes(note.customerId)) throw new ClientNotFoundError();
  }

  private async visibleRecurring(admin: AdminRecord, recurringId: string): Promise<void> {
    const customerIds = await this.books.customerScope(admin);
    if (!customerIds) return;
    const profile = await this.extras.recurring(recurringId);
    if (!profile || !customerIds.includes(profile.customerId)) throw new ClientNotFoundError();
  }

  /** logged against the client the Zoho customer is linked to, when there is one */
  private async logCustomer(
    admin: AdminRecord,
    action: AdminAuditAction,
    customerId: string,
    details: Record<string, unknown>,
    ip?: string,
  ) {
    const client = (await this.books.hotelsOf([customerId])).get(customerId);
    await this.books.log(admin, action, client?.ndid ?? null, details, ip);
  }
}
