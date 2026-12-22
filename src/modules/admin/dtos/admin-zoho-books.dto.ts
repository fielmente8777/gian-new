import { z } from "zod";

import { ZOHO_PAYMENT_MODES } from "../../../integrations/zoho/zoho-books.client.js";
import { ZOHO_BOOKS_INVOICE_FILTERS, ZOHO_BOOKS_INVOICE_SORTS } from "../../billing/index.js";
import { BaseDto } from "../../../shared/http/base-dto.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const optionalDay = day.optional().transform((v) => v ?? null);
const search = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((v) => v || null);
const id = z.string().trim().min(1).max(64);
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(25);
const reason = z.string().trim().min(3, "Say why, in a few words").max(300);

export class BooksInvoiceParamsDto extends BaseDto {
  static override readonly schema = z.object({ invoiceId: id });
}

export class BooksRefreshDto extends BaseDto {
  static override readonly schema = z.object({
    kind: z.enum(["recent", "full"]).default("recent").meta({
      description: "recent: what changed lately (seconds). full: every invoice and payment again (a few minutes).",
    }),
  });
}

export class BooksOverviewQueryDto extends BaseDto {
  static override readonly schema = z
    .object({ from: day, to: day })
    .refine((q) => q.from <= q.to, { message: "from must be on or before to", path: ["from"] });
}

export class BooksInvoicesQueryDto extends BaseDto {
  static override readonly schema = z.object({
    status: z.enum(ZOHO_BOOKS_INVOICE_FILTERS).default("all"),
    search,
    from: optionalDay,
    to: optionalDay,
    customerId: id.optional().transform((v) => v ?? null),
    sort: z.enum(ZOHO_BOOKS_INVOICE_SORTS).default("date"),
    order: z.enum(["asc", "desc"]).default("desc"),
    page,
    pageSize,
  });
}

export class BooksPaymentsQueryDto extends BaseDto {
  static override readonly schema = z.object({
    mode: z
      .string()
      .trim()
      .max(40)
      .optional()
      .transform((v) => v || null),
    search,
    from: optionalDay,
    to: optionalDay,
    customerId: id.optional().transform((v) => v ?? null),
    page,
    pageSize,
  });
}

export class BooksReasonDto extends BaseDto {
  static override readonly schema = z.object({ reason });
}

export class BooksRecordPaymentDto extends BaseDto {
  static override readonly schema = z.object({
    amountPaise: z.number().int().min(100, "At least ₹1").max(1_000_000_000),
    date: day,
    mode: z.enum(ZOHO_PAYMENT_MODES),
    referenceNumber: z.string().trim().max(50).default(""),
    note: z.string().trim().max(500).default(""),
  });
}
export type BooksRecordPaymentBody = z.infer<typeof BooksRecordPaymentDto.schema>;

export class BooksQuoteDto extends BaseDto {
  static override readonly schema = z.object({
    ndid: z.string().trim().min(1).max(64).nullable().default(null).meta({ description: "null = a new hotel" }),
    planId: z.string().regex(/^[a-f\d]{24}$/i, "Pick a plan"),
    cycleMonths: z.number().int().min(1).max(60),
    addonCodes: z.array(z.string().trim().min(1).max(64)).max(30).default([]),
    seats: z.number().int().min(0).max(500).default(0),
    frontDeskSeats: z.number().int().min(0).max(500).default(0),
    offerCode: z
      .string()
      .trim()
      .max(40)
      .nullable()
      .optional()
      .transform((v) => v || null),
  });
}
export type BooksQuoteBody = z.infer<typeof BooksQuoteDto.schema>;

/** Responses are documented loosely: the admin console is the only reader. */
const loose = (description: string) => z.record(z.string(), z.unknown()).meta({ description });
export const booksStatusSchema = loose("lastRecentAt, lastFullAt, lastError, running, invoices, payments, ready");
export const booksPageSchema = loose("items, total, page, pageSize");
export const booksItemSchema = loose("the result and the invoice as Zoho has it now");
