import { z } from "zod";

import type { ZohoAccess } from "./zoho-books.client.js";

/**
 * Credit notes, recurring invoices, expenses and the chart of accounts in Zoho Books v3: the
 * shapes the console's Zoho dashboard reads and the Zoho JSON they come from. Amounts are rupees,
 * as Zoho keeps them.
 *
 * Zoho's documentation doesn't list every field of its list answers, so the schemas accept a
 * missing field (empty text, 0) rather than fail a whole page over one.
 */

/** A credit note as Zoho's list shows it. */
export interface ZohoCreditNoteSummary {
  creditNoteId: string;
  number: string;
  /** draft, open (credit left), closed (all used or refunded), void */
  status: string;
  customerId: string;
  customerName: string;
  referenceNumber: string;
  /** YYYY-MM-DD */
  date: string;
  total: number;
  /** credit still left to use or refund */
  balance: number;
  currencyCode: string;
  lastModifiedTime: string;
}

export interface NewZohoCreditNote {
  customerId: string;
  /** YYYY-MM-DD */
  date: string;
  referenceNumber: string;
  lineItems: { name: string; description: string; rate: number; quantity: number; taxId: string | null }[];
  notes: string;
}

/** Money paid back to the customer out of a credit note. */
export interface NewZohoRefund {
  /** YYYY-MM-DD */
  date: string;
  /** rupees */
  amount: number;
  /** cash, banktransfer, … (Zoho's payment modes) */
  mode: string;
  /** the bank or cash account the money left from */
  fromAccountId: string;
  referenceNumber: string;
  description: string;
}

/** A recurring invoice profile as Zoho's list shows it. */
export interface ZohoRecurringSummary {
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
  total: number;
  currencyCode: string;
  lastModifiedTime: string;
}

/** An expense as Zoho's list shows it. */
export interface ZohoExpenseSummary {
  expenseId: string;
  /** YYYY-MM-DD */
  date: string;
  /** the expense category (an expense account in the chart of accounts) */
  accountName: string;
  paidThroughAccountName: string;
  description: string;
  /** rupees, tax included */
  total: number;
  currencyCode: string;
  isBillable: boolean;
  referenceNumber: string;
  customerId: string;
  customerName: string;
  vendorName: string;
  /** unbilled, invoiced, reimbursed, non-billable */
  status: string;
  lastModifiedTime: string;
}

export interface NewZohoExpense {
  /** the category: an expense account */
  accountId: string;
  /** the bank, cash or card account it was paid from */
  paidThroughAccountId: string;
  /** YYYY-MM-DD */
  date: string;
  /** rupees */
  amount: number;
  taxId: string | null;
  /** the amount already includes the tax */
  isInclusiveTax: boolean;
  referenceNumber: string;
  description: string;
}

/** One account in Zoho's chart of accounts. */
export interface ZohoAccount {
  accountId: string;
  name: string;
  /** expense, cost_of_goods_sold, other_expense, cash, bank, credit_card, … */
  type: string;
  active: boolean;
}

/** What the dashboard does with credit notes, recurring invoices and expenses. */
export interface ZohoExtrasApi {
  creditNotePage(token: ZohoAccess, orgId: string, page: number): Promise<{ items: ZohoCreditNoteSummary[]; hasMore: boolean }>;
  creditNote(token: ZohoAccess, orgId: string, creditNoteId: string): Promise<ZohoCreditNoteSummary | null>;
  createCreditNote(token: ZohoAccess, orgId: string, input: NewZohoCreditNote): Promise<ZohoCreditNoteSummary>;
  /** uses `amount` rupees of the credit note to pay an invoice */
  applyCreditNote(token: ZohoAccess, orgId: string, creditNoteId: string, invoiceId: string, amount: number): Promise<void>;
  refundCreditNote(token: ZohoAccess, orgId: string, creditNoteId: string, input: NewZohoRefund): Promise<void>;
  voidCreditNote(token: ZohoAccess, orgId: string, creditNoteId: string): Promise<void>;

  recurringPage(token: ZohoAccess, orgId: string, page: number): Promise<{ items: ZohoRecurringSummary[]; hasMore: boolean }>;
  recurring(token: ZohoAccess, orgId: string, recurringId: string): Promise<ZohoRecurringSummary | null>;
  stopRecurring(token: ZohoAccess, orgId: string, recurringId: string): Promise<void>;
  resumeRecurring(token: ZohoAccess, orgId: string, recurringId: string): Promise<void>;

  expensePage(token: ZohoAccess, orgId: string, page: number): Promise<{ items: ZohoExpenseSummary[]; hasMore: boolean }>;
  expense(token: ZohoAccess, orgId: string, expenseId: string): Promise<ZohoExpenseSummary | null>;
  createExpense(token: ZohoAccess, orgId: string, input: NewZohoExpense): Promise<ZohoExpenseSummary>;
  deleteExpense(token: ZohoAccess, orgId: string, expenseId: string): Promise<void>;

  /** the chart of accounts (active ones), for expense categories and paid-from accounts */
  accounts(token: ZohoAccess, orgId: string): Promise<ZohoAccount[]>;
}

/** Account types an expense can be booked to, and the ones it can be paid from. */
export const ZOHO_EXPENSE_ACCOUNT_TYPES = ["expense", "cost_of_goods_sold", "other_expense"] as const;
export const ZOHO_PAID_THROUGH_ACCOUNT_TYPES = [
  "cash",
  "bank",
  "credit_card",
  "other_current_asset",
  "other_current_liability",
] as const;

const text = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => (v === null || v === undefined ? "" : String(v)));
const money = z.coerce.number().nullish().transform((v) => v ?? 0);
const currency = z
  .string()
  .nullish()
  .transform((v) => v || "INR");

export const creditNoteSchema = z
  .object({
    creditnote_id: z.coerce.string(),
    creditnote_number: text,
    status: text,
    customer_id: text,
    customer_name: text,
    reference_number: text,
    date: text,
    total: money,
    balance: money,
    currency_code: currency,
    last_modified_time: text,
  })
  .transform(
    (c): ZohoCreditNoteSummary => ({
      creditNoteId: c.creditnote_id,
      number: c.creditnote_number,
      status: c.status,
      customerId: c.customer_id,
      customerName: c.customer_name,
      referenceNumber: c.reference_number,
      date: c.date,
      total: c.total,
      balance: c.balance,
      currencyCode: c.currency_code,
      lastModifiedTime: c.last_modified_time,
    }),
  );

/** Zoho names the id recurrence_id in lists and recurring_invoice_id on one profile. */
export const recurringSchema = z
  .object({
    recurrence_id: text,
    recurring_invoice_id: text,
    recurrence_name: text,
    status: text,
    customer_id: text,
    customer_name: text,
    recurrence_frequency: text,
    repeat_every: z.coerce.number().nullish().transform((v) => v || 1),
    start_date: text,
    end_date: text,
    next_invoice_date: text,
    last_sent_date: text,
    total: money,
    currency_code: currency,
    last_modified_time: text,
  })
  .refine((r) => Boolean(r.recurrence_id || r.recurring_invoice_id), { message: "recurring invoice without an id" })
  .transform(
    (r): ZohoRecurringSummary => ({
      recurringId: r.recurrence_id || r.recurring_invoice_id,
      name: r.recurrence_name,
      status: r.status,
      customerId: r.customer_id,
      customerName: r.customer_name,
      frequency: r.recurrence_frequency,
      repeatEvery: r.repeat_every,
      startDate: r.start_date,
      endDate: r.end_date,
      nextInvoiceDate: r.next_invoice_date,
      lastSentDate: r.last_sent_date,
      total: r.total,
      currencyCode: r.currency_code,
      lastModifiedTime: r.last_modified_time,
    }),
  );

export const expenseSchema = z
  .object({
    expense_id: z.coerce.string(),
    date: text,
    account_name: text,
    paid_through_account_name: text,
    description: text,
    total: money,
    currency_code: currency,
    is_billable: z.boolean().nullish().transform((v) => v === true),
    reference_number: text,
    customer_id: text,
    customer_name: text,
    vendor_name: text,
    status: text,
    last_modified_time: text,
  })
  .transform(
    (e): ZohoExpenseSummary => ({
      expenseId: e.expense_id,
      date: e.date,
      accountName: e.account_name,
      paidThroughAccountName: e.paid_through_account_name,
      description: e.description,
      total: e.total,
      currencyCode: e.currency_code,
      isBillable: e.is_billable,
      referenceNumber: e.reference_number,
      customerId: e.customer_id,
      customerName: e.customer_name,
      vendorName: e.vendor_name,
      status: e.status,
      lastModifiedTime: e.last_modified_time,
    }),
  );

export const accountSchema = z
  .object({
    account_id: z.coerce.string(),
    account_name: text,
    account_type: text,
    is_active: z.boolean().nullish().transform((v) => v !== false),
  })
  .transform((a): ZohoAccount => ({ accountId: a.account_id, name: a.account_name, type: a.account_type, active: a.is_active }));
