import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { Days } from "../services/days.js";

const MAX_DAYS = 366;
const hid = z.string().trim().min(1).max(32);
const accountId = z.string().regex(/^adacct_[A-Za-z0-9]{1,64}$/, "Invalid ChatGPT Ads account id");
const day = z.iso.date("Use YYYY-MM-DD");

export class PropertyQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid: hid.optional() });
}
export class PropertyBodyDto extends BaseDto {
  static override readonly schema = z.object({ hid: hid.optional() });
}
export class AccountParamsDto extends BaseDto {
  static override readonly schema = z.object({ accountId });
}

export class ConnectDto extends BaseDto {
  static override readonly schema = z.object({
    hid: hid.optional(),
    // sent in a header: printable characters only, no spaces or line breaks
    apiKey: z
      .string()
      .trim()
      .regex(/^[\x21-\x7e]{20,400}$/, "Paste the whole key from ChatGPT Ads Manager"),
  });
}
export type ConnectBody = z.infer<typeof ConnectDto.schema>;

export class SyncDto extends BaseDto {
  static override readonly schema = z.object({ accountId });
}

export class ReportQueryDto extends BaseDto {
  static override readonly schema = z
    .object({
      level: z.enum(["account", "campaign", "adgroup"]).default("account"),
      entityId: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,80}$/, "Invalid id")
        .optional(),
      startDate: day,
      endDate: day,
    })
    .refine((q) => q.level === "account" || q.entityId, { message: "Say which one", path: ["entityId"] })
    .refine((q) => q.startDate <= q.endDate, { message: "Must not be before startDate", path: ["endDate"] })
    .refine((q) => Days.count({ start: q.startDate, end: q.endDate }) <= MAX_DAYS, {
      message: `At most ${MAX_DAYS} days`,
      path: ["endDate"],
    });
}
export type ReportQuery = z.infer<typeof ReportQueryDto.schema>;

// --- answers (documented in /docs)

const accountSchema = z.object({
  accountId: z.string(),
  name: z.string().nullable(),
  currency: z.string(),
  timezone: z.string(),
  keyHint: z.string().meta({ description: "the key's last 4 characters; the key itself is never answered" }),
  status: z.enum(["active", "broken"]),
  problem: z.string().nullable(),
  linkedAt: z.date(),
  linkedBy: z.enum(["hotel", "eazotel"]),
  lastSync: z.record(z.string(), z.unknown()).nullable(),
  lastSyncedAt: z.date().nullable(),
});
export const statusSchema = z.object({
  configured: z.boolean(),
  connected: z.boolean(),
  canManage: z.boolean(),
  accounts: z.array(accountSchema),
});
const runSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  trigger: z.enum(["connect", "manual", "daily", "open"]),
  status: z.enum(["queued", "running", "done", "failed"]),
  counts: z.record(z.string(), z.unknown()).nullable(),
  error: z.string().nullable(),
  errorCode: z.string().nullable(),
  createdAt: z.date(),
  finishedAt: z.date().nullable(),
});
export const connectedSchema = z.object({ account: accountSchema, run: runSchema });
export const runsSchema = z.object({ runs: z.array(runSchema) });
export const objectSchema = z.record(z.string(), z.unknown());
