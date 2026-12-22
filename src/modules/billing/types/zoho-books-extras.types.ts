/**
 * The local copy of Zoho credit notes, recurring invoices and expenses, read with the invoices
 * and payments by the same Zoho Books refresh (zoho-books.types.ts). Amounts are paise.
 */

/** zoho_books_credit_notes: one row per Zoho credit note, unique by creditNoteId. */
export interface ZohoBooksCreditNote {
  creditNoteId: string;
  number: string;
  /** draft, open (credit left), closed, void */
  status: string;
  customerId: string;
  customerName: string;
  referenceNumber: string;
  /** YYYY-MM-DD */
  date: string;
  totalPaise: number;
  /** credit still left to use on an invoice or refund */
  balancePaise: number;
  currency: string;
  lastModifiedTime: string;
  seenRun: string;
  syncedAt: Date;
}

/** zoho_books_recurring: one row per recurring invoice profile, unique by recurringId. */
export interface ZohoBooksRecurring {
  recurringId: string;
  name: string;
  /** active, stopped, expired */
  status: string;
  customerId: string;
  customerName: string;
  /** days, weeks, months, years */
  frequency: string;
  repeatEvery: number;
  startDate: string;
  endDate: string;
  nextInvoiceDate: string;
  lastSentDate: string;
  totalPaise: number;
  currency: string;
  lastModifiedTime: string;
  seenRun: string;
  syncedAt: Date;
}

/** zoho_books_expenses: one row per Zoho expense, unique by expenseId. */
export interface ZohoBooksExpense {
  expenseId: string;
  /** YYYY-MM-DD */
  date: string;
  /** the category (expense account) */
  accountName: string;
  paidThroughAccountName: string;
  description: string;
  totalPaise: number;
  currency: string;
  isBillable: boolean;
  referenceNumber: string;
  customerId: string;
  customerName: string;
  vendorName: string;
  status: string;
  lastModifiedTime: string;
  seenRun: string;
  syncedAt: Date;
}

export type ZohoBooksExtraSection = "credit_notes" | "recurring" | "expenses";

/** zoho_connection `_id: "books_extras"`: when each section was last read, and its last error. */
export interface ZohoBooksExtrasState {
  sections: Record<ZohoBooksExtraSection, { lastReadAt: Date | null; lastError: string | null; rows: number }>;
}

export const ZOHO_CREDIT_NOTE_FILTERS = ["all", "open", "closed", "draft", "void"] as const;
export type ZohoCreditNoteFilter = (typeof ZOHO_CREDIT_NOTE_FILTERS)[number];

export const ZOHO_RECURRING_FILTERS = ["all", "active", "stopped", "expired"] as const;
export type ZohoRecurringFilter = (typeof ZOHO_RECURRING_FILTERS)[number];

interface Paging {
  search: string | null;
  page: number;
  pageSize: number;
}

export interface ZohoCreditNoteQuery extends Paging {
  /** null = every customer; otherwise only these Zoho customers (a scoped staff member) */
  customerIds: string[] | null;
  customerId: string | null;
  status: ZohoCreditNoteFilter;
  from: string | null;
  to: string | null;
}

export interface ZohoRecurringQuery extends Paging {
  customerIds: string[] | null;
  customerId: string | null;
  status: ZohoRecurringFilter;
}

export interface ZohoExpenseQuery extends Paging {
  /** an expense category (account name) */
  category: string | null;
  from: string | null;
  to: string | null;
}

export interface ZohoBooksExtrasStore {
  state(): Promise<ZohoBooksExtrasState>;
  /** after a section was read: when, and the error that stopped it (null = read fine) */
  sectionRead(section: ZohoBooksExtraSection, error: string | null, now: Date): Promise<void>;

  /** save rows; answer how many were new or changed */
  saveCreditNotes(rows: ZohoBooksCreditNote[]): Promise<number>;
  saveRecurring(rows: ZohoBooksRecurring[]): Promise<number>;
  saveExpenses(rows: ZohoBooksExpense[]): Promise<number>;
  /** after a complete full read of one section: rows deleted in Zoho go */
  removeNotSeen(section: ZohoBooksExtraSection, run: string): Promise<number>;

  creditNote(creditNoteId: string): Promise<ZohoBooksCreditNote | null>;
  recurring(recurringId: string): Promise<ZohoBooksRecurring | null>;
  expense(expenseId: string): Promise<ZohoBooksExpense | null>;
  removeExpense(expenseId: string): Promise<void>;

  listCreditNotes(query: ZohoCreditNoteQuery): Promise<{ items: ZohoBooksCreditNote[]; total: number }>;
  listRecurring(query: ZohoRecurringQuery): Promise<{ items: ZohoBooksRecurring[]; total: number }>;
  listExpenses(query: ZohoExpenseQuery): Promise<{ items: ZohoBooksExpense[]; total: number }>;

  /** what the summaries read, at most `cap` rows */
  allCreditNotes(customerIds: string[] | null, cap: number): Promise<ZohoBooksCreditNote[]>;
  allRecurring(customerIds: string[] | null, cap: number): Promise<ZohoBooksRecurring[]>;
  /** expenses dated from–to (YYYY-MM-DD, inclusive) */
  expensesBetween(from: string, to: string, cap: number): Promise<ZohoBooksExpense[]>;
  expenseCategories(): Promise<string[]>;
}
