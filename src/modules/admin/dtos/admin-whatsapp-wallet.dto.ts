import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const ndid = z.string().trim().min(1).max(64);

export class WalletClientParamsDto extends BaseDto {
  static override readonly schema = z.object({ ndid });
}
export type WalletClientParams = z.infer<typeof WalletClientParamsDto.schema>;

export class AdjustWalletDto extends BaseDto {
  static override readonly schema = z.object({
    accountId: z.string().regex(/^[a-f\d]{24}$/i, "Pick the WhatsApp number"),
    direction: z.enum(["add", "remove"]),
    amount: z
      .number()
      .positive("Enter an amount above ₹0")
      .max(100_000, "At most ₹1,00,000 in one change")
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Use rupees and paise only (2 decimals)"),
    reason: z.string().trim().min(3, "Say why, in a few words").max(300),
    /** one per click (crypto.randomUUID), so a retried request changes the balance once */
    idempotencyKey: z
      .string()
      .trim()
      .regex(/^[\w:-]{8,100}$/, "Invalid request key"),
  });
}
export type AdjustWalletBody = z.infer<typeof AdjustWalletDto.schema>;

const loose = (description: string) => z.looseObject({}).meta({ description });
export const walletListSchema = loose(
  "items: every WhatsApp number (accountId, ndid, hid, phone, connected, wallet, hotelName, propertyName, low), lowest balance first",
);
export const clientWalletSchema = loose("ndid, hotelName, accounts (as in the list), history (staff changes and online recharges)");
export const adjustWalletSchema = loose("adjustment (balanceBefore, balanceAfter, by, via), replayed, account");
