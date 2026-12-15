import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";

export class GmailConnectDto extends BaseDto {
  static override readonly schema = z.object({
    hid: z.string().trim().min(1).max(64).meta({ example: "88578584" }),
  });
}
export type GmailConnectBody = z.infer<typeof GmailConnectDto.schema>;

export class OAuthCallbackQueryDto extends BaseDto {
  static override readonly schema = z.object({
    code: z.string().max(2000).optional().catch(undefined),
    state: z.string().max(100).optional().catch(undefined),
    error: z.string().max(200).optional().catch(undefined),
  });
}
export type OAuthCallbackQuery = z.infer<typeof OAuthCallbackQueryDto.schema>;

// ── answers (shown in the API docs) ─────────────────────────────────────────

export const gmailConnectSchema = z.object({ url: z.string() });
export const driveConnectSchema = z.object({ authUrl: z.string() });
export const driveStatusSchema = z.object({
  configured: z.boolean(),
  publicAccess: z.literal(true),
  connected: z.boolean(),
  email: z.string().nullable(),
  connectedAt: z.date().nullable(),
  reconnectRequired: z.boolean(),
});
