import type { AdsItem, AdsLevel, InsightRow } from "../../../integrations/openai-ads/openai-ads-api.client.js";

/** Who asked for something. */
export interface Actor {
  /** hotel: a person of the client's account; staff: Eazotel working in it; system: a timer */
  type: "hotel" | "staff" | "system";
  id: string | null;
  email: string | null;
}

/** One client property. */
export interface PropertyRef {
  ndid: string;
  hid: string;
}

export type SyncStatus = "queued" | "running" | "done" | "failed";

export interface SyncCounts {
  campaigns: number;
  adGroups: number;
  ads: number;
  metricRows: number;
  /** parts OpenAI didn't give, in words for the screen */
  warnings: string[];
}

export interface SyncState {
  status: SyncStatus;
  at: Date;
  error: string | null;
  /** parts the sync did without, in words for the screen */
  warnings: string[];
}

/** An ad account connected to one property, with its key (sealed) and how its last sync went. */
export interface AccountLink {
  /** adacct_... */
  accountId: string;
  ndid: string;
  hid: string;
  name: string | null;
  currency: string;
  timezone: string;
  /** the API key, sealed with AES-256-GCM (SecretBox); never leaves the server */
  keySealed: string;
  /** the key's last 4 characters, so people can tell two keys apart */
  keyHint: string;
  /** broken: OpenAI refuses the key; nothing syncs until a new one is pasted */
  status: "active" | "broken";
  problem: string | null;
  linkedBy: Actor;
  linkedAt: Date;
  /**
   * New each time the account is connected, kept when only its key is replaced: a sync that started
   * before a disconnect sees that the connection it worked for is gone.
   */
  connectionId: string;
  lastSync: SyncState | null;
  lastSyncedAt: Date | null;
}

export type NewLink = Omit<AccountLink, "lastSync" | "lastSyncedAt" | "status" | "problem">;

export interface LinkStore {
  find(accountId: string): Promise<AccountLink | null>;
  forProperties(ndid: string, hids: string[]): Promise<AccountLink[]>;
  /** Saves a first connection, or a new key for an account the same property already has. Null: it is someone else's. */
  save(link: NewLink): Promise<AccountLink | null>;
  setInfo(accountId: string, info: Pick<AccountLink, "name" | "currency" | "timezone">): Promise<void>;
  setSync(accountId: string, connectionId: string, state: SyncState, succeeded: boolean): Promise<void>;
  /** Only while this is still the saved key: a new one pasted meanwhile is not blamed for the old one. */
  setBroken(accountId: string, keySealed: string, problem: string): Promise<void>;
  remove(accountId: string, ndid: string): Promise<boolean>;
  /** working accounts, in pages, for the daily sync */
  page(afterAccountId: string | null, limit: number): Promise<AccountLink[]>;
}

export type SyncTrigger = "connect" | "manual" | "daily" | "open";

export interface SyncRun {
  id: string;
  accountId: string;
  ndid: string;
  connectionId: string;
  trigger: SyncTrigger;
  requestedBy: Actor;
  /** how many days back, today included (the dates are worked out in the account's timezone when it runs) */
  days: number;
  status: SyncStatus;
  attempts: number;
  counts: SyncCounts | null;
  error: string | null;
  errorCode: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

export interface NewSyncRun extends Pick<
  SyncRun,
  "accountId" | "ndid" | "connectionId" | "trigger" | "requestedBy" | "days"
> {
  /** at most one run per account with this key */
  onceKey?: string;
}

export interface SyncRunStore {
  /** Queues a run, or answers the one already queued or running for the account. */
  enqueue(run: NewSyncRun): Promise<{ run: SyncRun; created: boolean }>;
  claim(workerId: string, staleBefore: Date): Promise<SyncRun | null>;
  heartbeat(id: string): Promise<void>;
  finish(
    id: string,
    outcome: { status: "done" | "failed"; counts: SyncCounts | null; error: string | null; errorCode: string | null },
  ): Promise<void>;
  countManualSince(accountId: string, since: Date): Promise<number>;
  cancelQueued(accountId: string): Promise<void>;
}

/** An item saved for the screens. */
export interface SavedItem extends AdsItem {
  campaignId: string | null;
  adGroupId: string | null;
}

export interface Numbers {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
}

export interface DayNumbers extends Numbers {
  date: string;
}

export interface ItemNumbers extends Numbers {
  id: string;
}

export interface DateRange {
  start: string;
  end: string;
}

/** Which saved rows: one account, one level, and optionally one item or the children of one. */
export interface NumbersFilter {
  accountId: string;
  level: AdsLevel;
  id?: string;
  campaignId?: string;
  adGroupId?: string;
}

/** The synced copy the screens read. */
export interface AdsDataStore {
  /** Saves items; with `parent` they are the only ones of that parent (the others become "removed"). */
  saveItems(
    link: Pick<AccountLink, "accountId" | "ndid">,
    level: AdsLevel,
    items: AdsItem[],
    parent?: { campaignId?: string },
  ): Promise<void>;
  /** Names and parents known only from the numbers (OpenAI's ad list doesn't say an ad's ad group). */
  placeItems(link: Pick<AccountLink, "accountId" | "ndid">, level: AdsLevel, rows: InsightRow[]): Promise<void>;
  /** Replaces the numbers of these dates. */
  saveNumbers(
    link: Pick<AccountLink, "accountId" | "ndid">,
    level: AdsLevel,
    range: DateRange,
    rows: InsightRow[],
  ): Promise<number>;
  daily(filter: NumbersFilter, range: DateRange): Promise<DayNumbers[]>;
  perItem(filter: NumbersFilter, range: DateRange): Promise<ItemNumbers[]>;
  items(filter: NumbersFilter): Promise<SavedItem[]>;
  /** the newest day with any impressions or clicks */
  lastActivity(filter: NumbersFilter): Promise<string | null>;
  /** Everything of an account, after a disconnect. */
  purge(accountId: string): Promise<void>;
}

export type ReportLevel = "account" | "campaign" | "adgroup";
