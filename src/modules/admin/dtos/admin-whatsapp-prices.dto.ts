import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { PRICE_CATEGORIES } from "../types/whatsapp-prices.types.js";

const rupees = z
  .number()
  .min(0, "A price can't be below ₹0")
  .max(100, "At most ₹100 per message")
  .refine((n) => Math.abs(n * 10_000 - Math.round(n * 10_000)) < 1e-6, "At most 4 decimals");

const table = z
  .object(Object.fromEntries(PRICE_CATEGORIES.map((c) => [c, rupees.optional()])) as Record<(typeof PRICE_CATEGORIES)[number], z.ZodOptional<typeof rupees>>)
  .strict();

export class SavePricesDto extends BaseDto {
  static override readonly schema = z.object({
    client: table.optional().meta({ description: "₹ the hotel pays per message, by type; types left out keep their price" }),
    meta: table.optional().meta({ description: "₹ Meta charges per message (India), for the margin; update when Meta changes its rates" }),
    note: z.string().trim().max(300).nullable().optional().meta({ description: "why, for the activity log" }),
  });
}
export type SavePricesBody = z.infer<typeof SavePricesDto.schema>;

export class PriceUsageQueryDto extends BaseDto {
  static override readonly schema = z.object({
    month: z
      .string()
      .regex(/^20\d{2}-(0[1-9]|1[0-2])$/, "A month like 2026-12")
      .optional()
      .meta({ description: "YYYY-MM in India time; default this month" }),
  });
}
export type PriceUsageQuery = z.infer<typeof PriceUsageQueryDto.schema>;

const loose = (description: string) => z.looseObject({}).meta({ description });
export const priceSheetSchema = loose(
  "client, meta (₹ per message by type), lines (category, client, meta, margin, marginPct), isDefault, updatedAt, updatedBy, defaults, appliesWithinSeconds",
);
export const priceUsageSchema = loose(
  "month, totals (messages, charged, metaCost, margin), clients (ndid, hotelName, messages, charged, metaCost, margin, byType), most charged first",
);
