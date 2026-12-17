import { GRM_SERVICE_GROUPS, GRM_SERVICES } from "../domain/service-catalog.js";
import type { GrmSetupDoc, GuestRequestsStore } from "../types/guest-requests.types.js";

/** One service as the dashboard's Configuration page lists it. */
export interface GrmServiceView {
  key: string;
  label: string;
  group: string;
  on: boolean;
  fixed: boolean;
}

export interface GrmSetupView {
  groups: { key: string; label: string }[];
  services: GrmServiceView[];
  wifi: { name: string; password: string };
  updatedAt: string | null;
}

export interface GrmSetupChanges {
  /** service key -> offered; keys not sent stay as they are */
  services?: Record<string, boolean>;
  wifi?: { name: string; password: string };
}

/**
 * What a property's guest site offers: which services (GRM_SERVICES) and its Wi-Fi details.
 * Nothing saved = every service on and no Wi-Fi details, which is what the site showed before.
 */
export class GrmSetupService {
  constructor(
    private readonly store: GuestRequestsStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private static on(doc: GrmSetupDoc | null, key: string, fixed?: boolean): boolean {
    return fixed ? true : doc?.services?.[key] !== false;
  }

  /** the dashboard's view: every service with its switch */
  async view(ndid: string, hid: string): Promise<GrmSetupView> {
    const doc = await this.store.setup(ndid, hid);
    return {
      groups: GRM_SERVICE_GROUPS.map((g) => ({ ...g })),
      services: GRM_SERVICES.map((s) => ({ key: s.key, label: s.label, group: s.group, on: GrmSetupService.on(doc, s.key, s.fixed), fixed: Boolean(s.fixed) })),
      wifi: { name: doc?.wifi?.name ?? "", password: doc?.wifi?.password ?? "" },
      updatedAt: doc?.updatedAt ? new Date(doc.updatedAt).toISOString() : null,
    };
  }

  async save(ndid: string, hid: string, changes: GrmSetupChanges, by: string | null): Promise<GrmSetupView> {
    const doc = await this.store.setup(ndid, hid);
    const services: Record<string, boolean> = {};
    for (const s of GRM_SERVICES) {
      if (s.fixed) continue;
      services[s.key] = changes.services?.[s.key] ?? GrmSetupService.on(doc, s.key);
    }
    const wifi = changes.wifi
      ? { name: changes.wifi.name.trim(), password: changes.wifi.password.trim() }
      : { name: doc?.wifi?.name ?? "", password: doc?.wifi?.password ?? "" };
    await this.store.saveSetup({ ndid, hid, services, wifi, updatedAt: this.now(), updatedBy: by });
    return this.view(ndid, hid);
  }

  /**
   * The guest site's view (a logged-in guest of this property): the keys it shows, in order,
   * and the Wi-Fi details when Wi-Fi is offered and the hotel filled them in.
   */
  async forGuest(ndid: string, hid: string): Promise<{ services: string[]; wifi: { name: string; password: string } | null }> {
    const doc = await this.store.setup(ndid, hid);
    const services = GRM_SERVICES.filter((s) => GrmSetupService.on(doc, s.key, s.fixed)).map((s) => s.key);
    const wifi = services.includes("wifi") && doc?.wifi?.name ? { name: doc.wifi.name, password: doc.wifi.password ?? "" } : null;
    return { services, wifi };
  }
}
