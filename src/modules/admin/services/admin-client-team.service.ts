import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import {
  FRONT_DESK_AREAS,
  MAX_ROWS_PER_ADD,
  TEAM_ACCESS_AREAS,
  type ActivityActor,
  type ActivityEntry,
  type AddMembersResult,
  type ClientProperty,
  type MemberChangesInput,
  type NewMemberInput,
  type TeamMemberView,
  type TeamSeats,
  type TeamPort,
  type WelcomeRequestOutcome,
} from "../../team/index.js";
import { ClientNotFoundError } from "../errors/admin.errors.js";
import type { AdminAuditEntry, AdminAuditStore, AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

export interface ClientTeamPage {
  ndid: string;
  hotelName: string | null;
  /** the properties this staff member may give access to */
  properties: ClientProperty[];
  areas: { id: string; label: string }[];
  /** a member with only these areas is a front-desk user */
  frontDeskAreas: string[];
  maxRows: number;
  members: TeamMemberView[];
  /** users the plan pays for next to users on the team; staff are never held to it, the dashboard is */
  seats: TeamSeats;
}

/** One line of a client's activity: a staff action (audit log) or something done in the hotel's account. */
export type ClientActivityItem =
  | ({ kind: "staff" } & Pick<AdminAuditEntry, "id" | "action" | "actorEmail" | "targetEmail" | "changes" | "details" | "at">)
  | ({ kind: "hotel" } & Pick<ActivityEntry, "id" | "hid" | "action" | "actor" | "source" | "summary" | "details" | "at">);

export interface ClientActivityPage {
  items: ClientActivityItem[];
  /** pass as `before` (an ISO time) for older lines; null when there are none */
  nextCursor: string | null;
}

/**
 * A client's hotel-dashboard team, managed by Eazotel staff (the team module does the work),
 * and the client's activity: staff actions from the audit log merged with what the hotel's own
 * users did (hotel_activity_logs). Scoped like every client screen: a client outside someone's
 * properties is "not found", and they can only give access to their own properties.
 */
export class AdminClientTeamService {
  constructor(
    private readonly profiles: Pick<ProfilesPort, "findByNdid">,
    private readonly team: TeamPort,
    private readonly auditLog: Pick<AdminAuditStore, "listForTarget">,
    private readonly audit: AdminAuditService,
  ) {}

  async page(admin: AdminRecord, ndid: string): Promise<ClientTeamPage> {
    const { profile, properties } = await this.findVisible(admin, ndid);
    return {
      ndid: profile.ndid,
      hotelName: profile.hotelName,
      properties,
      areas: TEAM_ACCESS_AREAS.map(({ id, label }) => ({ id, label })),
      frontDeskAreas: [...FRONT_DESK_AREAS],
      maxRows: MAX_ROWS_PER_ADD,
      members: await this.team.members(profile.ndid, properties),
      seats: await this.team.seats(profile.ndid),
    };
  }

  async add(
    admin: AdminRecord,
    ndid: string,
    rows: NewMemberInput[],
    options: { sendWelcome: boolean; checkOnly: boolean },
    ip?: string,
  ): Promise<AddMembersResult> {
    const { profile, properties } = await this.findVisible(admin, ndid);
    const result = await this.team.add(profile.ndid, profile.hotelName, properties, rows, options, AdminClientTeamService.actor(admin), ip);
    for (const created of result.created) {
      const row = rows[created.row]!;
      await this.audit.record({
        action: "client.team_member_added",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        targetEmail: created.email,
        details: {
          hotelName: profile.hotelName,
          member: created.email,
          name: row.name.trim(),
          properties: row.locations.map((l) => ({ hid: l.hid, areas: l.areas })),
          welcomeEmail: created.welcomeEmail,
          ...(rows.length > 1 ? { bulk: rows.length } : {}),
        },
        ip,
      });
    }
    return result;
  }

  async update(admin: AdminRecord, ndid: string, userId: string, changes: MemberChangesInput, ip?: string): Promise<TeamMemberView> {
    const { profile, properties } = await this.findVisible(admin, ndid);
    const { before, after } = await this.team.update(profile.ndid, properties, userId, changes, AdminClientTeamService.actor(admin), ip);
    const diff: Record<string, { from: unknown; to: unknown }> = {};
    if (before.name !== after.name) diff.name = { from: before.name, to: after.name };
    if (before.phone !== after.phone) diff.phone = { from: before.phone, to: after.phone };
    const access = (v: TeamMemberView) => v.locations.map((l) => ({ hid: l.hid, areas: l.areas }));
    if (JSON.stringify(access(before)) !== JSON.stringify(access(after))) diff.access = { from: access(before), to: access(after) };
    if (changes.password) diff.password = { from: "(hidden)", to: "(changed)" };
    if (Object.keys(diff).length)
      await this.audit.record({
        action: "client.team_member_updated",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        targetEmail: after.email,
        changes: diff,
        details: { hotelName: profile.hotelName, member: after.email },
        ip,
      });
    return after;
  }

  async remove(admin: AdminRecord, ndid: string, userId: string, ip?: string): Promise<void> {
    const { profile, properties } = await this.findVisible(admin, ndid);
    const removed = await this.team.remove(profile.ndid, properties, userId, AdminClientTeamService.actor(admin), ip);
    await this.audit.record({
      action: "client.team_member_removed",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: profile.ndid,
      targetEmail: removed.email,
      details: {
        hotelName: profile.hotelName,
        member: removed.email,
        name: removed.name,
        properties: removed.locations.map((l) => ({ hid: l.hid, areas: l.areas })),
      },
      ip,
    });
  }

  async sendWelcome(admin: AdminRecord, ndid: string, userId: string, resend: boolean, ip?: string): Promise<WelcomeRequestOutcome> {
    const { profile, properties } = await this.findVisible(admin, ndid);
    const actor = AdminClientTeamService.actor(admin);
    const outcome = await this.team.sendWelcome(profile.ndid, profile.hotelName, properties, userId, actor, resend);
    if (outcome === "queued") {
      const member = (await this.team.members(profile.ndid, properties)).find((m) => m.id === userId);
      await this.audit.record({
        action: "client.team_welcome_sent",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        targetEmail: member?.email ?? null,
        details: { hotelName: profile.hotelName, member: member?.email ?? null, resend },
        ip,
      });
    }
    return outcome;
  }

  /**
   * Newest first, both logs merged by time. `who`: all, staff (the console's audit log) or
   * hotel (the hotel's own users, and staff who opened the account). Team changes made from
   * the console are in both logs; only the audit copy is shown.
   */
  async activity(
    admin: AdminRecord,
    ndid: string,
    options: { limit: number; before?: Date; who: "all" | "staff" | "hotel" },
  ): Promise<ClientActivityPage> {
    const { profile } = await this.findVisible(admin, ndid);
    const { limit, before, who } = options;
    const [staff, hotel] = await Promise.all([
      who === "hotel" ? [] : this.auditLog.listForTarget(profile.ndid, null, limit, before),
      who === "staff" ? [] : this.hotelLines(profile.ndid, limit, before),
    ]);
    const merged: ClientActivityItem[] = [
      ...staff.map(
        (e): ClientActivityItem => ({
          kind: "staff",
          id: e.id,
          action: e.action,
          actorEmail: e.actorEmail,
          targetEmail: e.targetEmail,
          changes: e.changes,
          details: e.details,
          at: e.at,
        }),
      ),
      ...hotel.map(
        (e): ClientActivityItem => ({
          kind: "hotel",
          id: e.id,
          hid: e.hid,
          action: e.action,
          actor: e.actor,
          source: e.source,
          summary: e.summary,
          details: e.details,
          at: e.at,
        }),
      ),
    ].sort((a, b) => b.at.getTime() - a.at.getTime());
    const items = merged.slice(0, limit);
    const more = staff.length === limit || hotel.length === limit || merged.length > limit;
    return { items, nextCursor: more && items.length ? items.at(-1)!.at.toISOString() : null };
  }

  /** The hotel's log without the copies of console actions (those come from the audit log). */
  private async hotelLines(ndid: string, limit: number, before?: Date): Promise<ActivityEntry[]> {
    const page = await this.team.activity.list({ ndid, limit: limit * 2, ...(before ? { beforeAt: before } : {}) });
    return page.items.filter((line) => line.source !== "admin").slice(0, limit);
  }

  private static actor(admin: AdminRecord): ActivityActor {
    return { kind: "staff", id: admin.id, email: admin.email, name: admin.name };
  }

  private async findVisible(admin: AdminRecord, ndid: string): Promise<{ profile: ProfileRecord; properties: ClientProperty[] }> {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(ndid)) throw new ClientNotFoundError();
    const profile = await this.profiles.findByNdid(ndid);
    if (!profile) throw new ClientNotFoundError();
    const allowed = scope?.get(ndid);
    const properties = profile.properties
      .filter((p) => !allowed || allowed.has(p.hid))
      .map((p) => ({ hid: p.hid, name: p.name }));
    return { profile, properties };
  }
}
