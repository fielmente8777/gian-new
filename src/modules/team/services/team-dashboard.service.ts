import { VIEWER_ROLE } from "../../users/index.js";
import type { AuthContext } from "../../auth/index.js";
import type { UsersPort } from "../../users/index.js";
import { FRONT_DESK_AREAS, TEAM_ACCESS_AREAS, TeamAccess, type TeamAccessAreaId } from "../constants/team-access.js";
import {
  TeamManageDeniedError,
  TeamMemberInvalidError,
  TeamMemberIsAdminError,
  TeamMemberIsSelfError,
  TeamMemberNotFoundError,
  TeamMemberOutOfScopeError,
} from "../errors/team.errors.js";
import type {
  ActivityActor,
  ActivityEntry,
  ActivityStore,
  AddMembersResult,
  ClientProperty,
  MemberChangesInput,
  NewActivityEntry,
  NewMemberInput,
  TeamMemberView,
  TeamSeats,
  WelcomeRequestOutcome,
} from "../types/team.types.js";
import { MAX_ROWS_PER_ADD, type TeamMembersService } from "./team-members.service.js";
import { TeamSeatsService } from "./team-seats.service.js";

/** The dashboard's team page: the team, and what the signed-in user may give or change. */
export interface TeamPage extends TeamAddOptions {
  members: (TeamMemberView & { canEdit: boolean; canRemove: boolean; isYou: boolean })[];
}

/** One person in the account's team directory: who they are, never what they may do. */
export interface TeamDirectoryEntry {
  id: string;
  name: string | null;
  email: string;
  phone: string | null;
  role: string | null;
  isOwner: boolean;
  isAdmin: boolean;
  isActive: boolean;
  /** the properties they work at (admins: none listed, they reach every property) */
  locations: { hid: string; name: string | null }[];
}

/** The dashboard's team page: the team, and what the signed-in user may give or change. */
export interface TeamPage extends TeamAddOptions {
  members: (TeamMemberView & { canEdit: boolean; canRemove: boolean; isYou: boolean })[];
}

/** One person in the account's team directory: who they are, never what they may do. */
export interface TeamDirectoryEntry {
  id: string;
  name: string | null;
  email: string;
  phone: string | null;
  role: string | null;
  isOwner: boolean;
  isAdmin: boolean;
  isActive: boolean;
  /** the properties they work at (admins: none listed, they reach every property) */
  locations: { hid: string; name: string | null }[];
}

/** What the signed-in dashboard user may give a new member, and the form's limits. */
export interface TeamAddOptions {
  hotelName: string | null;
  properties: ClientProperty[];
  /** keys: the saved flags each area turns on, so the dashboard can copy an existing member's access */
  areas: { id: TeamAccessAreaId; label: string; keys: string[] }[];
  /** the areas of a front-desk user; a member with only these is counted as one */
  frontDeskAreas: TeamAccessAreaId[];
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

/**
 * Where an Eazotel staff member's own actions inside a client's dashboard go (after "Open
 * dashboard"): the admin audit log, so the console's Activity page shows what they did there
 * and the hotel's own log stays the hotel team's (owner's decision 2026-11-30).
 */
export type StaffActivitySink = (
  staff: { id: string; email: string },
  account: { ndid: string; email: string },
  lines: NewActivityEntry[],
) => Promise<void>;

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
    private readonly users: Pick<UsersPort, "findByEmail" | "findById" | "listByNdid">,
    private readonly hotels: HotelLookup,
    private readonly activity: ActivityStore,
    private readonly now: () => Date = () => new Date(),
    /** counts the team against the plan; without one nothing is limited (tests) */
    private readonly seatCounter: TeamSeatsService = new TeamSeatsService(users, null),
    /** staff actions inside the account; without one they stay in the hotel log (tests) */
    private readonly staffActivity: StaffActivitySink | null = null,
  ) {}

  /** Admins and users with "Team management" (usermanagement) on any property. */
  static canManageTeam(ctx: AuthContext): boolean {
    return (
      ctx.isAdmin || ctx.perms.includes("usermanagement") || ctx.props.some((p) => p.perms.includes("usermanagement"))
    );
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
    const frontDeskAreas = [...FRONT_DESK_AREAS];
    if (ctx.isAdmin)
      return {
        hotelName: hotel?.hotelName ?? null,
        properties: all,
        areas,
        frontDeskAreas,
        maxRows: MAX_ROWS_PER_ADD,
      };
    const mine = new Set(ctx.props.map((p) => p.hid));
    const have = new Set([...ctx.perms, ...ctx.props.flatMap((p) => p.perms)]);
    return {
      hotelName: hotel?.hotelName ?? null,
      properties: all.filter((p) => mine.has(p.hid)),
      areas: areas.filter((a) => a.keys.some((k) => have.has(k))),
      frontDeskAreas,
      maxRows: MAX_ROWS_PER_ADD,
    };
  }

  /** Users the plan pays for and users on the team, for the Team page and the add form. */
  async seats(ctx: AuthContext): Promise<TeamSeats> {
    if (!TeamDashboardService.canManageTeam(ctx)) throw new TeamManageDeniedError();
    return this.seatCounter.seats(ctx.ndid);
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
    // the plan pays for so many full and front-desk users: checked before anything is saved
    const kinds = rows.map((r) => TeamAccess.kindOf(false, r.locations));
    await this.seatCounter.assertRoom(ctx.ndid, {
      full: kinds.filter((k) => k === "full").length,
      frontDesk: kinds.filter((k) => k === "front_desk").length,
    });
    const actor = await this.actor(ctx);
    return this.members.add(ctx.ndid, allowed.hotelName, allowed.properties, rows, options, actor, ip);
  }


  /**
   * At most 20 events per call (the dashboard sends them in small batches). A staff member
   * working inside the account (switch-in token names them) goes to the audit log instead.
   */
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
    if (ctx.actor && this.staffActivity) {
      await this.staffActivity({ id: ctx.actor.sub, email: ctx.actor.email }, { ndid: ctx.ndid, email: ctx.email }, lines);
      return lines.length;
    }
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

  /**
   * GET /team/directory, for every signed-in user of the account: the names the dashboard shows
   * for "assigned to", "called by" and the like. No access areas and no welcome-email state, so
   * it gives nothing a team member without Team management should not see.
   */
  async directory(ctx: AuthContext): Promise<TeamDirectoryEntry[]> {
    const hotel = await this.hotels(ctx.ndid);
    const members = await this.members.members(ctx.ndid, hotel?.properties ?? []);
    return members.map((m) => ({
      id: m.id,
      name: m.name,
      email: m.email,
      phone: m.phone,
      role: m.role,
      isOwner: m.isOwner,
      isAdmin: m.isAdmin,
      isActive: m.isActive,
      locations: m.locations.map((l) => ({ hid: l.hid, name: l.name })),
    }));
  }

  /**
   * GET /team/members. Everyone on the account (view-only logins have their own screen), never
   * a password hash. A team member with Team management sees each person's properties only
   * where they work themselves. `canEdit` / `canRemove` say what this user may do to each row.
   */
  async listMembers(ctx: AuthContext): Promise<TeamPage> {
    const options = await this.addOptions(ctx);
    const visible = new Set(options.properties.map((p) => p.hid));
    const members = await this.members.members(ctx.ndid, options.properties);
    return {
      ...options,
      members: members.map((m) => {
        const inScope = this.inScope(ctx, m, visible);
        const isYou = m.id === ctx.userId;
        const editable = !m.isAdmin && !isYou && inScope;
        return {
          ...m,
          locations: ctx.isAdmin ? m.locations : m.locations.filter((l) => visible.has(l.hid)),
          canEdit: editable,
          canRemove: editable,
          isYou,
        };
      }),
    };
  }

  /**
   * PATCH /team/members/:id. Only team members (never the owner, an admin or yourself). A team
   * member with Team management changes only people whose every property is one of theirs, and
   * gives only areas they have themselves. A password change signs the person out everywhere.
   */
  async updateMember(ctx: AuthContext, userId: string, changes: MemberChangesInput, ip?: string): Promise<TeamMemberView> {
    const options = await this.writable(ctx, userId, "change");
    if (changes.locations) {
      const member = await this.members.findMember(ctx.ndid, userId);
      const grantable = new Set<string>(options.areas.map((a) => a.id));
      const visible = new Set(options.properties.map((p) => p.hid));
      const had = new Map(member.locations.map((l) => [l.hid, TeamAccess.areasOf(l.scopes)]));
      // areas the caller can't give stay as they were (the form only shows the ones they can)
      const locations = changes.locations.map((l) => {
        if (l.areas.some((a) => !grantable.has(a))) throw new TeamMemberInvalidError("You can only give access you have yourself");
        const kept = (had.get(l.hid) ?? []).filter((a) => !grantable.has(a));
        return { hid: l.hid, areas: [...new Set([...l.areas, ...kept])] };
      });
      changes = { ...changes, locations };
      // a front-desk user who becomes a full user needs a free full-user place on the plan
      const before = TeamAccess.kindOf(false, member.locations.map((l) => ({ areas: TeamAccess.areasOf(l.scopes) })));
      const after = TeamAccess.kindOf(false, [
        ...member.locations.filter((l) => !visible.has(l.hid)).map((l) => ({ areas: TeamAccess.areasOf(l.scopes) })),
        ...locations,
      ]);
      if (before !== after)
        await this.seatCounter.assertRoom(ctx.ndid, {
          full: after === "full" ? 1 : -1,
          frontDesk: after === "front_desk" ? 1 : -1,
        });
    }
    const { after } = await this.members.update(ctx.ndid, options.properties, userId, changes, await this.actor(ctx), ip);
    return after;
  }

  /** DELETE /team/members/:id. Same limits as updateMember; the person is signed out everywhere. */
  async removeMember(ctx: AuthContext, userId: string, ip?: string): Promise<TeamMemberView> {
    const options = await this.writable(ctx, userId, "remove");
    return this.members.remove(ctx.ndid, options.properties, userId, await this.actor(ctx), ip);
  }

  /** Checks that this user may change or remove that person; answers the user's options. */
  private async writable(ctx: AuthContext, userId: string, action: "change" | "remove"): Promise<TeamAddOptions> {
    const options = await this.addOptions(ctx);
    if (userId === ctx.userId) throw new TeamMemberIsSelfError();
    // not found, an admin or a view-only login: the same answers as everywhere else
    const member = await this.members.findMember(ctx.ndid, userId);
    const visible = new Set(options.properties.map((p) => p.hid));
    if (!ctx.isAdmin && member.locations.some((l) => !visible.has(l.hid))) throw new TeamMemberOutOfScopeError(action);
    return options;
  }

  /** An admin reaches everyone; a team member only people whose every property is one of theirs. */
  private inScope(ctx: AuthContext, member: TeamMemberView, visible: Set<string>): boolean {
    return ctx.isAdmin || member.locations.every((l) => visible.has(l.hid));
  }

  /** The signed-in user, or the Eazotel staff member who opened this account from the console. */
  private async actor(ctx: AuthContext): Promise<ActivityActor> {
    if (ctx.actor) return { kind: "staff", id: null, email: ctx.actor.email, name: null };
    const user = await this.users.findById(ctx.userId);
    return { kind: "member", id: ctx.userId, email: ctx.email, name: user?.displayName ?? user?.userName ?? null };
  }
}
