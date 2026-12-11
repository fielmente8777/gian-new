/** One property (location) of a hotel account. */
export interface PropertyKey {
  ndid: string;
  hid: string;
}

/** The Analytics property a hotel chose (nexon's google_analytics). */
export interface AnalyticsConnection {
  /** the Google account it is read with */
  email: string;
  propertyId: string;
}

export interface ConnectionStore {
  find(key: PropertyKey): Promise<AnalyticsConnection | null>;
  save(key: PropertyKey, connection: AnalyticsConnection): Promise<void>;
  remove(key: PropertyKey): Promise<void>;
}

/** The saved Google sign-ins (nexon's users), by Google email. */
export interface GoogleAccountStore {
  refreshToken(email: string): Promise<string | null>;
  save(email: string, refreshToken: string): Promise<void>;
}

export type SiteType = "domain" | "url_prefix";

/** Which Search Console site belongs to an Analytics property (nexon's google_properties). */
export interface SearchSite {
  siteUrl: string;
  type: SiteType;
  domain: string;
  /** the Google account it is read with; null = the Analytics one */
  email: string | null;
}

export interface SearchSiteStore {
  find(propertyId: string): Promise<SearchSite | null>;
  save(propertyId: string, hid: string, site: SearchSite, options: { autoDetected: boolean }): Promise<void>;
}

/** A Google sign-in started in the dashboard. */
export interface ConnectStart extends PropertyKey {
  userId: string;
  /** the dashboard page that opened the sign-in window */
  origin: string;
}

export interface ConnectSessionStore {
  /** Saves a started sign-in and answers the one-time `state` for Google. */
  start(session: ConnectStart, ttlMs: number): Promise<string>;
  /** Gives the started sign-in back once, or null when unknown, used or too old. */
  take(state: string): Promise<ConnectStart | null>;
  /** Remembers that this person just signed in to this Google account, for this property. */
  signedIn(session: ConnectStart, email: string, ttlMs: number): Promise<void>;
  /** The Google account this person signed in to lately, for this property. */
  signedInEmail(key: PropertyKey, userId: string): Promise<string | null>;
}

/** What the module needs to know about an account: its properties and its website. */
export interface HotelInfo {
  hids: string[];
  domain: string | null;
}
