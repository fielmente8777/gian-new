import type { EmergencyDoc, GuestRequestDoc, GuestRequestsPort, RequestStatus } from "../../guest-requests/index.js";
import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import { ClientNotFoundError, PropertyNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

/** One property in the GRM overview, with its hotel's name. */
export interface AdminGrmRow {
  ndid: string;
  hid: string;
  hotelName: string | null;
  property: string | null;
  requests: number;
  pending: number;
  inProgress: number;
  completed: number;
  cancelled: number;
  lastRequestAt: Date | null;
  emergencies: number;
  lastEmergencyAt: Date | null;
}

/**
 * GRM (guest requests) from the admin console: an overview of every property using it, and a
 * property's requests and emergency alerts, the same lists the hotel sees. Staff can change a
 * request's status for a hotel that asks; each change is logged. Scoped like every client
 * screen: a client or property outside someone's properties is "not found".
 */
export class AdminGuestRequestsService {
  constructor(
    private readonly profiles: Pick<ProfilesPort, "findByNdid">,
    private readonly grm: GuestRequestsPort,
    private readonly audit: AdminAuditService,
  ) {}

  /** every property with GRM activity the admin may see, busiest (most open requests) first */
  async summary(admin: AdminRecord): Promise<AdminGrmRow[]> {
    const scope = AdminPermissions.propertyScope(admin);
    const rows = (await this.grm.summary()).filter((r) => !scope || scope.get(r.ndid)?.has(r.hid));
    const ndids = [...new Set(rows.map((r) => r.ndid))];
    const profiles = new Map<string, ProfileRecord | null>(
      await Promise.all(ndids.map(async (ndid) => [ndid, await this.profiles.findByNdid(ndid)] as const)),
    );
    return rows.map((r) => {
      const profile = profiles.get(r.ndid) ?? null;
      return {
        ...r,
        hotelName: profile?.hotelName ?? null,
        property: profile?.properties.find((p) => p.hid === r.hid)?.name ?? null,
      };
    });
  }

  async requests(admin: AdminRecord, ndid: string, hid: string, q: { status?: RequestStatus; page: number; limit: number }) {
    await this.findProperty(admin, ndid, hid);
    return this.grm.list(ndid, hid, q);
  }

  async emergencies(admin: AdminRecord, ndid: string, hid: string, limit: number): Promise<EmergencyDoc[]> {
    await this.findProperty(admin, ndid, hid);
    return this.grm.emergencies(ndid, hid, limit);
  }

  /** guests' feedback at the end of their stays, with the average rating */
  async feedback(admin: AdminRecord, ndid: string, hid: string, q: { page: number; limit: number }) {
    await this.findProperty(admin, ndid, hid);
    return this.grm.feedbackList(ndid, hid, q);
  }

  async setStatus(admin: AdminRecord, ndid: string, hid: string, requestId: string, status: RequestStatus, ip?: string): Promise<GuestRequestDoc> {
    const { profile, property } = await this.findProperty(admin, ndid, hid);
    const updated = await this.grm.setStatus(ndid, hid, requestId, status);
    await this.audit.record({
      action: "client.grm_request_changed",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: profile.ndid,
      targetEmail: profile.hotelEmail,
      details: { hotelName: profile.hotelName, hid, property: property.name, requestId, room: updated.roomNumber, status },
      ip,
    });
    return updated;
  }

  private async findProperty(admin: AdminRecord, ndid: string, hid: string): Promise<{ profile: ProfileRecord; property: ProfileRecord["properties"][number] }> {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(ndid)) throw new ClientNotFoundError();
    const profile = await this.profiles.findByNdid(ndid);
    if (!profile) throw new ClientNotFoundError();
    const allowed = scope?.get(ndid);
    const property = profile.properties.find((p) => p.hid === hid && (!allowed || allowed.has(p.hid)));
    if (!property) throw new PropertyNotFoundError();
    return { profile, property };
  }
}
