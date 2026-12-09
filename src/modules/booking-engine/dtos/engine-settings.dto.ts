import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

const hid = z.string().trim().min(1).max(32).meta({ description: "the property" });
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour)");
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const httpsUrl = z.string().trim().max(1000).regex(/^https:\/\/\S+$/, "Use an https:// link");
const line = z.string().max(200);

export const extraSchema = z.object({
  id: z.string().max(60).optional().default(""),
  name: z.string().trim().min(1, "Give the add-on a name").max(80),
  description: z.string().max(300).default(""),
  pricing: z.enum(["per_stay", "per_night", "per_adult_per_night"]),
  price: z.number().min(0).max(1_000_000).meta({ description: "rupees" }),
  needsFlightNumber: z.boolean().default(false),
  active: z.boolean().default(true),
});

export const promoCodeSchema = z.object({
  id: z.string().max(60).optional().default(""),
  code: z.string().trim().min(1).max(30),
  percent: z.number().int().min(1).max(90),
  description: z.string().max(160).default(""),
  public: z.boolean().default(false),
  active: z.boolean().default(true),
  validFrom: day.nullable().default(null),
  validTo: day.nullable().default(null),
  minNights: z.number().int().min(1).max(60).default(1),
});

/** Every field optional: only those sent change. */
export const settingsPatchSchema = z
  .object({
    bookingsOpen: z.boolean(),
    enquiriesOpen: z.boolean(),
    checkInTime: time,
    checkOutTime: time,
    maxNights: z.number().int().min(1).max(90),
    houseRules: z.array(line).max(20),
    highlights: z.array(z.string().max(60)).max(8),
    nearby: z.array(z.object({ name: z.string().max(80), time: z.string().max(40).default("") })).max(12),
    taxRate: z.number().min(0).max(28),
    partPercent: z.number().int().min(5).max(95),
    logoUrl: httpsUrl.nullable(),
    promoCodes: z.array(promoCodeSchema).max(50),
    extras: z.array(extraSchema).max(30),
    payFull: z.boolean(),
    payPart: z.boolean(),
    payAtHotel: z.boolean(),
    addTax: z.boolean(),
    razorpayKeyId: z.string().max(60),
    razorpayKeySecret: z.string().max(100).meta({ description: "write-only; never returned" }),
    brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour like #0A3A75").nullable(),
    bannerUrl: httpsUrl.nullable(),
    mapEmbedUrl: z.string().max(4000).nullable().meta({ description: "Google's Embed a map code or link, or an address; empty = no map" }),
    cancellationPolicy: z.string().max(20_000),
    privacyPolicy: z.string().max(20_000),
    termsAndConditions: z.string().max(20_000),
  })
  .partial()
  .strict();

export class SettingsQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}

export class SettingsBodyDto extends BaseDto {
  static override readonly schema = settingsPatchSchema.extend({ hid });
}

export class AdminSettingsBodyDto extends BaseDto {
  static override readonly schema = settingsPatchSchema;
}

const code = z.string().regex(/^\d{6}$/, "Enter the 6-digit code").meta({ description: "the code emailed to the person signed in" });

export class KeysCodeBodyDto extends BaseDto {
  static override readonly schema = z.object({ hid, purpose: z.enum(["view", "change"]) }).strict();
}

export class KeysRevealBodyDto extends BaseDto {
  static override readonly schema = z.object({ hid, code }).strict();
}

export class KeysChangeBodyDto extends BaseDto {
  static override readonly schema = z
    .object({ hid, code, keyId: z.string().trim().min(1).max(60), keySecret: z.string().trim().min(1).max(100).meta({ description: "write-only" }) })
    .strict();
}
