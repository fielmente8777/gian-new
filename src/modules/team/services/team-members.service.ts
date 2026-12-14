import { createHash } from "node:crypto";

import { ACCESS_SCOPE_KEYS, VIEWER_ROLE, type TeamLocationInput, type UserRecord, type UsersPort } from "../../users/index.js";
import { TEAM_ACCESS_AREAS, TeamAccess } from "../constants/team-access.js";
import {
  TeamMemberInvalidError,
  TeamMemberIsAdminError,
  TeamMemberNotFoundError,
  TeamMemberOutOfScopeError,
} from "../errors/team.errors.js";
import type {
  ActivityActor,
  ActivityStore,
  AddMembersResult,
  ClientProperty,
  MemberChangesInput,
  MemberLocationInput,
  NewActivityEntry,
  NewMemberInput,
  RowProblem,
  TeamMemberView,
  WelcomeEmailStore,
  WelcomeRequestOutcome,
} from "../types/team.types.js";
import { MemberFields } from "./member-fields.js";
import type { WelcomeEmailQueue } from "./welcome-email.queue.js";

/** Most people one bulk add may hold. Saving is one write per person, so 100 stays well under a few seconds. */
export const MAX_ROWS_PER_ADD = 100;

const AREA_LABEL = new Map<string, string>(TEAM_ACCESS_AREAS.map((a) => [a.id, a.label]));

type Users = Pick<
  UsersPort,
  "listByNdid" | "emailsInUse" | "createTeamMember" | "updateTeamMember" | "removeTeamMember"
>;

/**
 * A client's hotel team (Zucks_users) for the admin console: list, add one or many, edit,
 * remove, and the welcome email. Every member is stored exactly as nexon's /user/create
 * stores one, so the hotel dashboard (still on nexon) shows and edits them as usual.
 *
 * `properties` is always what the caller may see: an admin assigned to some of the client's
 * properties can only give access to those, and never loses a member's other properties.
 * Every change is written to the hotel activity log (hotel_activity_logs).
 */
export class TeamMembersService {
  constructor(
    private readonly users: Users,
    private readonly welcome: WelcomeEmailQueue,
    private readonly welcomeStore: Pick<WelcomeEmailStore, "states" | "forget">,
    private readonly activity: Pick<ActivityStore, "create">,
    private readonly now: () => Date = () => new Date(),
    /** signs a person out of every device (auth module); after a password change or removal */
    private readonly endSessions: (userId: string) => Promise<void> = async () => {},
  ) {}

  /** nexon's password hash: unsalted SHA-256 hex (usecases/user_usecase.py test_add_user). */
  static legacyHash(password: string): string {
    return createHash("sha256").update(password, "utf8").digest("hex");
  }

  async members(ndid: string, properties: ClientProperty[]): Promise<TeamMemberView[]> {
    // view-only logins have their own screen (viewers module)
    const users = (await this.users.listByNdid(ndid)).filter((u) => u.role !== VIEWER_ROLE);
    const ownerId = users.find((u) => u.isAdmin)?.id ?? null;
    const states = await this.welcomeStore.states(users.filter((u) => !u.isAdmin).map((u) => u.id));
    const names = new Map(properties.map((p) => [p.hid, p.name]));
    return users
      .map((u) => this.view(u, u.id === ownerId, names, states.get(u.id) ?? null))
      .sort(
        (a, b) =>
          Number(b.isOwner) - Number(a.isOwner) ||
          Number(b.isAdmin) - Number(a.isAdmin) ||
          (a.name ?? a.email).localeCompare(b.name ?? b.email),
      );
  }

  /**
   * Checks every row first; when any row has a problem nothing is saved and every problem is
   * returned, so the bulk table can mark them all at once. checkOnly stops after the check.
   * Then saves one person at a time; a row that fails (the email was taken meanwhile) never
   * stops the others.
   */
  async add(
    ndid: string,
    hotelName: string | null,
    properties: ClientProperty[],
    rows: NewMemberInput[],
    options: { sendWelcome: boolean; checkOnly: boolean },
    by: ActivityActor,
    ip?: string,
  ): Promise<AddMembersResult> {
    if (rows.length > MAX_ROWS_PER_ADD) throw new TeamMemberInvalidError(`At most ${MAX_ROWS_PER_ADD} people at a time`);
    if (rows.length === 0) throw new TeamMemberInvalidError("Add at least one person");
    const cleaned = rows.map((r, i) => MemberFields.row(r, i));
    rows = cleaned.map((c) => c.value);
    const problems = [...cleaned.flatMap((c) => c.problems), ...(await this.check(properties, rows))].sort(
      (a, b) => a.row - b.row,
    );
    if (problems.length || options.checkOnly) return { rejected: problems.length > 0, problems, created: [], failed: [] };

    const result: AddMembersResult = { rejected: false, problems: [], created: [], failed: [] };
    const lines: NewActivityEntry[] = [];
    for (const [row, input] of rows.entries()) {
      try {
        // taken since the check (another tab, the hotel dashboard)?
        if ((await this.users.emailsInUse([input.email])).length) {
          result.failed.push({ row, email: input.email, message: "This email is already used by an account" });
          continue;
        }
        const user = await this.users.createTeamMember({
          ndid,
          email: input.email,
          name: input.name,
          phone: input.phone,
          legacyPasswordHash: TeamMembersService.legacyHash(input.password),
          locations: TeamMembersService.toStored(input.locations),
        });
        const welcomeEmail: WelcomeRequestOutcome | "off" = options.sendWelcome
          ? await this.requestWelcome(user, hotelName, properties, by, false)
          : "off";
        result.created.push({ row, id: user.id, email: user.email, welcomeEmail });
        lines.push(
          this.line(ndid, by, ip, "team.member_added", `Added ${TeamMembersService.who(user)}`, {
            memberId: user.id,
            email: user.email,
            properties: input.locations.map((l) => ({ hid: l.hid, areas: l.areas })),
            welcomeEmail,
            bulk: rows.length > 1,
          }),
        );
      } catch (err) {
        result.failed.push({ row, email: input.email, message: err instanceof Error ? err.message : "Could not save" });
      }
    }
    await this.log(lines);
    return result;
  }

  async update(
    ndid: string,
    properties: ClientProperty[],
    userId: string,
    changes: MemberChangesInput,
    by: ActivityActor,
    ip?: string,
  ): Promise<{ before: TeamMemberView; after: TeamMemberView }> {
    const member = await this.findMember(ndid, userId);
    const names = new Map(properties.map((p) => [p.hid, p.name]));
    const before = this.view(member, false, names, null);
    changes = TeamMembersService.cleanChanges(changes);

    let locations: TeamLocationInput[] | undefined;
    if (changes.locations) {
      const problem = TeamMembersService.locationProblem(properties, changes.locations);
      if (problem) throw new TeamMemberInvalidError(problem);
      // properties the caller can't see stay exactly as they were
      const hidden = member.locations
        .filter((l) => !names.has(l.hid))
        .map((l) => ({ hid: l.hid, accessScope: TeamMembersService.scopeFromKeys(l.scopes) }));
      locations = [...hidden, ...TeamMembersService.toStored(changes.locations)];
    }
    const saved = await this.users.updateTeamMember(member.id, ndid, {
      ...(changes.name !== undefined ? { name: changes.name } : {}),
      ...(changes.phone !== undefined ? { phone: changes.phone } : {}),
      ...(locations ? { locations } : {}),
      ...(changes.password ? { legacyPasswordHash: TeamMembersService.legacyHash(changes.password) } : {}),
    });
    if (!saved) throw new TeamMemberNotFoundError();
    // whoever knew the old password is out at once, not when their session runs out
    if (changes.password) await this.endSessions(saved.id);
    const after = this.view(saved, false, names, null);

    const changed = TeamMembersService.diff(before, after);
    if (changes.password) changed.push("password");
    if (changed.length)
      await this.log([
        this.line(ndid, by, ip, "team.member_updated", `Changed ${changed.join(", ")} of ${TeamMembersService.who(saved)}`, {
          memberId: saved.id,
          email: saved.email,
          changed,
        }),
      ]);
    return { before, after };
  }

  async remove(ndid: string, properties: ClientProperty[], userId: string, by: ActivityActor, ip?: string): Promise<TeamMemberView> {
    const member = await this.findMember(ndid, userId);
    const visible = new Set(properties.map((p) => p.hid));
    if (member.locations.some((l) => !visible.has(l.hid))) throw new TeamMemberOutOfScopeError();
    if (!(await this.users.removeTeamMember(member.id, ndid))) throw new TeamMemberNotFoundError();
    // their refresh tokens already fail (no user), but end them so nothing is left behind
    await this.endSessions(member.id).catch(() => undefined);
    await this.welcomeStore.forget(member.id);
    const removed = this.view(member, false, new Map(properties.map((p) => [p.hid, p.name])), null);
    await this.log([
      this.line(ndid, by, ip, "team.member_removed", `Removed ${TeamMembersService.who(member)}`, {
        memberId: member.id,
        email: member.email,
      }),
    ]);
    return removed;
  }

  async sendWelcome(
    ndid: string,
    hotelName: string | null,
    properties: ClientProperty[],
    userId: string,
    by: ActivityActor,
    resend: boolean,
  ): Promise<WelcomeRequestOutcome> {
    const member = await this.findMember(ndid, userId);
    const outcome = await this.requestWelcome(member, hotelName, properties, by, resend);
    if (outcome === "queued")
      await this.log([
        this.line(ndid, by, undefined, "team.welcome_email_requested", `Sent the sign-in email to ${member.email}`, {
          memberId: member.id,
          email: member.email,
          resend,
        }),
      ]);
    return outcome;
  }

  /** The member by id, refusing admins (the account holder and co-owners). */
  async findMember(ndid: string, userId: string): Promise<UserRecord> {
    const member = (await this.users.listByNdid(ndid)).find((u) => u.id === userId);
    // a view-only login is changed only through the viewers module (a password set here would
    // give its row a nexon password)
    if (!member || member.role === VIEWER_ROLE) throw new TeamMemberNotFoundError();
    if (member.isAdmin) throw new TeamMemberIsAdminError();
    return member;
  }

  requestWelcome(
    member: UserRecord,
    hotelName: string | null,
    properties: ClientProperty[],
    by: ActivityActor,
    resend: boolean,
  ): Promise<WelcomeRequestOutcome> {
    const names = new Map(properties.map((p) => [p.hid, p.name]));
    const access = member.locations.map((l) => {
      const areas = TeamAccess.areasOf(l.scopes).map((a) => AREA_LABEL.get(a) ?? a);
      return `${names.get(l.hid) ?? `Property ${l.hid}`}: ${areas.length ? areas.join(", ") : "the dashboard home"}`;
    });
    return this.welcome.request(
      {
        userId: member.id,
        ndid: member.ndid ?? "",
        email: member.email,
        name: member.displayName ?? member.userName,
        hotelName,
        access: access.slice(0, 20),
      },
      by.email,
      resend,
    );
  }

  // ── checks ────────────────────────────────────────────────────────────────

  private static cleanChanges(changes: MemberChangesInput): MemberChangesInput {
    const out: MemberChangesInput = { ...changes };
    if (changes.name !== undefined) {
      const name = MemberFields.name(changes.name);
      if (!name) throw new TeamMemberInvalidError("Enter the person's name");
      out.name = name;
    }
    if (changes.phone !== undefined) {
      const phone = MemberFields.phone(changes.phone);
      if (!phone) throw new TeamMemberInvalidError("Enter a phone number, e.g. +91 98765 43210");
      out.phone = phone;
    }
    if (changes.password) {
      const problem = MemberFields.passwordProblem(changes.password);
      if (problem) throw new TeamMemberInvalidError(`Password: ${problem}`);
    }
    return out;
  }

  private async check(properties: ClientProperty[], rows: NewMemberInput[]): Promise<RowProblem[]> {
    const problems: RowProblem[] = [];
    const inUse = new Set(await this.users.emailsInUse(rows.map((r) => r.email)));
    const seen = new Map<string, number>();
    rows.forEach((input, row) => {
      const email = input.email.toLowerCase();
      if (inUse.has(email)) problems.push({ row, field: "email", message: "Already used by an Eazotel account" });
      const first = seen.get(email);
      if (first !== undefined) problems.push({ row, field: "email", message: `Same email as row ${first + 1}` });
      else seen.set(email, row);
      const locationProblem = TeamMembersService.locationProblem(properties, input.locations);
      if (locationProblem) problems.push({ row, field: "locations", message: locationProblem });
    });
    return problems;
  }

  private static locationProblem(properties: ClientProperty[], locations: MemberLocationInput[]): string | null {
    if (locations.length === 0) return "Pick at least one property";
    const known = new Set(properties.map((p) => p.hid));
    const hids = new Set<string>();
    for (const l of locations) {
      if (!known.has(l.hid)) return `Property ${l.hid} is not one of this client's (or not assigned to you)`;
      if (hids.has(l.hid)) return "The same property is listed twice";
      hids.add(l.hid);
      if (l.areas.length === 0) return "Pick at least one area for each property";
    }
    return null;
  }

  // ── shapes ────────────────────────────────────────────────────────────────

  private view(
    user: UserRecord,
    isOwner: boolean,
    names: Map<string, string | null>,
    welcomeEmail: TeamMemberView["welcomeEmail"],
  ): TeamMemberView {
    return {
      id: user.id,
      name: user.displayName ?? user.userName,
      email: user.email,
      phone: user.phone,
      role: user.role,
      isOwner,
      isAdmin: user.isAdmin,
      isActive: user.isActive,
      createdAt: user.createdAt,
      locations: user.locations.map((l) => ({ hid: l.hid, name: names.get(l.hid) ?? null, areas: TeamAccess.areasOf(l.scopes) })),
      kind: TeamAccess.kindOf(user.isAdmin, user.locations.map((l) => ({ areas: TeamAccess.areasOf(l.scopes) }))),
      welcomeEmail,
    };
  }

  private static toStored(locations: MemberLocationInput[]): TeamLocationInput[] {
    return locations.map((l) => ({ hid: l.hid, accessScope: TeamAccess.scopeFor(l.areas) }));
  }

  /** A stored property's flags back from its true keys (every nexon flag present, false unless on). */
  private static scopeFromKeys(trueKeys: string[]): Record<string, boolean> {
    const scope: Record<string, boolean> = Object.fromEntries(ACCESS_SCOPE_KEYS.map((k) => [k, false]));
    for (const key of trueKeys) scope[key] = true;
    return scope;
  }

  private static diff(before: TeamMemberView, after: TeamMemberView): string[] {
    const changed: string[] = [];
    if (before.name !== after.name) changed.push("name");
    if (before.phone !== after.phone) changed.push("phone");
    const access = (v: TeamMemberView) => JSON.stringify(v.locations.map((l) => [l.hid, [...l.areas].sort()]).sort());
    if (access(before) !== access(after)) changed.push("properties and access");
    return changed;
  }

  private static who(user: UserRecord): string {
    const name = user.displayName ?? user.userName;
    return name ? `${name} (${user.email})` : user.email;
  }

  private line(
    ndid: string,
    actor: ActivityActor,
    ip: string | undefined,
    action: string,
    summary: string,
    details: Record<string, unknown>,
  ): NewActivityEntry {
    return {
      ndid,
      hid: null,
      actor,
      source: actor.kind === "staff" ? "admin" : actor.kind === "member" ? "dashboard" : "server",
      action,
      summary,
      details,
      ip: ip ?? null,
      at: this.now(),
    };
  }

  /** The log never stops the change it describes. */
  private async log(lines: NewActivityEntry[]): Promise<void> {
    try {
      await this.activity.create(lines, this.now());
    } catch {
      // nothing to undo: the change itself worked; the admin audit log still has it
    }
  }
}
