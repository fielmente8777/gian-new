import type { PropertyPage } from "../../meta-pages/index.js";

/** Every app the Integrations page connects. The ids are this API's; gian's flags are mapped in IntegrationFlags. */
export const INTEGRATION_APPS = [
  "whatsapp",
  "meta_leads",
  "exotel",
  "gmail",
  "google_ads",
  "chatgpt_ads",
  "google_analytics",
  "google_business",
  "sender_email",
] as const;
export type IntegrationApp = (typeof INTEGRATION_APPS)[number];

/** Apps a disconnect here can undo. Google Ads, ChatGPT Ads, Google Business and sender email have their own screens. */
export const DISCONNECTABLE_APPS = ["whatsapp", "meta_leads", "exotel", "gmail", "google_analytics"] as const;
export type DisconnectableApp = (typeof DISCONNECTABLE_APPS)[number];

/** Apps a hotel disconnects through this API. WhatsApp still goes through gian (it also ends the Meta side there). */
export const HOTEL_DISCONNECTABLE_APPS = ["meta_leads", "exotel", "gmail", "google_analytics"] as const;
export type HotelDisconnectableApp = (typeof HOTEL_DISCONNECTABLE_APPS)[number];

/** One client property. */
export interface PropertyRef {
  ndid: string;
  hid: string;
}

/** A problem worth showing next to a connected app. */
export interface IntegrationWarning {
  code: string;
  message: string;
}

/** One app for one property, read from the records the app itself uses (not from the old flags). */
export interface IntegrationState {
  app: IntegrationApp;
  connected: boolean;
  /** property: per property; account: the whole client shares it (Google Business) */
  level: "property" | "account";
  /** a short line: the number, mailbox, account or pages it is connected to */
  summary: string | null;
  /** when it was connected or last changed, when the record says */
  since: Date | null;
  /** hotel: the hotel connected it; eazotel: Eazotel staff linked it (Meta pages, Google Ads) */
  managedBy: "hotel" | "eazotel" | null;
  warnings: IntegrationWarning[];
  /** app-specific details for the screens */
  details: Record<string, unknown>;
}

export interface PropertyIntegrations {
  ndid: string;
  hid: string;
  apps: Record<IntegrationApp, IntegrationState>;
}

// ── what the records look like (raw collections of gian and nexon) ────────────────

export interface WhatsAppAccountRow {
  id: string;
  ndid: string;
  hid: string;
  isConnected: boolean;
  connectionStatus: string | null;
  onboardingType: string | null;
  isOnBizApp: boolean;
  phoneNumberId: string | null;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  wabaId: string | null;
  updatedAt: Date | null;
}

export interface ExotelRow {
  ndid: string;
  /** encrypted with gian's ENCRYPTION_SECRET; only "is there one" is read here */
  hasKeys: boolean;
  updatedAt: Date | null;
}

export interface GmailRow {
  ndid: string;
  hid: string;
  email: string | null;
  status: string | null;
  updatedAt: Date | null;
}

export interface GoogleAnalyticsRow {
  hid: string;
  email: string | null;
  propertyId: string | null;
}

export interface GoogleAdsLinkRow {
  customerId: string;
  name: string | null;
  ndid: string;
  hid: string;
  source: string | null;
  linkedAt: Date | null;
}

export interface ChatGptAdsLinkRow {
  accountId: string;
  name: string | null;
  hid: string;
  /** OpenAI refuses the saved key */
  broken: boolean;
  linkedAt: Date | null;
}

export interface SenderRow {
  kind: "mailbox" | "ses";
  address: string | null;
  status: string | null;
}

/** gian's `integrations` flags of one property (kept in step so gian's own screens agree). */
export interface IntegrationFlags {
  metaWhatsapp?: boolean;
  meta?: boolean;
  exotel?: boolean;
  gmail?: boolean;
  google_analytics?: boolean;
}

/** Everything the status of one client is read from, in one go. */
export interface ClientIntegrationRecords {
  whatsapp: WhatsAppAccountRow[];
  exotel: ExotelRow | null;
  /** properties whose gian flag says Exotel is on */
  exotelOn: string[];
  gmail: GmailRow[];
  googleAnalytics: GoogleAnalyticsRow[];
  googleAds: GoogleAdsLinkRow[];
  chatgptAds: ChatGptAdsLinkRow[];
  /** Google Business Profile listings synced for the client */
  googleBusinessLocations: number;
  senders: (SenderRow & { hid: string })[];
}

/** The raw collections behind the status and the disconnects. Faked in tests. */
export interface IntegrationRecordsStore {
  forClient(ndid: string, hids: string[]): Promise<ClientIntegrationRecords>;
  setFlags(property: PropertyRef, flags: IntegrationFlags): Promise<void>;
  /** properties of the client whose gian flag says Exotel is on */
  exotelProperties(ndid: string): Promise<string[]>;
  deleteExotelKeys(ndid: string): Promise<boolean>;
  /** turns gian's Exotel flag on for the property (creating its row, as gian's connect does) */
  setExotelOn(property: PropertyRef): Promise<void>;
  saveExotelKeys(ndid: string, encrypted: Record<"apiKey" | "authToken" | "accountSID" | "subDomain" | "virtualNumber", string>): Promise<void>;
  /**
   * OTPless keys, in nexon's `OTPLess` shape ({ ndid, client_id, client_secret, status }), one per account,
   * and the property's `integrations.optless` flag on (nexon's spelling).
   */
  saveOtpLessKeys(property: PropertyRef, keys: OtpLessKeys): Promise<void>;
  disconnectGmail(property: PropertyRef): Promise<boolean>;
  deleteGoogleAnalytics(hid: string): Promise<boolean>;
  // WhatsApp, the same claim and cleanup gian's whatsappDisconnect makes
  claimWhatsApp(property: PropertyRef, staleBefore: Date): Promise<WhatsAppAccountRow | null>;
  releaseWhatsApp(accountId: string): Promise<void>;
  markWhatsAppDisconnected(account: WhatsAppAccountRow, info: { source: string; by: string | null }): Promise<void>;
  /** another connected account of ours uses this number / WABA */
  whatsAppShared(accountId: string, field: "phone" | "waba", value: string): Promise<boolean>;
}

/** The client id and secret from the hotel's OTPless dashboard. */
export interface OtpLessKeys {
  clientId: string;
  clientSecret: string;
}

/** Who asked for a disconnect: kept on the records gian keeps. */
export interface DisconnectBy {
  source: "dashboard" | "admin";
  email: string;
}

/** What this server can do, from its env: the screens hide what it can't. */
export interface IntegrationCapabilities {
  /** WhatsApp can be disconnected from here (META_SYSTEM_USER_TOKEN) */
  whatsappDisconnect: boolean;
  /** Exotel keys can be saved from here (EXOTEL_ENCRYPTION_SECRET) */
  exotelKeys: boolean;
  /** "Sign in with Meta" runs here (META_LOGIN_HERE and the Meta app's env); false: through gian */
  metaSignIn: boolean;
  /** disconnecting a page also stops its lead webhooks (META_APP_ID / META_APP_SECRET) */
  metaUnsubscribe: boolean;
}

/** What other modules (the admin console) may do with integrations. */
export interface IntegrationsPort {
  readonly capabilities: IntegrationCapabilities;
  /** Every app of every listed property of a client. */
  forClient(ndid: string, hids: string[]): Promise<PropertyIntegrations[]>;
  disconnect(property: PropertyRef, app: DisconnectableApp, by: DisconnectBy): Promise<DisconnectResult>;
  /** Saves Exotel keys for the client and turns Exotel on for the property. */
  saveExotelKeys(property: PropertyRef, keys: ExotelKeys): Promise<void>;
  /** A "Sign in with Meta" link for this property (valid 3 days), to send to the hotel. */
  metaSignInLink(property: PropertyRef, startedBy: string): Promise<string>;
}

export interface ExotelKeys {
  apiKey: string;
  authToken: string;
  accountSID: string;
  subDomain: string;
  virtualNumber: string;
}

export interface DisconnectResult {
  app: DisconnectableApp;
  /** false when it was already disconnected */
  changed: boolean;
  /** what happened, for the screen */
  message: string;
  /** Meta pages whose leads stopped */
  pages?: { pageId: string; name: string | null }[];
  /** WhatsApp coexistence: the business must also disconnect in the WhatsApp Business app */
  finishInApp?: boolean;
}

export type { PropertyPage };
