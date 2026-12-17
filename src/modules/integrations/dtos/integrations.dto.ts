import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { HOTEL_DISCONNECTABLE_APPS, INTEGRATION_APPS } from "../types/integrations.types.js";

const hid = z.string().trim().min(1).max(64);

export class PropertyQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid: hid.optional() });
}

export class PropertyBodyDto extends BaseDto {
  static override readonly schema = z.object({ hid: hid.optional() });
}

export class OtpLessKeysDto extends BaseDto {
  static override readonly schema = z.object({
    hid: hid.optional(),
    clientId: z.string().trim().min(1).max(200),
    clientSecret: z.string().trim().min(1).max(400),
  });
}
export type OtpLessKeysBody = z.infer<typeof OtpLessKeysDto.schema>;
export const otpLessResultSchema = z.object({ app: z.literal("otpless"), connected: z.literal(true), hid: z.string() });

export class HotelAppParamsDto extends BaseDto {
  static override readonly schema = z.object({ app: z.enum(HOTEL_DISCONNECTABLE_APPS) });
}
export type HotelAppParams = z.infer<typeof HotelAppParamsDto.schema>;

export class MetaCallbackQueryDto extends BaseDto {
  static override readonly schema = z.object({
    code: z.string().max(2000).optional(),
    state: z.string().max(4000).optional(),
    error: z.string().max(200).optional(),
    error_reason: z.string().max(200).optional(),
  });
}

export class MetaVerifyQueryDto extends BaseDto {
  static override readonly schema = z.object({
    "hub.mode": z.string().max(50).optional(),
    "hub.verify_token": z.string().max(500).optional(),
    "hub.challenge": z.string().max(500).optional(),
  });
}

// ── responses (documented in /docs)

const warning = z.object({ code: z.string(), message: z.string() });
const appState = z.object({
  app: z.enum(INTEGRATION_APPS),
  connected: z.boolean(),
  level: z.enum(["property", "account"]),
  summary: z.string().nullable(),
  since: z.date().nullable(),
  managedBy: z.enum(["hotel", "eazotel"]).nullable(),
  warnings: z.array(warning),
  details: z.record(z.string(), z.unknown()),
});
export const capabilitiesSchema = z.object({
  whatsappDisconnect: z.boolean(),
  exotelKeys: z.boolean(),
  metaSignIn: z.boolean(),
  metaUnsubscribe: z.boolean(),
});
export const propertyIntegrationsSchema = z.object({
  ndid: z.string(),
  hid: z.string(),
  apps: z.record(z.enum(INTEGRATION_APPS), appState),
});
export const hotelStatusSchema = propertyIntegrationsSchema.extend({
  canManage: z.boolean(),
  capabilities: capabilitiesSchema,
});
export const disconnectResultSchema = z.object({
  app: z.string(),
  changed: z.boolean(),
  message: z.string(),
  pages: z.array(z.object({ pageId: z.string(), name: z.string().nullable() })).optional(),
  finishInApp: z.boolean().optional(),
});
