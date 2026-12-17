import type { AuthContext } from "../../auth/index.js";
import {
  IntegrationNotConfiguredError,
  IntegrationPropertyNotFoundError,
  IntegrationsOwnerOnlyError,
  MetaNotConfiguredError,
} from "../errors/integrations.errors.js";
import type {
  DisconnectableApp,
  DisconnectBy,
  DisconnectResult,
  ExotelKeys,
  HotelDisconnectableApp,
  IntegrationCapabilities,
  IntegrationRecordsStore,
  IntegrationsPort,
  OtpLessKeys,
  PropertyIntegrations,
  PropertyRef,
} from "../types/integrations.types.js";
import type { ExotelKeyCipher } from "./exotel-key-cipher.js";
import type { IntegrationDisconnectService } from "./integration-disconnect.service.js";
import type { IntegrationStatusService } from "./integration-status.service.js";
import type { MetaConnectService } from "./meta-connect.service.js";

/** the properties (hids) of a client, first one first, from the profiles module */
export type PropertiesOf = (ndid: string) => Promise<string[]>;

/**
 * The Integrations page of the hotel dashboard and the admin console's side (IntegrationsPort).
 * A hotel only reaches its own account (ndid from the token) and the properties it may open;
 * connecting and disconnecting is for the owner or an admin of the account.
 */
export class IntegrationsService implements IntegrationsPort {
  constructor(
    private readonly status: IntegrationStatusService,
    private readonly disconnects: IntegrationDisconnectService,
    private readonly records: IntegrationRecordsStore,
    private readonly properties: PropertiesOf,
    /** null: Meta sign-in stays on gian (META_LOGIN_HERE off or the Meta app not set) */
    private readonly metaConnect: MetaConnectService | null,
    /** null: EXOTEL_ENCRYPTION_SECRET not set */
    private readonly exotelCipher: ExotelKeyCipher | null,
    readonly capabilities: IntegrationCapabilities,
  ) {}

  // ── the hotel dashboard

  async hotelStatus(auth: AuthContext, hid?: string) {
    const property = await this.property(auth, hid);
    const integrations = await this.status.forProperty(property.ndid, property.hid);
    return { ...integrations, canManage: auth.isAdmin, capabilities: this.capabilities };
  }

  async hotelDisconnect(auth: AuthContext, app: HotelDisconnectableApp, hid?: string): Promise<DisconnectResult> {
    if (!auth.isAdmin) throw new IntegrationsOwnerOnlyError();
    const property = await this.property(auth, hid);
    return this.disconnects.disconnect(property, app, { source: "dashboard", email: auth.email });
  }

  /** Saves the property's OTPless keys (what nexon's POST /otp/connect did). Never answers the secret back. */
  async hotelConnectOtpLess(auth: AuthContext, keys: OtpLessKeys, hid?: string): Promise<{ app: "otpless"; connected: true; hid: string }> {
    if (!auth.isAdmin) throw new IntegrationsOwnerOnlyError();
    const property = await this.property(auth, hid);
    await this.records.saveOtpLessKeys(property, keys);
    return { app: "otpless", connected: true, hid: property.hid };
  }

  async hotelMetaStart(auth: AuthContext, hid?: string): Promise<{ url: string }> {
    if (!auth.isAdmin) throw new IntegrationsOwnerOnlyError();
    if (!this.metaConnect) throw new MetaNotConfiguredError();
    const property = await this.property(auth, hid);
    return { url: await this.metaConnect.start(property, auth.email) };
  }

  // ── the admin console (it checks the property belongs to the client)

  forClient(ndid: string, hids: string[]): Promise<PropertyIntegrations[]> {
    return this.status.forClient(ndid, hids);
  }

  disconnect(property: PropertyRef, app: DisconnectableApp, by: DisconnectBy): Promise<DisconnectResult> {
    return this.disconnects.disconnect(property, app, by);
  }

  async saveExotelKeys(property: PropertyRef, keys: ExotelKeys): Promise<void> {
    const cipher = this.exotelCipher;
    if (!cipher) throw new IntegrationNotConfiguredError("Saving Exotel keys (EXOTEL_ENCRYPTION_SECRET)");
    await this.records.saveExotelKeys(property.ndid, {
      apiKey: cipher.encrypt(keys.apiKey),
      authToken: cipher.encrypt(keys.authToken),
      accountSID: cipher.encrypt(keys.accountSID),
      subDomain: cipher.encrypt(keys.subDomain),
      virtualNumber: cipher.encrypt(keys.virtualNumber),
    });
    await this.records.setExotelOn(property);
  }

  async metaSignInLink(property: PropertyRef, startedBy: string): Promise<string> {
    if (!this.metaConnect) throw new MetaNotConfiguredError();
    return this.metaConnect.start(property, startedBy, true);
  }

  /** The property asked for (else the first the user may open), checked against the account. */
  private async property(auth: AuthContext, hid?: string): Promise<PropertyRef> {
    const hids = await this.properties(auth.ndid);
    const wanted = hid ?? hids.find((h) => auth.canOpenProperty(h));
    if (!wanted || !hids.includes(wanted) || !auth.canOpenProperty(wanted)) throw new IntegrationPropertyNotFoundError();
    return { ndid: auth.ndid, hid: wanted };
  }
}
