import { VIEWER_ROLE } from "../../users/index.js";
import type { AuthContext } from "../../auth/index.js";
import type { UsersPort } from "../../users/index.js";
import { TEAM_ACCESS_AREAS, type TeamAccessAreaId } from "../constants/team-access.js";
import {
  TeamManageDeniedError,
  TeamMemberInvalidError,
  TeamMemberIsAdminError,
  TeamMemberNotFoundError,
} from "../errors/team.errors.js";
import type {
  ActivityActor,
  ActivityEntry,
  ActivityStore,
  AddMembersResult,
  ClientProperty,
  NewActivityEntry,
  NewMemberInput,
  WelcomeRequestOutcome,
} from "../types/team.types.js";
import { MAX_ROWS_PER_ADD, type TeamMembersService } from "./team-members.service.js";

/** What the signed-in dashboard user may give a new member, and the form's limits. */
export interface TeamAddOptions {
  hotelName: string | null;
  properties: ClientProperty[];
  /** keys: the saved flags each area turns on, so the dashboard can copy an existing member's access */
  areas: { id: TeamAccessAreaId; label: string; keys: string[] }[];
  maxRows: number;
}

/** What the hotel dashboard may write to the activity log. Anything else is refused. */
export const DASHBOARD_ACTIVITY_ACTIONS = [
  "member.signed_in",
  "member.signed_out",
  "team.member_added",
  "team.member_updated",
  "team.member_removed",
  // any other change made in the dashboard (an RTK mutation that worked): details.endpoint names it
  "dashboard.action",
] as const;
export type DashboardActivityAction = (typeof DASHBOARD_ACTIVITY_ACTIONS)[number];

export interface DashboardActivityEvent {
  action: DashboardActivityAction;
  hid?: string | null;
  summary?: string | null;
  details?: Record<string, unknown> | null;
  /** when it happened in the browser; only trusted within the last day, else the server time */
  at?: Date | null;
}

/** The client's name and properties, from the profiles module (the welcome email names them). */
export type HotelLookup = (ndid: string) => Promise<{ hotelName: string | null; properties: ClientProperty[] } | null>;

/**
 * The hotel dashboard's side of the team module:
 * - the dashboard still creates team members through nexon (/user/create), then asks here for
 *   the welcome email, so members added in the dashboard get the same email as from the console;
 * - the dashboard reports what its users did (sign-in, team changes, other saved changes) to the
 *   activity log, which staff read in the console.
 * Everything is scoped to the signed-in user's own account (ndid from the token, never the body).
 */
export class TeamDashboardService {
  constructor(
    private readonly members: TeamMembersService,
    private readonly users: Pick<UsersPort, "findByEmail" | "findById">,
    private readonly hotels: HotelLookup,
    private readonly activity: ActivityStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Admins and users with "Team management" (usermanagement) on any property. */
  static canManageTeam(ctx: AuthContext): boolean {
    return ctx.isAdmin || ctx.perms.includes("usermanagement") || ctx.props.some((p) => p.perms.includes("usermanagement"));
  }

  async requestWelcome(ctx: AuthContext, email: string, resend: boolean): Promise<WelcomeRequestOutcome> {
    if (!TeamDashboardService.canManageTeam(ctx)) throw new TeamManageDeniedError();
    const member = await this.users.findByEmail(email);
    // another account's member looks the same as nobody, so nothing can be probed
    if (!member || member.ndid !== ctx.ndid || member.role === VIEWER_ROLE) throw new TeamMemberNotFoundError();
    if (member.isAdmin) throw new TeamMemberIsAdminError();
    const hotel = await this.hotels(ctx.ndid);
    const actor = await this.actor(ctx);
    return this.members.requestWelcome(member, hotel?.hotelName ?? null, hotel?.properties ?? [], actor, resend);
  }

  /**
   * What this user may give: an admin every property and area; a team member with Team
   * management only the properties they work on and the areas they have themselves (the
   * same rule as the dashboard's single "Add user" form).
   */
  async addOptions(ctx: AuthContext): Promise<TeamAddOptions> {
    if (!TeamDashboardService.canManageTeam(ctx)) throw new TeamManageDeniedError();
    const hotel = await this.hotels(ctx.ndid);
    const all = hotel?.properties ?? [];
    const areas = TEAM_ACCESS_AREAS.map(({ id, label, keys }) => ({ id, label, keys: [...keys] as string[] }));
    if (ctx.isAdmin)
      return {
        hotelName: hotel?.hotelName ?? null,
        properties: all,
        areas,
        maxRows: MAX_ROWS_PER_ADD,
      };
    const mine = new Set(ctx.props.map((p) => p.hid));
    const have = new Set([...ctx.perms, ...ctx.props.flatMap((p) => p.perms)]);
    return {
      hotelName: hotel?.hotelName ?? null,
      properties: all.filter((p) => mine.has(p.hid)),
      areas: areas.filter((a) => a.keys.some((k) => have.has(k))),
      maxRows: MAX_ROWS_PER_ADD,
    };
  }

  /** The dashboard's "Add several" table: every row checked first, nothing saved if one is wrong. */
  async addMembers(
    ctx: AuthContext,
    rows: NewMemberInput[],
    options: { sendWelcome: boolean; checkOnly: boolean },
    ip?: string,
  ): Promise<AddMembersResult> {
    const allowed = await this.addOptions(ctx);
    const areaIds = new Set<string>(allowed.areas.map((a) => a.id));
    for (const row of rows)
      for (const location of row.locations)
        if (location.areas.some((a) => !areaIds.has(a)))
          throw new TeamMemberInvalidError("You can only give access you have yourself");
    const actor = await this.actor(ctx);
    return this.members.add(ctx.ndid, allowed.hotelName, allowed.properties, rows, options, actor, ip);
  }

  /** At most 20 events per call (the dashboard sends them in small batches). */
  async report(ctx: AuthContext, events: DashboardActivityEvent[], ip?: string): Promise<number> {
    const actor = await this.actor(ctx);
    const now = this.now();
    const dayAgo = now.getTime() - 86_400_000;
    const lines: NewActivityEntry[] = events.slice(0, 20).map((e) => ({
      ndid: ctx.ndid,
      hid: e.hid ?? null,
      actor,
      source: "dashboard",
      action: e.action,
      summary: e.summary ?? null,
      details: e.details ?? null,
      ip: ip ?? null,
      at: e.at && e.at.getTime() > dayAgo && e.at.getTime() <= now.getTime() + 60_000 ? e.at : now,
    }));
    await this.activity.create(lines, now);
    return lines.length;
  }

  /**
   * The hotel's own log: only what the hotel's own team did (actor.kind "member"). Anything
   * Eazotel staff did, in the admin console or inside the account, is for the admin console
   * only (owner's decision 2026-11-30). memberId narrows it to one person.
   */
  async list(
    ctx: AuthContext,
    limit: number,
    before?: string,
    memberId?: string,
  ): Promise<{ items: ActivityEntry[]; nextCursor: string | null }> {
    if (!TeamDashboardService.canManageTeam(ctx)) throw new TeamManageDeniedError();
    return this.activity.list({
      ndid: ctx.ndid,
      limit,
      actorKind: "member",
      ...(before ? { before } : {}),
      ...(memberId ? { actorId: memberId } : {}),
    });
  }

  /** The signed-in user, or the Eazotel staff member who opened this account from the console. */
  private async actor(ctx: AuthContext): Promise<ActivityActor> {
    if (ctx.actor) return { kind: "staff", id: null, email: ctx.actor.email, name: null };
    const user = await this.users.findById(ctx.userId);
    return { kind: "member", id: ctx.userId, email: ctx.email, name: user?.displayName ?? user?.userName ?? null };
  }
}
