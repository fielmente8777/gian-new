import { z } from "zod";

import { ZOHO_PAYMENT_MODES } from "../../../integrations/zoho/zoho-books.client.js";
import { ZOHO_CREDIT_NOTE_FILTERS, ZOHO_RECURRING_FILTERS } from "../../billing/index.js";
import { BaseDto } from "../../../shared/http/base-dto.js";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const optionalDay = day.optional().transform((v) => v ?? null);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => v || null);
const id = z.string().trim().min(1).max(64);
const optionalId = id.optional().transform((v) => v ?? null);
const page = z.coerce.number().int().min(1).max(10_000).default(1);
const pageSize = z.coerce.number().int().min(1).max(100).default(25);
const amountPaise = z.number().int().min(100, "At least ₹1").max(1_000_000_000);
const reason = z.string().trim().min(3, "Say why, in a few words").max(300);

export class BooksCreditNoteParamsDto extends BaseDto {
  static override readonly schema = z.object({ creditNoteId: id });
}
export class BooksRecurringParamsDto extends BaseDto {
  static override readonly schema = z.object({ recurringId: id });
}
export class BooksExpenseParamsDto extends BaseDto {
  static override readonly schema = z.object({ expenseId: id });
}

export class BooksCreditNotesQueryDto extends BaseDto {
  static override readonly schema = z.object({
    status: z.enum(ZOHO_CREDIT_NOTE_FILTERS).default("all"),
    search: optionalText(100),
    from: optionalDay,
    to: optionalDay,
    customerId: optionalId,
    page,
    pageSize,
  });
}

export class BooksRecurringQueryDto extends BaseDto {
  static override readonly schema = z.object({
    status: z.enum(ZOHO_RECURRING_FILTERS).default("all"),
    search: optionalText(100),
    customerId: optionalId,
    page,
    pageSize,
  });
}

export class BooksExpensesQueryDto extends BaseDto {
  static override readonly schema = z.object({
    category: optionalText(150),
    search: optionalText(100),
    from: optionalDay,
    to: optionalDay,
    page,
    pageSize,
  });
}

export class BooksRangeQueryDto extends BaseDto {
  static override readonly schema = z
    .object({ from: day, to: day })
    .refine((q) => q.from <= q.to, { message: "from must be on or before to", path: ["from"] });
}

export class BooksNewCreditNoteDto extends BaseDto {
  static override readonly schema = z.object({
    customerId: id,
    date: day,
    referenceNumber: z.string().trim().max(50).default(""),
    lines: z
      .array(z.object({ description: z.string().trim().min(2, "Say what the credit is for").max(500), amountPaise }))
      .min(1, "Add at least one line")
      .max(20),
    taxId: id.nullable().default(null).meta({ description: "GST added on top of each line; null = none" }),
    notes: z.string().trim().max(1000).default(""),
    applyToInvoiceId: id.nullable().default(null).meta({ description: "use the credit on this invoice straight away" }),
  });
}
export type BooksNewCreditNoteBody = z.infer<typeof BooksNewCreditNoteDto.schema>;

export class BooksApplyCreditDto extends BaseDto {
  static override readonly schema = z.object({ invoiceId: id, amountPaise });
}

export class BooksRefundDto extends BaseDto {
  static override readonly schema = z.object({
    amountPaise,
    date: day,
    mode: z.enum(ZOHO_PAYMENT_MODES),
    fromAccountId: id,
    referenceNumber: z.string().trim().max(50).default(""),
    note: z.string().trim().max(500).default(""),
  });
}
export type BooksRefundBodyDto = z.infer<typeof BooksRefundDto.schema>;

export class BooksExtrasReasonDto extends BaseDto {
  static override readonly schema = z.object({ reason });
}

export class BooksNewExpenseDto extends BaseDto {
  static override readonly schema = z.object({
    accountId: id,
    paidThroughAccountId: id,
    date: day,
    amountPaise,
    taxId: id.nullable().default(null),
    isInclusiveTax: z.boolean().default(true),
    referenceNumber: z.string().trim().max(100).default(""),
    // Zoho keeps at most 100 characters of an expense's description
    description: z.string().trim().max(100).default(""),
  });
}
export type BooksNewExpenseBody = z.infer<typeof BooksNewExpenseDto.schema>;

/** Responses are documented loosely: the admin console is the only reader. */
const loose = (description: string) => z.record(z.string(), z.unknown()).meta({ description });
export const extrasPageSchema = loose("items, total, page, pageSize, and a summary");
export const extrasItemSchema = loose("the result and the record as Zoho has it now");
