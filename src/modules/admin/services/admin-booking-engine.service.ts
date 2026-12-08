import type { EngineSettingsPatch, EngineSettingsService, EngineSettingsView } from "../../booking-engine/index.js";
import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import { ClientNotFoundError, PropertyNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

/**
 * A property's booking engine settings, from the admin console: the same settings (and the same
 * checks) the hotel changes in its dashboard. Scoped like every client screen: a client or
 * property outside someone's properties is "not found". Every change is logged by field name;
 * the Razorpay secret is never shown or logged.
 */
export class AdminBookingEngineService {
  constructor(
    private readonly profiles: Pick<ProfilesPort, "findByNdid">,
    private readonly engine: Pick<EngineSettingsService, "view" | "update">,
    private readonly audit: AdminAuditService,
  ) {}

  async view(admin: AdminRecord, ndid: string, hid: string): Promise<EngineSettingsView> {
    await this.findProperty(admin, ndid, hid);
    return this.engine.view(ndid, hid, "staff");
  }

  async update(admin: AdminRecord, ndid: string, hid: string, patch: EngineSettingsPatch, ip?: string): Promise<EngineSettingsView> {
    const { profile, property } = await this.findProperty(admin, ndid, hid);
    const before = await this.engine.view(ndid, hid, "staff");
    const { settings, changed } = await this.engine.update(ndid, hid, patch, { kind: "staff", id: admin.id, email: admin.email }, "staff");
    if (changed.length > 0) {
      const shown = (value: unknown) => {
        const text = JSON.stringify(value ?? null);
        return text.length > 300 ? "(changed)" : value ?? null;
      };
      const changes = Object.fromEntries(
        changed.map((field) =>
          field === "razorpayKeySecret"
            ? [field, { from: "(hidden)", to: "(new secret)" }]
            : [field, { from: shown((before as unknown as Record<string, unknown>)[field]), to: shown((settings as unknown as Record<string, unknown>)[field]) }],
        ),
      );
      await this.audit.record({
        action: "client.booking_engine_changed",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        targetEmail: profile.hotelEmail,
        changes,
        details: { hotelName: profile.hotelName, hid, property: property.name, fields: changed },
        ip,
      });
    }
    return settings;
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
