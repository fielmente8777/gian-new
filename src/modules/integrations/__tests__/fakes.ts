import type { WhatsAppBusiness } from "../../../integrations/meta/whatsapp-business.client.js";
import { WhatsAppBusinessError } from "../../../integrations/meta/whatsapp-business.client.js";
import type {
  ClientIntegrationRecords,
  IntegrationFlags,
  IntegrationRecordsStore,
  PropertyRef,
  WhatsAppAccountRow,
} from "../types/integrations.types.js";

const key = (p: PropertyRef) => `${p.ndid}/${p.hid}`;

/** gian's and nexon's collections in memory, with the same writes as the repository. */
export class InMemoryIntegrationRecords implements IntegrationRecordsStore {
  flags = new Map<string, IntegrationFlags>();
  exotelKeys = new Map<string, Record<string, string>>();
  whatsapp: (WhatsAppAccountRow & { disconnection?: { source: string; by: string | null } })[] = [];
  gmail: { ndid: string; hid: string; email: string; status: string }[] = [];
  analytics: { hid: string; email: string; propertyId: string }[] = [];
  chatgptAds: ClientIntegrationRecords["chatgptAds"] = [];

  /** a row in gian's integrations, as gian's connect creates it */
  flag(property: PropertyRef, flags: IntegrationFlags) {
    this.flags.set(key(property), { ...this.flags.get(key(property)), ...flags });
  }

  addWhatsApp(row: Partial<WhatsAppAccountRow> & PropertyRef): WhatsAppAccountRow {
    const full: WhatsAppAccountRow = {
      id: (this.whatsapp.length + 1).toString(16).padStart(24, "0"),
      isConnected: true,
      connectionStatus: "connected",
      onboardingType: null,
      isOnBizApp: false,
      phoneNumberId: null,
      displayPhoneNumber: null,
      verifiedName: null,
      wabaId: null,
      updatedAt: null,
      ...row,
    };
    this.whatsapp.push(full);
    return full;
  }

  async forClient(ndid: string, hids: string[]): Promise<ClientIntegrationRecords> {
    const keys = this.exotelKeys.get(ndid);
    return {
      whatsapp: this.whatsapp.filter((a) => a.ndid === ndid && hids.includes(a.hid)).map((a) => ({ ...a })),
      exotel: keys ? { ndid, hasKeys: true, updatedAt: null } : null,
      exotelOn: await this.exotelProperties(ndid),
      gmail: this.gmail
        .filter((g) => g.ndid === ndid && hids.includes(g.hid))
        .map((g) => ({ ...g, updatedAt: null })),
      googleAnalytics: this.analytics.filter((g) => hids.includes(g.hid)),
      googleAds: [],
      chatgptAds: this.chatgptAds.filter((l) => hids.includes(l.hid)),
      googleBusinessLocations: 0,
      senders: [],
    };
  }

  async setFlags(property: PropertyRef, flags: IntegrationFlags) {
    if (this.flags.has(key(property))) this.flag(property, flags);
  }

  async exotelProperties(ndid: string) {
    return [...this.flags.entries()]
      .filter(([k, f]) => k.startsWith(`${ndid}/`) && f.exotel)
      .map(([k]) => k.split("/")[1]!);
  }

  async deleteExotelKeys(ndid: string) {
    return this.exotelKeys.delete(ndid);
  }

  async setExotelOn(property: PropertyRef) {
    this.flag(property, { exotel: true });
  }

  async saveExotelKeys(ndid: string, encrypted: Record<string, string>) {
    this.exotelKeys.set(ndid, encrypted);
  }

  otpLess = new Map<string, { clientId: string; clientSecret: string }>();
  async saveOtpLessKeys(property: PropertyRef, keys: { clientId: string; clientSecret: string }) {
    this.otpLess.set(property.ndid, keys);
    this.flag(property, { optless: true } as never);
  }

  async disconnectGmail(property: PropertyRef) {
    const row = this.gmail.find((g) => g.ndid === property.ndid && g.hid === property.hid && g.status === "connected");
    if (row) row.status = "disconnected";
    return Boolean(row);
  }

  async deleteGoogleAnalytics(hid: string) {
    const before = this.analytics.length;
    this.analytics = this.analytics.filter((g) => g.hid !== hid);
    return this.analytics.length < before;
  }

  async claimWhatsApp(property: PropertyRef) {
    const row = this.whatsapp.find(
      (a) => a.ndid === property.ndid && a.hid === property.hid && a.isConnected && a.connectionStatus !== "disconnecting",
    );
    if (!row) return null;
    row.connectionStatus = "disconnecting";
    return { ...row };
  }

  async releaseWhatsApp(id: string) {
    const row = this.whatsapp.find((a) => a.id === id);
    if (row) row.connectionStatus = "connected";
  }

  async markWhatsAppDisconnected(account: WhatsAppAccountRow, info: { source: string; by: string | null }) {
    const row = this.whatsapp.find((a) => a.id === account.id)!;
    row.isConnected = false;
    row.connectionStatus = "disconnected";
    row.disconnection = info;
    await this.setFlags(account, { metaWhatsapp: false });
  }

  async whatsAppShared(id: string, field: "phone" | "waba", value: string) {
    return this.whatsapp.some(
      (a) => a.id !== id && a.isConnected && (field === "phone" ? a.phoneNumberId : a.wabaId) === value,
    );
  }
}

/** Meta's WhatsApp side: records calls, fails on request. */
export class FakeWhatsAppBusiness implements WhatsAppBusiness {
  calls: string[] = [];
  fail: WhatsAppBusinessError | null = null;

  async deregister(phoneNumberId: string) {
    this.calls.push(`deregister:${phoneNumberId}`);
    if (this.fail) throw this.fail;
  }

  async unsubscribeWaba(wabaId: string) {
    this.calls.push(`unsubscribe:${wabaId}`);
    if (this.fail) throw this.fail;
  }
}
