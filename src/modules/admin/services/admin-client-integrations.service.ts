import type { DisconnectableApp, DisconnectResult, ExotelKeys, IntegrationsPort, PropertyIntegrations } from "../../integrations/index.js";
import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import { ClientNotFoundError, PropertyNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

export interface ClientIntegrationsPage {
  ndid: string;
  hotelName: string | null;
  properties: (PropertyIntegrations & { name: string | null })[];
  capabilities: IntegrationsPort["capabilities"];
}

/**
 * A client's Integrations tab in the admin console: the same status the hotel dashboard shows,
 * per property, and the same disconnects (plus WhatsApp, Exotel keys and a Meta sign-in link to
 * send to the hotel). Scoped like every client screen: a client or property outside someone's
 * properties is "not found". Every change is logged.
 */
export class AdminClientIntegrationsService {
  constructor(
    private readonly integrations: IntegrationsPort,
    private readonly profiles: Pick<ProfilesPort, "findByNdid">,
    private readonly audit: AdminAuditService,
  ) {}

  async page(admin: AdminRecord, ndid: string): Promise<ClientIntegrationsPage> {
    const { profile, properties } = await this.findVisible(admin, ndid);
    const states = await this.integrations.forClient(profile.ndid, properties.map((p) => p.hid));
    return {
      ndid: profile.ndid,
      hotelName: profile.hotelName,
      properties: states.map((s) => ({ ...s, name: properties.find((p) => p.hid === s.hid)?.name ?? null })),
      capabilities: this.integrations.capabilities,
    };
  }

  async disconnect(admin: AdminRecord, ndid: string, hid: string, app: DisconnectableApp, ip?: string): Promise<DisconnectResult> {
    const { profile } = await this.findProperty(admin, ndid, hid);
    const result = await this.integrations.disconnect({ ndid: profile.ndid, hid }, app, { source: "admin", email: admin.email });
    await this.audit.record({
      action: "client.integration_disconnected",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: profile.ndid,
      details: {
        hotelName: profile.hotelName,
        hid,
        app,
        changed: result.changed,
        ...(result.pages ? { pages: result.pages.map((p) => p.name ?? p.pageId) } : {}),
      },
      ip: ip ?? null,
    });
    return result;
  }

  async saveExotelKeys(admin: AdminRecord, ndid: string, hid: string, keys: ExotelKeys, ip?: string): Promise<{ saved: true }> {
    const { profile } = await this.findProperty(admin, ndid, hid);
    await this.integrations.saveExotelKeys({ ndid: profile.ndid, hid }, keys);
    await this.audit.record({
      action: "client.exotel_keys_saved",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: profile.ndid,
      // never the keys, only which number
      details: { hotelName: profile.hotelName, hid, virtualNumber: keys.virtualNumber },
      ip: ip ?? null,
    });
    return { saved: true };
  }

  async metaSignInLink(admin: AdminRecord, ndid: string, hid: string, ip?: string): Promise<{ url: string; expiresInDays: number }> {
    const { profile } = await this.findProperty(admin, ndid, hid);
    const url = await this.integrations.metaSignInLink({ ndid: profile.ndid, hid }, admin.email);
    await this.audit.record({
      action: "client.meta_sign_in_link",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: profile.ndid,
      details: { hotelName: profile.hotelName, hid },
      ip: ip ?? null,
    });
    return { url, expiresInDays: 3 };
  }

  private async findProperty(admin: AdminRecord, ndid: string, hid: string) {
    const visible = await this.findVisible(admin, ndid);
    if (!visible.properties.some((p) => p.hid === hid)) throw new PropertyNotFoundError();
    return visible;
  }

  private async findVisible(admin: AdminRecord, ndid: string): Promise<{ profile: ProfileRecord; properties: { hid: string; name: string | null }[] }> {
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
