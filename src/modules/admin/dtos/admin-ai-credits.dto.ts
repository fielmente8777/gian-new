import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { UtcDays } from "../../ai-credits/index.js";
import { clientStateQuery } from "./admin-client-states.dto.js";

const ndid = z.string().trim().min(1).max(64);
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");
const credits = z.number().int("Credits are whole numbers").min(1).max(10_000_000);
const reason = z.string().trim().min(3, "Say why, in a few words").max(500);
/** the console makes one per click (crypto.randomUUID), so a retried request applies once */
const idempotencyKey = z
  .string()
  .trim()
  .regex(/^[\w:-]{8,100}$/, "Invalid request key");
const money = z.number().min(0).max(1_000_000);
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a 3-letter currency code");
const status = z.enum(["active", "inactive"]);
const atLeastOne = <T extends z.ZodObject>(schema: T) =>
  schema.refine((value) => Object.keys(value).length > 0, "Change at least one field");
const optionalSearch = z
  .string()
  .trim()
  .max(100)
  .optional()
  .transform((value) => value || undefined);

// ── clients ─────────────────────────────────────────────────────────────────────────────

export class AiClientParamsDto extends BaseDto {
  static override readonly schema = z.object({ ndid });
}
export type AiClientParams = z.infer<typeof AiClientParamsDto.schema>;

export class AiClientListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    after: ndid.optional().meta({ description: "`nextCursor` from the previous page" }),
    search: optionalSearch.meta({ description: "part of the hotel name, domain or hotel email, or an exact ndid" }),
    state: clientStateQuery,
  });
}
export type AiClientListQuery = z.infer<typeof AiClientListQueryDto.schema>;

export class LedgerQueryDto extends BaseDto {
  static override readonly schema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    before: objectId.optional().meta({ description: "`nextCursor` from the previous page" }),
  });
}
export type LedgerQuery = z.infer<typeof LedgerQueryDto.schema>;

export class ChatUsageQueryDto extends BaseDto {
  static override readonly schema = z.object({
    days: z.coerce.number().int().min(1).max(366).default(30),
    app: z.enum(["whatsapp", "instagram", "messenger", "website_chatbot"]).optional(),
    search: optionalSearch.meta({ description: "part of the guest's name or number" }),
    sort: z.enum(["credits", "replies", "recent"]).default("credits"),
    page: z.coerce.number().int().min(1).max(10_000).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  });
}
export type ChatUsageQueryInput = z.infer<typeof ChatUsageQueryDto.schema>;

export class AdjustCreditsDto extends BaseDto {
  static override readonly schema = z.object({
    direction: z.enum(["add", "deduct"]),
    amount: credits,
    reason,
    idempotencyKey,
  });
}
export type AdjustCreditsBody = z.infer<typeof AdjustCreditsDto.schema>;

export class WalletStatusDto extends BaseDto {
  static override readonly schema = z.object({ status: z.enum(["active", "suspended"]), reason });
}
export type WalletStatusBody = z.infer<typeof WalletStatusDto.schema>;

export class BulkGrantDto extends BaseDto {
  static override readonly schema = z.object({
    ndids: z
      .array(ndid)
      .min(1)
      .max(200)
      .refine((list) => new Set(list).size === list.length, "A client is listed twice"),
    amount: credits,
    reason,
    batchId: idempotencyKey.meta({ description: "one per bulk action; each client's change uses `<batchId>:<ndid>`" }),
  });
}
export type BulkGrantBody = z.infer<typeof BulkGrantDto.schema>;

// ── pricing, packages, settings ─────────────────────────────────────────────────────────

export class IdParamsDto extends BaseDto {
  static override readonly schema = z.object({ id: objectId });
}
export type IdParams = z.infer<typeof IdParamsDto.schema>;

const pricingFields = {
  provider: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9][a-z0-9_-]{0,39}$/, "Invalid provider"),
  model: z
    .string()
    .trim()
    .regex(/^[\w.:/-]{1,100}$/, "Invalid model"),
  inputPrice: money.meta({ description: "per 1M input tokens, in `currency`" }),
  outputPrice: money.meta({ description: "per 1M output tokens" }),
  embeddingPrice: money.meta({ description: "per 1M embedding tokens" }),
  requestPrice: money.meta({ description: "per call, for APIs not billed by tokens (speech-to-text)" }),
  currency,
  creditConversionRate: z
    .number()
    .positive()
    .max(10_000_000)
    .meta({ description: "credits charged per 1 unit of provider cost; carries the margin" }),
  status,
};

export class CreatePricingDto extends BaseDto {
  static override readonly schema = z.object({
    ...pricingFields,
    inputPrice: pricingFields.inputPrice.default(0),
    outputPrice: pricingFields.outputPrice.default(0),
    embeddingPrice: pricingFields.embeddingPrice.default(0),
    requestPrice: pricingFields.requestPrice.default(0),
    currency: currency.default("USD"),
    status: status.default("active"),
  });
}
export type CreatePricingBody = z.infer<typeof CreatePricingDto.schema>;

export class UpdatePricingDto extends BaseDto {
  static override readonly schema = atLeastOne(z.object(pricingFields).partial());
}
export type UpdatePricingBody = z.infer<typeof UpdatePricingDto.schema>;

const packageFields = {
  name: z.string().trim().min(1).max(60),
  credits,
  price: z
    .number()
    .min(1)
    .max(10_000_000)
    .meta({ description: "what the hotel pays, in `currency` (₹), GST included" }),
  currency,
  status,
  popular: z.boolean(),
  sortOrder: z.number().int().min(0).max(10_000),
};

export class CreatePackageDto extends BaseDto {
  static override readonly schema = z.object({
    ...packageFields,
    currency: currency.default("INR"),
    status: status.default("active"),
    popular: z.boolean().default(false),
    sortOrder: packageFields.sortOrder.default(0),
  });
}
export type CreatePackageBody = z.infer<typeof CreatePackageDto.schema>;

export class UpdatePackageDto extends BaseDto {
  static override readonly schema = atLeastOne(z.object(packageFields).partial());
}
export type UpdatePackageBody = z.infer<typeof UpdatePackageDto.schema>;

export class AiSettingsDto extends BaseDto {
  static override readonly schema = z
    .object({
      credits: z
        .object({
          enabled: z.boolean().meta({ description: "Charge AI credits at all. Off: AI is free and never blocked" }),
          lowThreshold: z.number().int().min(0).max(10_000_000),
          criticalThreshold: z.number().int().min(0).max(10_000_000),
          chatReserveCredits: z.number().int().min(1).max(100_000),
          reserveMultiplier: z.number().min(1).max(10),
          reservationTtlMinutes: z.number().int().min(5).max(1440),
          fallbackCreditsPer1kTokens: z.number().min(0).max(100_000),
          fallbackCreditsPerRequest: z.number().min(0).max(100_000),
          tokensPerRupee: z
            .number()
            .int()
            .min(1)
            .max(100_000_000)
            .meta({ description: "Display only: tokens shown per ₹1 of wallet balance on the recharge packages" }),
          servicePrices: z
            .record(
              z.string().regex(/^[a-z0-9_]{1,60}$/, "Use the service key, e.g. whatsapp_ai"),
              z
                .number()
                .positive("Every AI use is charged: use a price above 0")
                .max(100_000)
                .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "At most 2 decimals (paise)"),
            )
            .refine((m) => Object.keys(m).length <= 100, "At most 100 services")
            .meta({
              description:
                "Price per use in ₹ by service, above 0 (replaces the whole list). A service left out costs gian's default price",
            }),
          pricingMode: z.enum(["flat", "cost_plus"]).meta({
            description: "flat: the price per use above. cost_plus: what the AI cost us × marginMultiplier (needs usdInrRate)",
          }),
          marginMultiplier: z
            .number()
            .min(1, "The hotel can't pay less than the AI costs us")
            .max(100)
            .refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, "At most 3 decimals")
            .meta({ description: "₹ the hotel pays per ₹ the AI costs us: 1.5 = we pay ₹100, the hotel pays ₹150" }),
          usdInrRate: z
            .number()
            .min(1)
            .max(1000)
            .nullable()
            .meta({ description: "₹ per US dollar, to charge USD model prices in ₹ (also used for display)" }),
        })
        .partial()
        .optional()
        .meta({ description: "gian's credit settings: on/off, low-balance levels, holds, rates for unpriced models" }),
      pool: z
        .object({
          lowPoolUsd: z.number().min(0).max(1_000_000),
          lowRunwayDays: z.number().min(0).max(365),
          alertEmails: z.array(z.string().trim().toLowerCase().pipe(z.email())).max(20),
          usdInrRate: z.number().positive().max(1000).nullable(),
          chargingFrom: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a day like 2027-01-01")
            .refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)), "Not a real day")
            .nullable()
            .meta({ description: "UTC day hotels started paying for AI; before it is the free trial. null = still free" }),
          alertWhatsappNumbers: z
            .array(
              z
                .string()
                .trim()
                .regex(/^\+?[\d\s-]{10,20}$/, "Use a phone number with its country code, e.g. +91 98765 43210"),
            )
            .max(10)
            .meta({ description: "told on WhatsApp, from Eazotel's own number, when OpenAI needs money" }),
          alertMaxReminders: z
            .number()
            .int()
            .min(1)
            .max(30)
            .meta({ description: "messages (one a day) about the same problem before staying silent until OpenAI has credit again" }),
          alertWhatsappTemplate: z
            .object({
              name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "Use the template's name, e.g. openai_balance_low"),
              language: z.string().trim().regex(/^[a-z]{2,3}(_[A-Z]{2})?$/, "e.g. en or en_US"),
            })
            .meta({ description: "the approved WhatsApp template; its body takes {{1}} what happened, {{2}} what to do" }),
        })
        .partial()
        .optional()
        .meta({ description: "OpenAI pool alerts and the USD→INR rate used for display" }),
    })
    .refine(
      (v) => Object.keys(v.credits ?? {}).length + Object.keys(v.pool ?? {}).length > 0,
      "Change at least one setting",
    );
}
export type AiSettingsBody = z.infer<typeof AiSettingsDto.schema>;

// ── the OpenAI account ──────────────────────────────────────────────────────────────────

const paidOn = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
  .refine((v) => UtcDays.isDate(v), "Not a real date");
const topUpFields = {
  // a balance can be 0 or below (OpenAI lets usage run a little past it); a top-up is always more than 0
  amountUsd: z.number().min(-10_000).max(1_000_000),
  paidOn: paidOn.meta({ description: "the day the money reached OpenAI (UTC)" }),
  note: z
    .string()
    .trim()
    .max(300)
    .transform((v) => v || null)
    .nullable(),
};

export class CreateTopUpDto extends BaseDto {
  static override readonly schema = z
    .object({
      ...topUpFields,
      note: topUpFields.note.default(null),
      kind: z.enum(["topup", "balance"]).default("topup").meta({
        description:
          "topup: money paid into OpenAI. balance: the balance OpenAI's billing page shows today; the latest one " +
          "restarts the count (later top-ups added, spend after that day taken off)",
      }),
    })
    .refine((v) => v.kind === "balance" || v.amountUsd > 0, { path: ["amountUsd"], message: "A top-up must be more than 0" });
}
export type CreateTopUpBody = z.infer<typeof CreateTopUpDto.schema>;

export class UpdateTopUpDto extends BaseDto {
  static override readonly schema = atLeastOne(z.object(topUpFields).partial());
}
export type UpdateTopUpBody = z.infer<typeof UpdateTopUpDto.schema>;

export class AlertTestDto extends BaseDto {
  static override readonly schema = z.object({
    to: z
      .string()
      .trim()
      .regex(/^\+?[\d\s-]{10,20}$/, "Use a phone number with its country code, e.g. +91 98765 43210"),
  });
}
export type AlertTestBody = z.infer<typeof AlertTestDto.schema>;

export class UsageQueryDto extends BaseDto {
  static override readonly schema = z.object({ days: z.coerce.number().int().min(1).max(90).default(30) });
}
export type UsageQuery = z.infer<typeof UsageQueryDto.schema>;

export class InsightsQueryDto extends BaseDto {
  static override readonly schema = z.object({ days: z.coerce.number().int().min(1).max(732).default(30) });
}
export type InsightsQuery = z.infer<typeof InsightsQueryDto.schema>;

// ── payment links ───────────────────────────────────────────────────────────────────────

const phoneOrEmail = z.string().trim().min(3).max(200);

export class PaymentLinkListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(25),
    before: objectId.optional().meta({ description: "`nextCursor` from the previous page" }),
    ndid: ndid.optional().meta({ description: "only this client's links" }),
    status: z.enum(["created", "paid", "expired", "cancelled"]).optional(),
  });
}
export type PaymentLinkListQuery = z.infer<typeof PaymentLinkListQueryDto.schema>;

export class CreatePaymentLinkDto extends BaseDto {
  static override readonly schema = z
    .object({
      ndid,
      packageId: objectId.optional().meta({ description: "a package from Pricing & packages" }),
      amount: z
        .number()
        .int("Use whole rupees")
        .min(1)
        .max(10_000_000)
        .optional()
        .meta({ description: "or any amount in ₹ before GST, added to the wallet ₹ for ₹" }),
      expiresInDays: z.number().int().min(1).max(90).default(7),
      note: z.string().trim().max(500).optional().meta({ description: "added to the email" }),
    })
    .refine((v) => Boolean(v.packageId) !== (v.amount !== undefined), "Pick a package or type an amount (one of them)");
}
export type CreatePaymentLinkBody = z.infer<typeof CreatePaymentLinkDto.schema>;

export class SendPaymentLinkDto extends BaseDto {
  static override readonly schema = z
    .object({
      channel: z.enum(["email", "whatsapp"]),
      to: z.array(phoneOrEmail).min(1).max(10),
    })
    .superRefine((v, ctx) => {
      for (const to of v.to) {
        const ok =
          v.channel === "email"
            ? z.email().safeParse(to.toLowerCase()).success
            : /^\+?[\d\s-]{10,20}$/.test(to);
        if (!ok)
          ctx.addIssue({
            code: "custom",
            message:
              v.channel === "email" ? `${to} is not an email address` : `${to}: use a phone number with its country code`,
          });
      }
    });
}
export type SendPaymentLinkBody = z.infer<typeof SendPaymentLinkDto.schema>;

export class CostsQueryDto extends BaseDto {
  static override readonly schema = z.object({ days: z.coerce.number().int().min(7).max(180).default(30) });
}
export type CostsQuery = z.infer<typeof CostsQueryDto.schema>;

export class AiAuditQueryDto extends BaseDto {
  static override readonly schema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: objectId.optional(),
    ndid: ndid.optional().meta({ description: "only this client's entries" }),
  });
}
export type AiAuditQuery = z.infer<typeof AiAuditQueryDto.schema>;

const loose = (description: string) => z.looseObject({}).meta({ description });
export const aiOverviewSchema = loose(
  "openai (pool, spend, runway, lastSync), credits (wallet totals), coverage, alerts, lowWallets",
);
export const aiClientPageSchema = loose(
  "items (ndid, hotelName, wallet, level, state), nextCursor, stateCounts (first page: all/active/ending/ended/stopped/none)",
);
export const aiClientSchema = loose("client, wallet, level, usage (last 30 days by service and model)");
export const chatUsageSchema = loose(
  "items (chatId, app, name, contact, replies, failed, credits, tokens, costUsd, lastUsedAt, lead), page, limit, total, totals, unlinked",
);
export const ledgerPageSchema = loose(
  "items (type, amount, balanceBefore/After, description, performedBy), nextCursor",
);
export const adjustmentSchema = loose("transactionId, balanceBefore, balanceAfter, replayed");
export const bulkGrantSchema = loose("results per client (ok, balanceAfter or error code), granted, failed");
export const pricingListSchema = loose(
  "items (with costPerCreditUsd / costPerCreditInr / margin), appliesWithinSeconds",
);
export const pricingRowSchema = loose("the pricing row, appliesWithinSeconds");
export const packageListSchema = loose("packages");
export const aiSettingsSchema = loose("credits (gian's settings), pool (alerts and USD→INR rate)");
export const topUpListSchema = loose("items, totalUsd");
export const aiUsageSchema = loose(
  "OpenAI usage (totals, daily, models, apiKeys, projects), Eazotel features (services) and failures; or { sent }",
);
export const topUpSchema = loose("the top-up");
export const reconciliationSchema = loose("days (openaiUsd, trackedUsd, billedUsd, gapUsd), totals, lineItems");
export const syncStatusSchema = loose("at, ok, from, to, rows, error");
export const aiAuditPageSchema = loose("items from gian's aiadminauditlogs, nextCursor");
export const aiProfitSchema = loose(
  "rates (usdInrRate, rateAssumed, marginMultiplier, chargingFrom), totals (charged, cost, costUsd, profit, atMargin, paid, gstCollected, billed, billedUsd, unattributed), phases (free, charging), clients, services, packages, daily, monthly",
);
export const aiClientInsightSchema = loose(
  "rates, totals (cost, costUsd, charged, profit, atMargin, tokens, paid), phases (free, charging), services, models, daily, monthly",
);
export const aiAdoptionSchema = loose("totals (clients, usingAi, adoptionPct, active7, newInPeriod, paying), features, clients, daily");
export const paymentLinkSchema = loose("the payment link (linkId, url, status, package, credits, amounts, sends)");
export const paymentLinkPageSchema = loose("items, nextCursor, configured, whatsappReady");
export const paymentLinkSendSchema = loose("results per address (ok, error), link");
export const linkContactsSchema = loose("hotelName, emails, phones");
