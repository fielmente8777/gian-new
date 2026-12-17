import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { TEAM_ACCESS_AREA_IDS } from "../constants/team-access.js";
import { DASHBOARD_ACTIVITY_ACTIONS } from "../services/team-dashboard.service.js";
import { MAX_ROWS_PER_ADD } from "../services/team-members.service.js";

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
    member: z.string().regex(/^[a-f\d]{24}$/i).optional().meta({ description: "only this team member's activity (user id)" }),
  });
}
export type ActivityListQuery = z.infer<typeof ActivityListQueryDto.schema>;

/** Loose on purpose: every field is checked per row and answered as `problems`. */
export class AddMembersDto extends BaseDto {
  static override readonly schema = z.object({
    rows: z
      .array(
        z.object({
          name: z.string().max(200),
          email: z.string().max(300),
          phone: z.string().max(40),
          password: z.string().max(200),
          locations: z
            .array(z.object({ hid: z.string().trim().min(1).max(32), areas: z.array(z.enum(TEAM_ACCESS_AREA_IDS)).max(30) }))
            .max(50),
        }),
      )
      .min(1)
      .max(MAX_ROWS_PER_ADD),
    sendWelcome: z.boolean().default(true),
    checkOnly: z.boolean().default(false),
  });
}
export type AddMembersBody = z.infer<typeof AddMembersDto.schema>;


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

export const addOptionsSchema = z.object({
  hotelName: z.string().nullable(),
  properties: z.array(z.object({ hid: z.string(), name: z.string().nullable() })),
  areas: z.array(z.object({ id: z.string(), label: z.string(), keys: z.array(z.string()) })),
  frontDeskAreas: z.array(z.string()).meta({ description: "a member with only these areas is a front-desk user" }),
  maxRows: z.number().int(),
});

const seatCount = z.object({ allowed: z.number().int().meta({ description: "-1 = unlimited" }), used: z.number().int() });
export const seatsSchema = z.object({
  enforced: z.boolean().meta({ description: "false: trial, no plan bought on the plans page, or ended; nothing is limited" }),
  planName: z.string().nullable(),
  full: seatCount,
  frontDesk: seatCount,
  extraUserPrice: z.number(),
  frontDeskUserPrice: z.number(),
});

export const addMembersResultSchema = z.object({
  rejected: z.boolean(),
  problems: z.array(z.object({ row: z.number().int(), field: z.string(), message: z.string() })),
  created: z.array(z.object({ row: z.number().int(), id: z.string(), email: z.string(), welcomeEmail: z.string() })),
  failed: z.array(z.object({ row: z.number().int(), email: z.string(), message: z.string() })),
});

// ── team members (the dashboard's team page) ────────────────────────────────

export class TeamMemberIdDto extends BaseDto {
  static override readonly schema = z.object({ id: z.string().regex(/^[a-f\d]{24}$/i, "Invalid id") });
}
export type TeamMemberIdParams = z.infer<typeof TeamMemberIdDto.schema>;

export class UpdateMemberDto extends BaseDto {
  static override readonly schema = z
    .object({
      name: z.string().max(200).optional(),
      phone: z.string().max(40).optional(),
      password: z
        .string()
        .max(200)
        .optional()
        .meta({ description: "empty or left out = keep it; a new one signs the person out on every device" }),
      locations: z
        .array(z.object({ hid: z.string().trim().min(1).max(32), areas: z.array(z.enum(TEAM_ACCESS_AREA_IDS)).max(30) }))
        .max(50)
        .optional()
        .meta({ description: "replaces the properties you can see; the ones you can't see stay as they are" }),
    })
    .refine((b) => Object.values(b).some((v) => v !== undefined), "Send at least one change");
}
export type UpdateMemberBody = z.infer<typeof UpdateMemberDto.schema>;

const welcomeStateSchema = z
  .object({
    status: z.enum(["queued", "sending", "sent", "failed"]),
    requestedAt: z.date(),
    requestedBy: z.string().nullable(),
    sentAt: z.date().nullable(),
    error: z.string().nullable(),
    sends: z.number().int(),
  })
  .nullable();

export const teamMemberSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  email: z.string(),
  phone: z.string().nullable(),
  role: z.string().nullable(),
  isOwner: z.boolean(),
  isAdmin: z.boolean().meta({ description: "admins see every property and area; they are not edited here" }),
  isActive: z.boolean(),
  createdAt: z.string().nullable(),
  locations: z.array(z.object({ hid: z.string(), name: z.string().nullable(), areas: z.array(z.string()) })),
  kind: z.enum(["full", "front_desk"]).meta({ description: "front_desk = only Front desk and Reservation desk" }),
  welcomeEmail: welcomeStateSchema,
});

export const teamPageSchema = addOptionsSchema.extend({
  members: z.array(
    teamMemberSchema.extend({
      canEdit: z.boolean(),
      canRemove: z.boolean(),
      isYou: z.boolean().meta({ description: "the signed-in user; change yourself in your profile" }),
    }),
  ),
});

export const teamDirectorySchema = z.array(
  z.object({
    id: z.string(),
    name: z.string().nullable(),
    email: z.string(),
    phone: z.string().nullable(),
    role: z.string().nullable(),
    isOwner: z.boolean(),
    isAdmin: z.boolean(),
    isActive: z.boolean(),
    locations: z.array(z.object({ hid: z.string(), name: z.string().nullable() })),
  }),
);
