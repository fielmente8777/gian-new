/**
 * The local copy of Zoho Books that the admin console's Zoho dashboard reads.
 *
 * Zoho Books has no reports API and allows about 100 calls a minute and 1,000–10,000 a day
 * (by Zoho plan), so the dashboard never asks Zoho on a page load: a background refresh copies
 * invoices and payments here (recent changes every 30 minutes, everything once a day) and the
 * figures are worked out from this copy. Amounts are paise, like the rest of billing.
 */

/** zoho_books_invoices: one row per Zoho invoice, unique by invoiceId. */
export interface ZohoBooksInvoice {
  invoiceId: string;
  number: string;
  /** Zoho's status as it was last read; "overdue" is worked out again from dueDate on reading */
  status: string;
  customerId: string;
  customerName: string;
  referenceNumber: string;
  /** YYYY-MM-DD */
  date: string;
  dueDate: string;
  totalPaise: number;
  balancePaise: number;
  writeOffPaise: number;
  currency: string;
  invoiceUrl: string | null;
  lastPaymentDate: string | null;
  remindersSent: number;
  lastReminderSentDate: string | null;
  lastModifiedTime: string;
  /** the refresh run that last saw it; a full run removes rows it didn't see (deleted in Zoho) */
  seenRun: string;
  syncedAt: Date;
  /** when staff last sent a reminder from the console (a cooldown, so two clicks send one) */
  remindedAt: Date | null;
}

/** zoho_books_payments: one row per Zoho customer payment, unique by paymentId. */
export interface ZohoBooksPayment {
  paymentId: string;
  number: string;
  customerId: string;
  customerName: string;
  mode: string;
  /** YYYY-MM-DD */
  date: string;
  amountPaise: number;
  unusedPaise: number;
  referenceNumber: string;
  invoiceNumbers: string;
  lastModifiedTime: string;
  seenRun: string;
  syncedAt: Date;
}

export type ZohoBooksRunKind = "recent" | "full";

/** zoho_connection `_id: "books_mirror"`: how fresh the copy is, and the run that holds the lease. */
export interface ZohoBooksMirrorState {
  lastRecentAt: Date | null;
  lastFullAt: Date | null;
  lastError: string | null;
  lastErrorAt: Date | null;
  /** the run in progress; a heartbeat older than a few minutes means it died and may be taken over */
  running: { holder: string; kind: ZohoBooksRunKind; startedAt: Date; heartbeatAt: Date } | null;
  invoices: number;
  payments: number;
}

/** "overdue" and "unpaid" are worked out from the balance and due date, not Zoho's last word. */
export const ZOHO_BOOKS_INVOICE_FILTERS = [
  "all",
  "unpaid",
  "overdue",
  "partially_paid",
  "paid",
  "draft",
  "void",
] as const;
export type ZohoBooksInvoiceFilter = (typeof ZOHO_BOOKS_INVOICE_FILTERS)[number];

export const ZOHO_BOOKS_INVOICE_SORTS = ["date", "due_date", "total", "balance", "customer"] as const;
export type ZohoBooksInvoiceSort = (typeof ZOHO_BOOKS_INVOICE_SORTS)[number];

export interface ZohoBooksInvoiceQuery {
  /** null = every customer; otherwise only these Zoho customers (a scoped staff member) */
  customerIds: string[] | null;
  status: ZohoBooksInvoiceFilter;
  search: string | null;
  /** invoice date, YYYY-MM-DD, inclusive */
  from: string | null;
  to: string | null;
  customerId: string | null;
  sort: ZohoBooksInvoiceSort;
  order: "asc" | "desc";
  page: number;
  pageSize: number;
  /** YYYY-MM-DD in India, for "overdue" */
  today: string;
}

export interface ZohoBooksPaymentQuery {
  customerIds: string[] | null;
  mode: string | null;
  search: string | null;
  from: string | null;
  to: string | null;
  customerId: string | null;
  page: number;
  pageSize: number;
}

export interface ZohoBooksStore {
  mirrorState(): Promise<ZohoBooksMirrorState>;
  /** atomic: true when this holder now runs (nobody else, or the other run's heartbeat is stale) */
  claimRun(holder: string, kind: ZohoBooksRunKind, now: Date, staleBefore: Date): Promise<boolean>;
  heartbeat(holder: string, now: Date): Promise<void>;
  finishRun(holder: string, kind: ZohoBooksRunKind, error: string | null, now: Date): Promise<void>;

  /** saves rows; answers how many were new or changed since the last read */
  saveInvoices(rows: Omit<ZohoBooksInvoice, "remindedAt">[]): Promise<number>;
  savePayments(rows: ZohoBooksPayment[]): Promise<number>;
  /** after a complete full run: rows deleted in Zoho go */
  removeNotSeen(run: string): Promise<{ invoices: number; payments: number }>;
  countRows(): Promise<{ invoices: number; payments: number }>;

  invoice(invoiceId: string): Promise<ZohoBooksInvoice | null>;
  /** atomic: true when no reminder went from the console since `since` */
  claimReminder(invoiceId: string, now: Date, since: Date): Promise<boolean>;
  releaseReminder(invoiceId: string): Promise<void>;

  listInvoices(query: ZohoBooksInvoiceQuery): Promise<{ items: ZohoBooksInvoice[]; total: number }>;
  listPayments(query: ZohoBooksPaymentQuery): Promise<{ items: ZohoBooksPayment[]; total: number }>;
  /** what the analytics read, at most `cap` rows each */
  allInvoices(customerIds: string[] | null, cap: number): Promise<ZohoBooksInvoice[]>;
  allPayments(customerIds: string[] | null, cap: number): Promise<ZohoBooksPayment[]>;
  paymentModes(): Promise<string[]>;
}
