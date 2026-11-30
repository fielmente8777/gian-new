import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { DASHBOARD_ACTIVITY_ACTIONS } from "../services/team-dashboard.service.js";

/** Small, flat details only: no documents, no bodies (SERVER-SAFETY.md §3). */
const details = z
  .record(z.string().max(40), z.union([z.string().max(300), z.number(), z.boolean(), z.null()]))
  .refine((value) => Object.keys(value).length <= 15, "At most 15 details")
  .nullable()
  .optional();

export class WelcomeEmailDto extends BaseDto {
  static override readonly schema = z.object({
    email: z.string().trim().min(3).max(254),
    resend: z.boolean().default(false).meta({ description: "send again although it went out before" }),
  });
}
export type WelcomeEmailBody = z.infer<typeof WelcomeEmailDto.schema>;

export class ReportActivityDto extends BaseDto {
  static override readonly schema = z.object({
    events: z
      .array(
        z.object({
          action: z.enum(DASHBOARD_ACTIVITY_ACTIONS),
          hid: z.string().trim().max(32).nullable().optional(),
          summary: z.string().trim().max(200).nullable().optional(),
          details,
          at: z.coerce.date().nullable().optional(),
        }),
      )
      .min(1)
      .max(20),
  });
}
export type ReportActivityBody = z.infer<typeof ReportActivityDto.schema>;

export class ActivityListQueryDto extends BaseDto {
  static override readonly schema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    before: z.string().regex(/^[a-f\d]{24}$/i).optional(),
  });
}
export type ActivityListQuery = z.infer<typeof ActivityListQueryDto.schema>;

// ── responses ───────────────────────────────────────────────────────────────

export const welcomeOutcomeSchema = z.object({
  outcome: z.enum(["queued", "already_queued", "already_sent", "cooldown", "busy"]),
});

export const activityActorSchema = z.object({
  kind: z.enum(["staff", "member", "system"]),
  id: z.string().nullable(),
  email: z.string().nullable(),
  name: z.string().nullable(),
});

export const activityEntrySchema = z.object({
  id: z.string(),
  hid: z.string().nullable(),
  at: z.date(),
  actor: activityActorSchema,
  source: z.enum(["admin", "dashboard", "server"]),
  action: z.string(),
  summary: z.string().nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
});

export const activityPageSchema = z.object({
  items: z.array(activityEntrySchema),
  nextCursor: z.string().nullable(),
});
