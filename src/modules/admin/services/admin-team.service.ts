import type { RefreshTokenService } from "../../auth/index.js";
import {
  CannotChangeOwnAccessError,
  SuperAdminMinimumError,
  TeamMemberDisabledError,
  TeamMemberExistsError,
  TeamMemberNotFoundError,
  TechOnlyError,
} from "../errors/admin.errors.js";
import type {
  AdminRecord,
  AdminUserStore,
  AssignedProperty,
  AuditChanges,
  NewTeamMember,
  TeamMemberChanges,
} from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import type { AdminInviteMailer } from "./admin-invite.mailer.js";
import { AdminPermissions } from "./admin-permissions.service.js";

const MINIMUM_SUPER_ADMINS = 2;

/** Who did it and from where, for the audit log. */
export interface TeamAction {
  actor: AdminRecord;
  ip?: string;
}

/**
 * Adds and changes staff. The team cannot lock itself out: nobody can change their own role or
 * status, and removing a tech or super admin must leave MINIMUM_SUPER_ADMINS of them. The count
 * is not atomic, so two removals at the same moment could leave one fewer, but never zero,
 * because each person doing a removal cannot remove themselves.
 *
 * Owner's rules (2026-12-22):
 * - the tech team is hidden from everyone who isn't tech: not listed, not in the activity log,
 *   and a tech member's id answers "not found". Only a tech can make someone tech or change one.
 * - no Google Workspace check: a person whose Google account is gone can't sign in anyway, and
 *   the team turns them off here by hand.
 */
export class AdminTeamService {
  constructor(
    private readonly admins: AdminUserStore,
    private readonly audit: AdminAuditService,
    private readonly refreshTokens: Pick<RefreshTokenService, "revokeAllForUser">,
    private readonly invites: Pick<AdminInviteMailer, "send">,
  ) {}

  /** The team as this person may see it: tech members only show to the tech team. */
  async list(viewer: AdminRecord): Promise<AdminRecord[]> {
    const team = await this.admins.list();
    return AdminPermissions.isTech(viewer) ? team : team.filter((a) => !AdminPermissions.isTech(a));
  }

  /** Emails this person must not see in the team or the activity log (the tech team, unless they are tech). */
  async hiddenEmails(viewer: AdminRecord): Promise<string[]> {
    if (AdminPermissions.isTech(viewer)) return [];
    return (await this.admins.list()).filter((a) => AdminPermissions.isTech(a)).map((a) => a.email);
  }

  /** A member this person can see; a hidden tech member is "not found", so nobody learns of them. */
  private async visible(id: string, viewer: AdminRecord): Promise<AdminRecord> {
    const member = await this.admins.findById(id);
    if (!member || (AdminPermissions.isTech(member) && !AdminPermissions.isTech(viewer))) throw new TeamMemberNotFoundError();
    return member;
  }

  /** Adds them and emails the invite. A failed email keeps the member: `inviteSent` says so. */
  async add(input: NewTeamMember, { actor, ip }: TeamAction): Promise<{ member: AdminRecord; inviteSent: boolean }> {
    if (input.role === "tech" && !AdminPermissions.isTech(actor)) throw new TechOnlyError();
    const member = await this.admins.create(AdminTeamService.normalize(input));
    if (!member) throw new TeamMemberExistsError();

    await this.audit.record({
      action: "team.member_added",
      ...AdminTeamService.parties(actor, member),
      details: { role: member.role },
      ip,
    });
    return { member, inviteSent: await this.invite(member, actor, ip) };
  }

  /** Sends the invite email again, e.g. when the first one was lost or went to spam. */
  async resendInvite(id: string, { actor, ip }: TeamAction): Promise<{ member: AdminRecord; inviteSent: boolean }> {
    const member = await this.visible(id, actor);
    if (member.status !== "active") throw new TeamMemberDisabledError();
    return { member, inviteSent: await this.invite(member, actor, ip) };
  }

  private async invite(member: AdminRecord, actor: AdminRecord, ip?: string): Promise<boolean> {
    const sent = await this.invites.send(member, actor);
    if (sent) await this.audit.record({ action: "team.invite_sent", ...AdminTeamService.parties(actor, member), ip });
    return sent;
  }

  async update(id: string, requested: TeamMemberChanges, { actor, ip }: TeamAction): Promise<AdminRecord> {
    const target = await this.visible(id, actor);

    const changes = AdminTeamService.onlyDifferences(target, AdminTeamService.normalize(requested));
    if (Object.keys(changes).length === 0) return target;
    await this.assertAllowed(actor, target, changes);

    const updated = await this.admins.update(id, changes);
    if (!updated) throw new TeamMemberNotFoundError();

    // Otherwise turning them back on later would quietly bring back their old browser sessions.
    if (changes.status === "disabled") await this.refreshTokens.revokeAllForUser(id, "inactive");

    await this.audit.record({
      action: "team.member_updated",
      ...AdminTeamService.parties(actor, updated),
      changes: AdminTeamService.describe(target, changes),
      ip,
    });
    return updated;
  }

  private async assertAllowed(actor: AdminRecord, target: AdminRecord, changes: TeamMemberChanges): Promise<void> {
    const changesAccess = changes.role !== undefined || changes.status !== undefined;
    if (actor.id === target.id && changesAccess) throw new CannotChangeOwnAccessError();

    if (changes.role === "tech" && !AdminPermissions.isTech(actor)) throw new TechOnlyError();

    const removesProtectedAccess =
      AdminPermissions.isProtected(target.role) &&
      target.status === "active" &&
      (changes.status === "disabled" || (changes.role !== undefined && !AdminPermissions.isProtected(changes.role)));
    if (removesProtectedAccess) {
      const remaining = (await this.admins.countActiveSuperAdmins()) - 1;
      if (remaining < MINIMUM_SUPER_ADMINS) throw new SuperAdminMinimumError(MINIMUM_SUPER_ADMINS);
    }
  }

  private static normalize<T extends TeamMemberChanges>(input: T): T {
    return {
      ...input,
      ...(input.name !== undefined ? { name: input.name || null } : {}),
      ...(input.advancedPermissions ? { advancedPermissions: [...new Set(input.advancedPermissions)] } : {}),
      ...(input.assignedProperties
        ? { assignedProperties: AdminTeamService.uniqueProperties(input.assignedProperties) }
        : {}),
    };
  }

  private static uniqueProperties(properties: AssignedProperty[]): AssignedProperty[] {
    const byKey = new Map(properties.map(({ ndid, hid }) => [`${ndid}\n${hid}`, { ndid, hid }]));
    return [...byKey.values()];
  }

  private static onlyDifferences(target: AdminRecord, requested: TeamMemberChanges): TeamMemberChanges {
    const entries = Object.entries(requested).filter(
      ([key, value]) =>
        value !== undefined && JSON.stringify(value) !== JSON.stringify(target[key as keyof AdminRecord]),
    );
    return Object.fromEntries(entries);
  }

  private static describe(target: AdminRecord, changes: TeamMemberChanges): AuditChanges {
    return Object.fromEntries(
      Object.entries(changes).map(([key, to]) => [key, { from: target[key as keyof AdminRecord], to }]),
    );
  }

  private static parties(actor: AdminRecord, target: AdminRecord) {
    return { actorId: actor.id, actorEmail: actor.email, targetId: target.id, targetEmail: target.email };
  }
}
