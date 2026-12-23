// Types of the google-ads module. Other modules import them from ../index.ts only.

/** Who did something: a staff member in the admin console, a hotel user, or the system (daily sync). */
export interface Actor {
  type: "admin" | "hotel" | "system";
  id: string | null;
  email: string | null;
}

/**
 * A Google sign-in that can reach Google Ads accounts.
 *  - agency: Eazotel's own Google login (the manager account with every client), connected from
 *    the admin console only. Never belongs to a hotel, never shown in a hotel dashboard.
 *  - hotel: a hotel's own Google login, connected from its dashboard. Reaches only what that
 *    Google login can open, and the hotel picks which of those accounts are theirs.
 */
export type ConnectionKind = "agency" | "hotel";
export type ConnectionStatus = "active" | "broken" | "revoked";

export interface ConnectionRecord {
  id: string;
  kind: ConnectionKind;
  /** the hotel that connected it (hotel kind), else null */
  ndid: string | null;
  hid: string | null;
  googleAccountId: string;
  googleEmail: string | null;
  status: ConnectionStatus;
  /** why the last call with this sign-in failed (words), cleared on success */
  lastError: string | null;
  lastErrorCode: string | null;
  /** when the list of reachable accounts was last fetched from Google */
  accountsCheckedAt: Date | null;
  accountCount: number;
  createdBy: Actor;
  createdAt: Date;
  updatedAt: Date;
}

/** The stored copy, with the encrypted refresh token. Never leaves the repositories and services. */
export interface StoredConnection extends ConnectionRecord {
  refreshTokenSealed: string;
}

export interface NewConnection {
  kind: ConnectionKind;
  ndid: string | null;
  hid: string | null;
  googleAccountId: string;
  googleEmail: string | null;
  refreshTokenSealed: string;
  createdBy: Actor;
}

export interface ConnectionStore {
  /** Inserts, or updates the same Google login of the same owner (a reconnect). */
  upsert(connection: NewConnection): Promise<StoredConnection>;
  findById(id: string): Promise<StoredConnection | null>;
  list(filter?: { kind?: ConnectionKind; ndid?: string; status?: ConnectionStatus[] }): Promise<StoredConnection[]>;
  /** agency connections of these Google logins (to refuse an agency login in a hotel's dashboard) */
  agencyByGoogleAccount(googleAccountId: string): Promise<StoredConnection | null>;
  markChecked(id: string, accountCount: number): Promise<void>;
  markBroken(id: string, code: string, words: string): Promise<void>;
  markOk(id: string): Promise<void>;
  revoke(id: string): Promise<void>;
}

/** One Google Ads account one sign-in can reach. Refreshed by "Check accounts". */
export interface DirectoryEntry {
  connectionId: string;
  /** the kind of that sign-in: accounts an agency sign-in reaches are linked by staff only */
  connectionKind: ConnectionKind;
  customerId: string;
  name: string | null;
  currency: string | null;
  timeZone: string | null;
  manager: boolean;
  testAccount: boolean;
  status: string | null;
  /** the manager account (login-customer-id) to go through; the account itself when direct */
  loginCustomerId: string;
  /** the manager accounts above it, nearest first (for the screen) */
  managerPath: string[];
  /** Google stopped returning it for this sign-in (kept, so a link isn't lost silently) */
  missing: boolean;
  seenAt: Date;
}

export interface DirectoryQuery {
  search?: string;
  connectionIds?: string[];
  customerIds?: string[];
  includeManagers?: boolean;
  includeMissing?: boolean;
}

export interface DirectoryStore {
  /** Saves what Google returned for one sign-in; entries not returned this time are marked missing. */
  replaceForConnection(
    connectionId: string,
    entries: Omit<DirectoryEntry, "connectionId" | "missing" | "seenAt">[],
  ): Promise<{ added: number; missing: number }>;
  find(query: DirectoryQuery): Promise<DirectoryEntry[]>;
  /** every sign-in that reaches this account, best first (agency, then not missing, then newest) */
  routesTo(customerId: string): Promise<DirectoryEntry[]>;
  removeConnection(connectionId: string): Promise<void>;
}

export interface LinkTarget {
  ndid: string;
  hid: string;
}

export interface SyncState {
  status: "queued" | "running" | "done" | "failed";
  at: Date;
  runId: string;
  error: string | null;
  /** the last finished run's numbers */
  counts: SyncCounts | null;
}

/** Which client a Google Ads account belongs to. One account, one client property. */
export interface AccountLink {
  customerId: string;
  ndid: string;
  hid: string;
  /** the sign-in syncs and changes go through */
  connectionId: string;
  loginCustomerId: string;
  name: string | null;
  currency: string | null;
  timeZone: string | null;
  source: ConnectionKind;
  linkedBy: Actor;
  linkedAt: Date;
  lastSync: SyncState | null;
  /** the last successful sync */
  lastSyncedAt: Date | null;
  /** the secret Google lead forms of this account send (gian's lead webhook finds the client by it) */
  leadKey: string | null;
}

export interface LinkQuery {
  ndid?: string;
  customerIds?: string[];
  connectionId?: string;
  search?: string;
}

export interface LinkStore {
  find(customerId: string): Promise<AccountLink | null>;
  list(query?: LinkQuery): Promise<AccountLink[]>;
  save(link: Omit<AccountLink, "lastSync" | "lastSyncedAt" | "leadKey">): Promise<AccountLink>;
  remove(customerId: string): Promise<AccountLink | null>;
  setSync(customerId: string, state: SyncState, succeeded: boolean): Promise<void>;
  setRoute(customerId: string, connectionId: string, loginCustomerId: string): Promise<void>;
  setLeadKey(customerId: string, leadKey: string): Promise<void>;
  /** every link, in pages, for the daily sync */
  page(afterCustomerId: string | null, limit: number): Promise<AccountLink[]>;
}

export interface SyncCounts {
  campaigns: number;
  adGroups: number;
  ads: number;
  keywords: number;
  metricRows: number;
  /** rows of the extra reports (keywords, search terms, places …) */
  insightRows?: number;
  /** parts that failed without stopping the run, e.g. ad-level numbers of a Performance Max campaign */
  warnings: string[];
}

/** open: started when the hotel opened its Google Ads page with data older than 6 hours */
export type SyncTrigger = "manual" | "link" | "daily" | "open";

export interface SyncRun {
  id: string;
  customerId: string;
  ndid: string;
  trigger: SyncTrigger;
  requestedBy: Actor;
  start: string;
  end: string;
  campaignId: string | null;
  status: "queued" | "running" | "done" | "failed";
  attempts: number;
  counts: SyncCounts | null;
  error: string | null;
  errorCode: string | null;
  createdAt: Date;
  startedAt: Date | null;
  heartbeatAt: Date | null;
  finishedAt: Date | null;
}

export interface NewSyncRun {
  customerId: string;
  ndid: string;
  trigger: SyncTrigger;
  requestedBy: Actor;
  start: string;
  end: string;
  campaignId: string | null;
  /** the daily sync's day, so a second tick that day adds nothing */
  dailyKey?: string;
}

export interface SyncRunStore {
  /** Queues a run, or returns the one already queued/running for this account (never two at once). */
  enqueue(run: NewSyncRun): Promise<{ run: SyncRun; created: boolean }>;
  /** Takes the oldest queued run (or one whose runner stopped sending heartbeats). Atomic. */
  claim(workerId: string, staleBefore: Date): Promise<SyncRun | null>;
  heartbeat(id: string): Promise<void>;
  finish(
    id: string,
    outcome: { status: "done" | "failed"; counts: SyncCounts | null; error: string | null; errorCode: string | null },
  ): Promise<SyncRun | null>;
  findById(id: string): Promise<SyncRun | null>;
  recent(customerId: string, limit: number): Promise<SyncRun[]>;
  countManualSince(customerId: string, since: Date): Promise<number>;
  /** drops queued runs of an account that is no longer linked */
  cancelQueued(customerId: string): Promise<void>;
}

/** A sign-in started from the admin console or a hotel dashboard, waiting for Google's redirect. */
export interface OAuthState {
  kind: ConnectionKind;
  ndid: string | null;
  hid: string | null;
  actor: Actor;
  /** where to send the browser afterwards (checked against the known screens) */
  returnTo: string;
}

export interface OAuthStateStore {
  create(state: OAuthState, ttlMs: number): Promise<string>;
  /** One use: the state is deleted as it is read. Null when unknown or expired. */
  take(token: string): Promise<OAuthState | null>;
}

/** A change made to Google Ads from our screens (google_ads_changes; gian writes the same log). */
export interface ChangeEntry {
  ndid: string;
  accountId: string;
  by: string | null;
  via: "dashboard" | "admin";
  action: string;
  level: string;
  ids: string[];
  before?: unknown;
  after?: unknown;
  ok: boolean;
  error?: string;
}

export interface ChangeLog {
  add(entry: ChangeEntry): Promise<void>;
  countSince(accountId: string, since: Date): Promise<number>;
  recent(filter: { ndid?: string; accountId?: string }, limit: number): Promise<(ChangeEntry & { at: Date })[]>;
}

/** Totals of one date range. */
export interface MetricTotals {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export type SummaryLevel = "account" | "campaign" | "adgroup" | "ad";
export type BreakdownLevel = "campaign" | "adgroup" | "ad";

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  hasMore: boolean;
}
