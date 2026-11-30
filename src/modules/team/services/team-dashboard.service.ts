import type { AuthContext } from "../../auth/index.js";
import type { UsersPort } from "../../users/index.js";
import { TeamManageDeniedError, TeamMemberIsAdminError, TeamMemberNotFoundError } from "../errors/team.errors.js";
import type {
  ActivityActor,
  ActivityEntry,
  ActivityStore,
  ClientProperty,
  NewActivityEntry,
  WelcomeRequestOutcome,
} from "../types/team.types.js";
import type { TeamMembersService } from "./team-members.service.js";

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
    if (!member || member.ndid !== ctx.ndid) throw new TeamMemberNotFoundError();
    if (member.isAdmin) throw new TeamMemberIsAdminError();
    const hotel = await this.hotels(ctx.ndid);
    const actor = await this.actor(ctx);
    return this.members.requestWelcome(member, hotel?.hotelName ?? null, hotel?.properties ?? [], actor, resend);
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

  async list(ctx: AuthContext, limit: number, before?: string): Promise<{ items: ActivityEntry[]; nextCursor: string | null }> {
    if (!TeamDashboardService.canManageTeam(ctx)) throw new TeamManageDeniedError();
    return this.activity.list({ ndid: ctx.ndid, limit, ...(before ? { before } : {}) });
  }

  /** The signed-in user, or the Eazotel staff member who opened this account from the console. */
  private async actor(ctx: AuthContext): Promise<ActivityActor> {
    if (ctx.actor) return { kind: "staff", id: null, email: ctx.actor.email, name: null };
    const user = await this.users.findById(ctx.userId);
    return { kind: "member", id: ctx.userId, email: ctx.email, name: user?.displayName ?? user?.userName ?? null };
  }
}
