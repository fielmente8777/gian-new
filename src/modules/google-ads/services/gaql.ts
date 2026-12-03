import type { AdsRow } from "../../../integrations/google-ads/google-ads-api.client.js";
import type { AdData, AdGroupData, CampaignData, KeywordData, MetricRow } from "../types/ads-data.types.js";

const MICROS = 1_000_000;
/** Google's Device enum, by name (REST) -> the number gian saved (the dashboard maps numbers to labels) */
const DEVICE_NUMBERS: Record<string, string> = {
  UNSPECIFIED: "0",
  UNKNOWN: "1",
  MOBILE: "2",
  TABLET: "3",
  DESKTOP: "4",
  OTHER: "5",
  CONNECTED_TV: "6",
};

/** "2026-12-03" only; anything else can't reach a query */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DIGITS = /^\d{1,20}$/;

/**
 * The GAQL queries this module sends, and the reading of their answers. REST answers use
 * camelCase field names, and int64 values (ids, micros, impressions) arrive as strings.
 * Only digits and dates are ever put into a query, so nothing typed by a person reaches GAQL
 * except through `locations`, which strips quotes and wildcards.
 */
export class Gaql {
  // ---------------------------------------------------------------- queries

  static readonly customer =
    "SELECT customer.id, customer.descriptive_name, customer.manager, customer.currency_code, customer.time_zone, " +
    "customer.test_account, customer.status FROM customer LIMIT 1";

  /** every account under a manager (also deeper levels), with the manager itself at level 0 */
  static readonly customerClients =
    "SELECT customer_client.id, customer_client.descriptive_name, customer_client.manager, customer_client.currency_code, " +
    "customer_client.time_zone, customer_client.test_account, customer_client.status, customer_client.level " +
    "FROM customer_client WHERE customer_client.level <= 5";

  static campaigns(campaignId: string | null): string {
    return (
      "SELECT campaign.id, campaign.name, campaign.status, campaign.advertising_channel_type, campaign.bidding_strategy_type, " +
      "campaign_budget.amount_micros FROM campaign WHERE campaign.status != 'REMOVED'" +
      Gaql.campaignFilter(campaignId)
    );
  }

  static adGroups(campaignId: string | null): string {
    return (
      "SELECT campaign.id, ad_group.id, ad_group.name, ad_group.status, ad_group.type, ad_group.cpc_bid_micros " +
      "FROM ad_group WHERE ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'" +
      Gaql.campaignFilter(campaignId)
    );
  }

  static ads(campaignId: string | null): string {
    return (
      "SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, ad_group_ad.status, ad_group_ad.ad.type, ad_group_ad.ad.final_urls, " +
      "ad_group_ad.ad.responsive_search_ad.headlines, ad_group_ad.ad.responsive_search_ad.descriptions " +
      "FROM ad_group_ad WHERE ad_group_ad.status != 'REMOVED' AND campaign.status != 'REMOVED'" +
      Gaql.campaignFilter(campaignId)
    );
  }

  static keywords(campaignId: string | null): string {
    return (
      "SELECT campaign.id, ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, " +
      "ad_group_criterion.keyword.match_type, ad_group_criterion.status, ad_group_criterion.quality_info.quality_score " +
      "FROM ad_group_criterion WHERE ad_group_criterion.type = 'KEYWORD' AND ad_group_criterion.status != 'REMOVED' " +
      "AND campaign.status != 'REMOVED'" +
      Gaql.campaignFilter(campaignId)
    );
  }

  /** a campaign's own daily totals, per device */
  static campaignMetrics(start: string, end: string, campaignId: string | null): string {
    Gaql.assertDays(start, end);
    return (
      "SELECT campaign.id, segments.date, segments.device, metrics.impressions, metrics.clicks, metrics.cost_micros, " +
      `metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date BETWEEN '${start}' AND '${end}' ` +
      "AND campaign.status != 'REMOVED'" +
      Gaql.campaignFilter(campaignId)
    );
  }

  /** each ad's daily numbers, per device (Performance Max and Smart campaigns have none) */
  static adMetrics(start: string, end: string, campaignId: string | null): string {
    Gaql.assertDays(start, end);
    return (
      "SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, segments.date, segments.device, metrics.impressions, " +
      "metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value FROM ad_group_ad " +
      `WHERE segments.date BETWEEN '${start}' AND '${end}' AND ad_group_ad.status != 'REMOVED' ` +
      "AND campaign.status != 'REMOVED'" +
      Gaql.campaignFilter(campaignId)
    );
  }

  static budgetOf(campaignId: string): string {
    Gaql.assertDigits(campaignId);
    return (
      "SELECT campaign_budget.resource_name, campaign_budget.amount_micros, campaign_budget.explicitly_shared " +
      `FROM campaign WHERE campaign.id = ${campaignId}`
    );
  }

  static locations(text: string): string {
    const q = text
      .replace(/['"\\%_]/g, "")
      .trim()
      .slice(0, 60);
    return (
      "SELECT geo_target_constant.id, geo_target_constant.canonical_name, geo_target_constant.target_type, " +
      `geo_target_constant.country_code FROM geo_target_constant WHERE geo_target_constant.name LIKE '%${q}%' ` +
      "AND geo_target_constant.status = 'ENABLED' LIMIT 15"
    );
  }

  static leadForms(withDelivery: boolean): string {
    return (
      "SELECT asset.id, asset.name, asset.lead_form_asset.business_name, asset.lead_form_asset.headline" +
      (withDelivery ? ", asset.lead_form_asset.delivery_methods" : "") +
      " FROM asset WHERE asset.type = 'LEAD_FORM'"
    );
  }

  static readonly leadFormCampaigns =
    "SELECT campaign.id, campaign.name, campaign.status, asset.id, campaign_asset.status FROM campaign_asset " +
    "WHERE campaign_asset.field_type = 'LEAD_FORM' AND campaign_asset.status != 'REMOVED'";

  // ---------------------------------------------------------------- answers

  static campaign(row: AdsRow): CampaignData | null {
    const id = Gaql.id(Gaql.get(row, "campaign.id"));
    if (!id) return null;
    const budget = Gaql.num(Gaql.get(row, "campaignBudget.amountMicros"));
    return {
      campaignId: id,
      name: Gaql.str(Gaql.get(row, "campaign.name")),
      status: Gaql.str(Gaql.get(row, "campaign.status")),
      channelType: Gaql.str(Gaql.get(row, "campaign.advertisingChannelType")),
      biddingStrategy: Gaql.str(Gaql.get(row, "campaign.biddingStrategyType")),
      budget: budget === null ? null : budget / MICROS,
    };
  }

  static adGroup(row: AdsRow): AdGroupData | null {
    const campaignId = Gaql.id(Gaql.get(row, "campaign.id"));
    const adGroupId = Gaql.id(Gaql.get(row, "adGroup.id"));
    if (!campaignId || !adGroupId) return null;
    const bid = Gaql.num(Gaql.get(row, "adGroup.cpcBidMicros"));
    return {
      campaignId,
      adGroupId,
      name: Gaql.str(Gaql.get(row, "adGroup.name")),
      status: Gaql.str(Gaql.get(row, "adGroup.status")),
      type: Gaql.str(Gaql.get(row, "adGroup.type")),
      cpcBid: bid === null ? null : bid / MICROS,
    };
  }

  static ad(row: AdsRow): AdData | null {
    const campaignId = Gaql.id(Gaql.get(row, "campaign.id"));
    const adGroupId = Gaql.id(Gaql.get(row, "adGroup.id"));
    const adId = Gaql.id(Gaql.get(row, "adGroupAd.ad.id"));
    if (!campaignId || !adGroupId || !adId) return null;
    const rsa = Gaql.get(row, "adGroupAd.ad.responsiveSearchAd") as
      { headlines?: unknown; descriptions?: unknown } | undefined;
    const urls = Gaql.get(row, "adGroupAd.ad.finalUrls");
    return {
      campaignId,
      adGroupId,
      adId,
      adType: Gaql.str(Gaql.get(row, "adGroupAd.ad.type")),
      status: Gaql.str(Gaql.get(row, "adGroupAd.status")),
      finalUrls: Array.isArray(urls) ? urls.filter((u): u is string => typeof u === "string").slice(0, 20) : [],
      headlines: Gaql.texts(rsa?.headlines),
      descriptions: Gaql.texts(rsa?.descriptions),
    };
  }

  static keyword(row: AdsRow): KeywordData | null {
    const campaignId = Gaql.id(Gaql.get(row, "campaign.id"));
    const adGroupId = Gaql.id(Gaql.get(row, "adGroup.id"));
    const keywordId = Gaql.id(Gaql.get(row, "adGroupCriterion.criterionId"));
    if (!campaignId || !adGroupId || !keywordId) return null;
    return {
      campaignId,
      adGroupId,
      keywordId,
      text: Gaql.str(Gaql.get(row, "adGroupCriterion.keyword.text")),
      matchType: Gaql.str(Gaql.get(row, "adGroupCriterion.keyword.matchType")),
      status: Gaql.str(Gaql.get(row, "adGroupCriterion.status")),
      qualityScore: Gaql.num(Gaql.get(row, "adGroupCriterion.qualityInfo.qualityScore")),
    };
  }

  /** a campaign row (`ad` false) or an ad row of the metrics queries */
  static metric(row: AdsRow, ad: boolean): MetricRow | null {
    const campaignId = Gaql.id(Gaql.get(row, "campaign.id"));
    const date = Gaql.str(Gaql.get(row, "segments.date"));
    if (!campaignId || !date || !DAY.test(date)) return null;
    const adGroupId = ad ? Gaql.id(Gaql.get(row, "adGroup.id")) : "ALL_ADGROUPS";
    const adId = ad ? Gaql.id(Gaql.get(row, "adGroupAd.ad.id")) : "ALL_ADS";
    if (!adGroupId || !adId) return null;
    const device = Gaql.str(Gaql.get(row, "segments.device")) ?? "UNKNOWN";
    return {
      campaignId,
      adGroupId,
      adId,
      date,
      device: DEVICE_NUMBERS[device] ?? (DIGITS.test(device) ? device : "1"),
      impressions: Gaql.num(Gaql.get(row, "metrics.impressions")) ?? 0,
      clicks: Gaql.num(Gaql.get(row, "metrics.clicks")) ?? 0,
      cost: (Gaql.num(Gaql.get(row, "metrics.costMicros")) ?? 0) / MICROS,
      conversions: Gaql.num(Gaql.get(row, "metrics.conversions")) ?? 0,
      conversionValue: Gaql.num(Gaql.get(row, "metrics.conversionsValue")) ?? 0,
    };
  }

  // ---------------------------------------------------------------- helpers

  /** row["a"]["b"]["c"] for "a.b.c" */
  static get(row: unknown, path: string): unknown {
    let value: unknown = row;
    for (const key of path.split(".")) {
      if (value === null || typeof value !== "object") return undefined;
      value = (value as Record<string, unknown>)[key];
    }
    return value;
  }

  static str(value: unknown): string | null {
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return null;
  }

  /** int64 strings and numbers -> number; anything else null */
  static num(value: unknown): number | null {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "string" && value.trim() !== "") {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  static id(value: unknown): string | null {
    const s = Gaql.str(value);
    return s && DIGITS.test(s) ? s : null;
  }

  static bool(value: unknown): boolean {
    return value === true || value === "true";
  }

  static texts(value: unknown): { text: string }[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((v) => (v as { text?: unknown })?.text)
      .filter((t): t is string => typeof t === "string" && t.length > 0)
      .slice(0, 20)
      .map((text) => ({ text }));
  }

  /** [start, end] cut into windows of `days` (Google answers big ranges slowly) */
  static windows(start: string, end: string, days = 31): { start: string; end: string }[] {
    Gaql.assertDays(start, end);
    const out: { start: string; end: string }[] = [];
    const last = new Date(`${end}T00:00:00Z`).getTime();
    for (let from = new Date(`${start}T00:00:00Z`).getTime(); from <= last; from += days * 86_400_000) {
      const to = Math.min(from + (days - 1) * 86_400_000, last);
      out.push({ start: new Date(from).toISOString().slice(0, 10), end: new Date(to).toISOString().slice(0, 10) });
    }
    return out;
  }

  private static campaignFilter(campaignId: string | null): string {
    if (!campaignId) return "";
    Gaql.assertDigits(campaignId);
    return ` AND campaign.id = ${campaignId}`;
  }

  private static assertDays(...days: string[]): void {
    for (const d of days) if (!DAY.test(d)) throw new Error(`Not a date: ${d}`);
  }

  private static assertDigits(value: string): void {
    if (!DIGITS.test(value)) throw new Error(`Not an id: ${value}`);
  }
}
