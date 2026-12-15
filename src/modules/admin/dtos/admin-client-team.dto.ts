import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { MAX_ROWS_PER_ADD, TEAM_ACCESS_AREA_IDS } from "../../team/index.js";

const ndid = z.string().trim().min(1).max(64);
const objectId = z.string().regex(/^[a-f\d]{24}$/i, "Invalid id");

const locations = z
  .array(
    z.object({
      hid: z.string().trim().min(1).max(32),
      areas: z.array(z.enum(TEAM_ACCESS_AREA_IDS)).max(TEAM_ACCESS_AREA_IDS.length),
    }),
  )
  .max(50);

/**
 * Loose on purpose: the team module checks every field and answers a message per row and per
 * cell (`problems`), which the bulk table shows next to each cell.
 */
const memberRow = z.object({
  name: z.string().max(200),
  email: z.string().max(300),
  phone: z.string().max(40),
  password: z.string().max(200),
  locations,
});

export class ClientTeamMemberParamsDto extends BaseDto {
  static override readonly schema = z.object({ ndid, userId: objectId });
}
export type ClientTeamMemberParams = z.infer<typeof ClientTeamMemberParamsDto.schema>;

export class AddTeamMembersDto extends BaseDto {
  static override readonly schema = z.object({
    rows: z.array(memberRow).min(1).max(MAX_ROWS_PER_ADD),
    sendWelcome: z.boolean().default(true).meta({ description: "email each person that their account is ready" }),
    checkOnly: z.boolean().default(false).meta({ description: "only check the rows; save nothing" }),
  });
}
export type AddTeamMembersBody = z.infer<typeof AddTeamMembersDto.schema>;

export class UpdateTeamMemberDto extends BaseDto {
  static override readonly schema = z.object({
    name: z.string().max(200).optional(),
    phone: z.string().max(40).optional(),
    password: z.string().max(200).optional().meta({ description: "empty or left out = keep the current password" }),
    locations: locations.optional(),
  });
}
export type UpdateTeamMemberBody = z.infer<typeof UpdateTeamMemberDto.schema>;

export class SendWelcomeDto extends BaseDto {
  static override readonly schema = z.object({ resend: z.boolean().default(false) });
}
export type SendWelcomeBody = z.infer<typeof SendWelcomeDto.schema>;

export class ClientActivityQueryDto extends BaseDto {
  static override readonly schema = z.object({
    limit: z.coerce.number().int().min(1).max(100).default(40),
    before: z.coerce.date().optional().meta({ description: "nextCursor of the previous page (an ISO time)" }),
    who: z.enum(["all", "staff", "hotel"]).default("all"),
  });
}
export type ClientActivityQuery = z.infer<typeof ClientActivityQueryDto.schema>;

// ── responses ───────────────────────────────────────────────────────────────

const welcomeState = z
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
  isAdmin: z.boolean().meta({ description: "admins see everything and are managed in the hotel dashboard" }),
  isActive: z.boolean(),
  createdAt: z.string().nullable(),
  locations: z.array(z.object({ hid: z.string(), name: z.string().nullable(), areas: z.array(z.string()) })),
  kind: z.enum(["full", "front_desk"]).meta({ description: "front_desk = only Front desk and Reservation desk" }),
  welcomeEmail: welcomeState,
});

const seatCount = z.object({ allowed: z.number().int().meta({ description: "-1 = unlimited" }), used: z.number().int() });

export const clientTeamPageSchema = z.object({
  ndid: z.string(),
  hotelName: z.string().nullable(),
  properties: z.array(z.object({ hid: z.string(), name: z.string().nullable() })),
  areas: z.array(z.object({ id: z.string(), label: z.string() })),
  frontDeskAreas: z.array(z.string()),
  maxRows: z.number().int(),
  members: z.array(teamMemberSchema),
  seats: z.object({
    enforced: z.boolean().meta({ description: "false: trial, no plan bought on the plans page, or ended" }),
    planName: z.string().nullable(),
    full: seatCount,
    frontDesk: seatCount,
    extraUserPrice: z.number(),
    frontDeskUserPrice: z.number(),
  }),
});

const welcomeOutcome = z.enum(["queued", "already_queued", "already_sent", "cooldown", "busy"]);

export const addTeamMembersSchema = z.object({
  rejected: z.boolean().meta({ description: "true = nothing saved, see problems" }),
  problems: z.array(
    z.object({ row: z.number().int(), field: z.enum(["name", "email", "phone", "password", "locations"]), message: z.string() }),
  ),
  created: z.array(
    z.object({ row: z.number().int(), id: z.string(), email: z.string(), welcomeEmail: z.union([welcomeOutcome, z.literal("off")]) }),
  ),
  failed: z.array(z.object({ row: z.number().int(), email: z.string(), message: z.string() })),
});

export const welcomeOutcomeSchema = z.object({ outcome: welcomeOutcome });

export const clientActivitySchema = z.object({
  items: z.array(
    z.union([
      z.object({
        kind: z.literal("staff"),
        id: z.string(),
        action: z.string(),
        actorEmail: z.string().nullable(),
        targetEmail: z.string().nullable(),
        changes: z.record(z.string(), z.object({ from: z.unknown(), to: z.unknown() })).nullable(),
        details: z.record(z.string(), z.unknown()).nullable(),
        at: z.date(),
      }),
      z.object({
        kind: z.literal("hotel"),
        id: z.string(),
        hid: z.string().nullable(),
        action: z.string(),
        actor: z.object({
          kind: z.enum(["staff", "member", "system"]),
          id: z.string().nullable(),
          email: z.string().nullable(),
          name: z.string().nullable(),
        }),
        source: z.enum(["admin", "dashboard", "server"]),
        summary: z.string().nullable(),
        details: z.record(z.string(), z.unknown()).nullable(),
        at: z.date(),
      }),
    ]),
  ),
  nextCursor: z.string().nullable(),
});
