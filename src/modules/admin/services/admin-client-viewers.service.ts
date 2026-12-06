import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import type {
  AddViewersResult,
  NewViewerInput,
  ViewerAccess,
  ViewerActor,
  ViewersPage,
  ViewersPort,
  ViewerView,
  ViewerWithPassword,
} from "../../viewers/index.js";
import { ClientNotFoundError } from "../errors/admin.errors.js";
import type { AdminAuditAction, AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

/**
 * A client's view-only logins, managed by Eazotel staff (the viewers module does the work):
 * make one (password made or typed), change its password, choose which properties and areas it
 * sees, switch it on/off, remove it. Scoped like every client screen: a client outside someone's
 * properties is "not found". Making or changing a login needs staff assigned to all of the
 * client's properties, since a login can see all of them. Each change goes to the admin audit log
 * (the viewers module also writes the hotel activity log).
 */
export class AdminClientViewersService {
  constructor(
    private readonly profiles: Pick<ProfilesPort, "findByNdid">,
    private readonly viewers: ViewersPort,
    private readonly audit: AdminAuditService,
  ) {}

  async page(admin: AdminRecord, ndid: string): Promise<ViewersPage> {
    const profile = await this.findVisible(admin, ndid);
    return this.viewers.page(profile.ndid);
  }

  async suggest(admin: AdminRecord, ndid: string, name: string): Promise<string> {
    const profile = await this.findVisible(admin, ndid);
    return this.viewers.suggestLoginId(profile.ndid, name);
  }

  async create(admin: AdminRecord, ndid: string, input: NewViewerInput, ip?: string): Promise<ViewerWithPassword> {
    const profile = await this.findChangeable(admin, ndid);
    const result = await this.viewers.create(profile.ndid, input, AdminClientViewersService.actor(admin), ip);
    await this.record(admin, profile, "client.viewer_added", result.viewer, ip, { typedPassword: Boolean(input.password) });
    return result;
  }

  /** "Add several": the viewers module checks every row first; each login made is logged. */
  async createMany(
    admin: AdminRecord,
    ndid: string,
    rows: NewViewerInput[],
    options: { access?: ViewerAccess; checkOnly?: boolean },
    ip?: string,
  ): Promise<AddViewersResult> {
    const profile = await this.findChangeable(admin, ndid);
    const result = await this.viewers.createMany(profile.ndid, rows, options, AdminClientViewersService.actor(admin), ip);
    for (const made of result.created) {
      await this.record(admin, profile, "client.viewer_added", made.viewer, ip, {
        typedPassword: Boolean(rows[made.row]?.password),
        bulk: true,
      });
    }
    return result;
  }

  async resetPassword(admin: AdminRecord, ndid: string, id: string, password: string | undefined, ip?: string): Promise<ViewerWithPassword> {
    const profile = await this.findChangeable(admin, ndid);
    const result = await this.viewers.resetPassword(profile.ndid, id, AdminClientViewersService.actor(admin), ip, password);
    await this.record(admin, profile, "client.viewer_password_reset", result.viewer, ip, { typedPassword: Boolean(password) });
    return result;
  }

  async update(admin: AdminRecord, ndid: string, id: string, changes: { enabled?: boolean; access?: ViewerAccess }, ip?: string): Promise<ViewerView> {
    const profile = await this.findChangeable(admin, ndid);
    const actor = AdminClientViewersService.actor(admin);
    let viewer: ViewerView | null = null;
    if (changes.access) {
      viewer = await this.viewers.setAccess(profile.ndid, id, changes.access, actor, ip);
      await this.record(admin, profile, "client.viewer_access_changed", viewer, ip, {
        properties: viewer.access.hids ? viewer.access.hids.join(", ") : "all",
        areas: viewer.access.areas ? viewer.access.areas.join(", ") : "all",
      });
    }
    if (changes.enabled !== undefined) {
      viewer = await this.viewers.setEnabled(profile.ndid, id, changes.enabled, actor, ip);
      await this.record(admin, profile, changes.enabled ? "client.viewer_enabled" : "client.viewer_disabled", viewer, ip);
    }
    if (!viewer) throw new ForbiddenError("Nothing to change");
    return viewer;
  }

  async remove(admin: AdminRecord, ndid: string, id: string, ip?: string): Promise<ViewerView> {
    const profile = await this.findChangeable(admin, ndid);
    const viewer = await this.viewers.remove(profile.ndid, id, AdminClientViewersService.actor(admin), ip);
    await this.record(admin, profile, "client.viewer_removed", viewer, ip);
    return viewer;
  }

  private async record(
    admin: AdminRecord,
    profile: ProfileRecord,
    action: AdminAuditAction,
    viewer: ViewerView,
    ip?: string,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.audit.record({
      action,
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: profile.ndid,
      // the Login ID (never a password)
      targetEmail: viewer.loginId,
      details: { hotelName: profile.hotelName, viewer: viewer.loginId, name: viewer.name, ...extra },
      ip,
    });
  }

  private static actor(admin: AdminRecord): ViewerActor {
    return { kind: "staff", id: admin.id, email: admin.email, name: admin.name };
  }

  private async findVisible(admin: AdminRecord, ndid: string): Promise<ProfileRecord> {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(ndid)) throw new ClientNotFoundError();
    const profile = await this.profiles.findByNdid(ndid);
    if (!profile) throw new ClientNotFoundError();
    return profile;
  }

  /** A login can see every property of the client: only staff assigned to all of them change one. */
  private async findChangeable(admin: AdminRecord, ndid: string): Promise<ProfileRecord> {
    const profile = await this.findVisible(admin, ndid);
    const allowed = AdminPermissions.propertyScope(admin)?.get(ndid);
    if (allowed && profile.properties.some((p) => !allowed.has(p.hid))) {
      throw new ForbiddenError("View-only logins of this client can only be changed by staff assigned to all its properties", {
        code: "VIEWER_OUT_OF_SCOPE",
      });
    }
    return profile;
  }
}
