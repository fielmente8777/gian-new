import type { ReadScope } from "./ads-data.types.js";

/**
 * The extra Google Ads reports the sync saves next to the daily numbers, so the dashboard can show
 * what Google Ads' own screens show: keywords, search terms, where people are, age and gender,
 * the hours, the networks, the conversion actions and the impression share.
 *
 * Every report is saved per day (only days with numbers), so any date range can be read later.
 */
export const INSIGHT_REPORTS = [
  "keyword",
  "searchTerm",
  "location",
  "age",
  "gender",
  "hour",
  "network",
  "conversionAction",
  /** campaign extras: all conversions, view-through, interactions, top of page rates */
  "extras",
  /** Search campaigns' impression share (eligible impressions and what was lost) */
  "share",
] as const;
export type InsightReport = (typeof INSIGHT_REPORTS)[number];

/** the reports the screens ask for (extras and share come together as "overview") */
export const INSIGHT_VIEWS = [
  "keyword",
  "searchTerm",
  "location",
  "age",
  "gender",
  "hour",
  "network",
  "conversionAction",
  "overview",
] as const;
export type InsightView = (typeof INSIGHT_VIEWS)[number];

/** what an insight can be read for */
export type InsightLevel = "account" | "campaign" | "adgroup";

/** reports Google gives per ad group (the others are per campaign only) */
export const AD_GROUP_REPORTS: readonly InsightReport[] = ["keyword", "searchTerm", "age", "gender"];

/** The numbers of one row. Extra fields are only on the reports that have them. */
export interface InsightNumbers {
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  // conversionAction and extras
  allConversions?: number;
  allConversionsValue?: number;
  // extras
  viewThroughConversions?: number;
  interactions?: number;
  /** impressions shown above the organic results (impressions × top %) */
  topImpressions?: number;
  /** impressions shown first above the organic results */
  absoluteTopImpressions?: number;
  // share (Search campaigns): counts rebuilt from Google's shares, so days can be added up
  /** impressions of the rows Google gave a share for */
  shareImpressions?: number;
  /** impressions the ads could have had (impressions ÷ search impression share) */
  eligibleImpressions?: number;
  lostToBudget?: number;
  lostToRank?: number;
  /** of the eligible: shown at the top / at the very top */
  topEligible?: number;
  absoluteTopEligible?: number;
}

/** One saved row: one report, one day, one campaign (and ad group), one key. */
export interface InsightRow extends InsightNumbers {
  report: InsightReport;
  date: string;
  campaignId: string;
  adGroupId: string | null;
  /** what the row is about: keyword `<adGroupId>~<criterionId>`, the search term, a place id, AGE_RANGE_25_34 … */
  key: string;
  /** what people read: the keyword, the place's name … */
  label: string | null;
  /** small facts of the key: match type, search term status, conversion category, country */
  info?: Record<string, string | number | null>;
}

/** A row of a table report, added up over the dates. */
export interface InsightTableRow extends InsightNumbers {
  key: string;
  label: string | null;
  info: Record<string, string | number | null>;
  ctr: number;
  averageCpc: number;
  conversionRate: number;
  costPerConversion: number;
}

export interface InsightTable {
  rows: InsightTableRow[];
  /** more rows than were sent (the biggest spend comes first) */
  truncated: boolean;
}

export interface InsightHours {
  /** 0-23, every hour present (zeros where nothing ran) */
  hours: (InsightNumbers & { hour: number })[];
  /** 1 Monday … 7 Sunday */
  days: (InsightNumbers & { day: number })[];
}

export interface InsightOverview {
  allConversions: number;
  allConversionsValue: number;
  viewThroughConversions: number;
  interactions: number;
  /** of all impressions (Search) */
  topImpressionRate: number | null;
  absoluteTopImpressionRate: number | null;
  /** Search campaigns only; null when Google gave no share for these dates */
  impressionShare: {
    search: number;
    lostToBudget: number;
    lostToRank: number;
    top: number | null;
    absoluteTop: number | null;
  } | null;
}

export interface InsightsStore {
  /** Replaces one report's saved days in [start, end] (of one campaign when given) with these rows. */
  replace(
    ndid: string,
    customerId: string,
    report: InsightReport,
    range: { start: string; end: string; campaignId: string | null },
    rows: InsightRow[],
  ): Promise<number>;
  /** Saves the campaign facts the details query gives (serving status, optimization score). */
  writeCampaignDetails(ndid: string, customerId: string, rows: CampaignDetails[]): Promise<void>;

  table(scope: ReadScope, report: InsightReport, filter: InsightFilter, limit: number): Promise<InsightTable>;
  hours(scope: ReadScope, filter: InsightFilter): Promise<InsightHours>;
  overview(scope: ReadScope, filter: InsightFilter): Promise<InsightOverview>;
  /** has this report ever been saved for the client's accounts? */
  synced(scope: ReadScope, report: InsightReport): Promise<boolean>;
}

export interface InsightFilter {
  level: InsightLevel;
  entityId: string;
  start: string;
  end: string;
}

export interface CampaignDetails {
  campaignId: string;
  servingStatus: string | null;
  primaryStatus: string | null;
  primaryStatusReasons: string[];
  optimizationScore: number | null;
  startDate: string | null;
  endDate: string | null;
}
