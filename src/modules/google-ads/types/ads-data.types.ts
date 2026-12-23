import type { BreakdownLevel, MetricTotals, Page, SummaryLevel } from "./google-ads.types.js";

// What the sync saves and the screens read, in the shapes gian's Google Ads collections already
// have (googleads*), so gian's monthly report and anything else reading them keeps working.

export interface CampaignData {
  campaignId: string;
  name: string | null;
  status: string | null;
  channelType: string | null;
  biddingStrategy: string | null;
  /** the daily budget in the account's currency */
  budget: number | null;
}

/** campaign facts from the details query (InsightsSync), on the read side only */
export interface CampaignFacts {
  servingStatus: string | null;
  primaryStatus: string | null;
  primaryStatusReasons: string[];
  optimizationScore: number | null;
  startDate: string | null;
  endDate: string | null;
}

export interface AdGroupData {
  campaignId: string;
  adGroupId: string;
  name: string | null;
  status: string | null;
  type: string | null;
  cpcBid: number | null;
}

export interface AdData {
  campaignId: string;
  adGroupId: string;
  adId: string;
  adType: string | null;
  status: string | null;
  finalUrls: string[];
  headlines: { text: string }[];
  descriptions: { text: string }[];
}

export interface KeywordData {
  campaignId: string;
  adGroupId: string;
  keywordId: string;
  text: string | null;
  matchType: string | null;
  status: string | null;
  qualityScore: number | null;
}

/**
 * One day of numbers. A campaign row (adGroupId "ALL_ADGROUPS", adId "ALL_ADS") holds a campaign's
 * own totals; an ad row holds one ad's. Account and campaign totals add campaign rows only, ad
 * groups and ads add ad rows, so nothing is counted twice (the rule gian's metricsService reads by).
 */
export interface MetricRow {
  campaignId: string;
  adGroupId: string;
  adId: string;
  date: string;
  /** Google's device number as text: 2 mobile, 3 tablet, 4 computer, 5 other, 6 TV */
  device: string;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionValue: number;
}

export interface AccountData {
  ndid: string;
  customerId: string;
  googleAccountId: string;
  managerAccountId: string;
  name: string | null;
  currency: string | null;
  timeZone: string | null;
  status: string | null;
  testAccount: boolean;
}

export interface ListQuery {
  page: number;
  limit: number;
  search?: string;
  /** "active": enabled and paused; "all": removed too */
  status?: "active" | "enabled" | "paused" | "all";
}

export interface BreakdownRow extends MetricTotals {
  id: string;
  lastActivity: string | null;
  ctr: number;
  averageCpc: number;
  costPerConversion: number;
  roas: number;
}

export interface Summary {
  totals: MetricTotals;
  derived: {
    ctr: number;
    averageCpc: number;
    conversionRate: number;
    costPerConversion: number;
    roas: number;
    searchImpressionShare: null;
    searchImpressionShareApprox: false;
  };
  series: (MetricTotals & { date: string })[];
}

/** A hotel's copy of an account that no link explains (from the old connect flow). */
export interface StaleCopy {
  ndid: string;
  customerId: string;
  name: string | null;
  campaigns: number;
  updatedAt: Date | null;
}

/** Scope of a read: the client, and the accounts it may see (its linked ones). */
export interface ReadScope {
  ndid: string;
  accountIds: string[];
}

export interface AdsDataStore {
  // --- written by the sync ---
  writeAccount(account: AccountData): Promise<void>;
  writeCampaigns(ndid: string, customerId: string, rows: CampaignData[]): Promise<void>;
  writeAdGroups(ndid: string, customerId: string, rows: AdGroupData[]): Promise<void>;
  writeAds(ndid: string, customerId: string, rows: AdData[]): Promise<void>;
  writeKeywords(ndid: string, customerId: string, rows: KeywordData[]): Promise<void>;
  /** After a full sync: stored items Google no longer returns become REMOVED (of one campaign when given). */
  markRemoved(
    ndid: string,
    customerId: string,
    level: "campaigns" | "adGroups" | "ads",
    keep: string[],
    campaignId: string | null,
  ): Promise<void>;
  /** Replaces every stored day in [start, end] (of one campaign when given) with these rows. */
  replaceMetrics(
    ndid: string,
    customerId: string,
    range: { start: string; end: string; campaignId: string | null },
    rows: MetricRow[],
  ): Promise<number>;
  /** Deletes everything stored for this account under this client (unlink / move). */
  removeAccount(ndid: string, customerId: string): Promise<Record<string, number>>;
  /** Copies of accounts that a client holds without a link, for the cleanup screen. */
  staleCopies(links: { ndid: string; customerId: string }[], limit: number): Promise<StaleCopy[]>;

  // --- changes made from our screens, mirrored at once ---
  setStatus(ndid: string, customerId: string, level: BreakdownLevel, ids: string[], status: string): Promise<void>;
  setBudget(ndid: string, customerId: string, campaignId: string, budget: number): Promise<void>;
  saveNewCampaign(ndid: string, customerId: string, campaign: CampaignData): Promise<void>;

  // --- read by the screens (always inside a scope) ---
  campaigns(
    scope: ReadScope,
    accountId: string,
    query: ListQuery,
  ): Promise<Page<CampaignData & { accountId: string } & Partial<CampaignFacts>>>;
  adGroups(scope: ReadScope, campaignId: string, query: ListQuery): Promise<Page<AdGroupData & { accountId: string }>>;
  ads(scope: ReadScope, adGroupId: string, query: ListQuery): Promise<Page<AdData & { accountId: string }>>;
  /** the stored rows these ids belong to (to check a change targets this account) */
  owned(
    scope: ReadScope,
    accountId: string,
    level: BreakdownLevel,
    ids: string[],
  ): Promise<{ id: string; adGroupId?: string }[]>;
  summary(scope: ReadScope, level: SummaryLevel, entityId: string, start: string, end: string): Promise<Summary>;
  devices(
    scope: ReadScope,
    level: SummaryLevel,
    entityId: string,
    start: string,
    end: string,
  ): Promise<{ device: string; clicks: number; impressions: number }[]>;
  breakdown(
    scope: ReadScope,
    level: BreakdownLevel,
    parentId: string,
    start: string,
    end: string,
  ): Promise<{ rows: BreakdownRow[]; levelSynced: boolean }>;
  lastActivity(scope: ReadScope, level: SummaryLevel, entityId: string): Promise<string | null>;
}
