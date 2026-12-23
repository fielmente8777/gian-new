import type { AdsRow } from "../../../integrations/google-ads/google-ads-api.client.js";
import type { CampaignDetails, InsightNumbers, InsightReport, InsightRow } from "../types/insights.types.js";
import { Gaql } from "./gaql.js";

const MICROS = 1_000_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DIGITS = /^\d{1,20}$/;

const BASE_METRICS =
  "metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value";

/**
 * The queries of the extra reports (keywords, search terms, places, age, gender, hours, networks,
 * conversion actions, campaign extras, impression share) and the reading of their answers.
 *
 * Each query starts with `segments.date` or the report's own view, never with
 * "SELECT campaign.id, segments.date" (that is the daily numbers query). Only digits and dates
 * reach a query. Rows without numbers are left out by Google (`metrics.impressions > 0`), so a
 * report holds only days something happened.
 */
export class InsightsGaql {
  /** the queries of a report for one window of dates; the next one is tried when Google refuses one */
  static queries(report: InsightReport, start: string, end: string, campaignId: string | null): string[] {
    InsightsGaql.assertDays(start, end);
    const dates = `segments.date BETWEEN '${start}' AND '${end}'`;
    const campaign = InsightsGaql.campaignFilter(campaignId);
    const live = "campaign.status != 'REMOVED'";
    switch (report) {
      case "keyword":
        return [
          "SELECT segments.date, campaign.id, ad_group.id, ad_group_criterion.criterion_id, ad_group_criterion.keyword.text, " +
            `ad_group_criterion.keyword.match_type, ${BASE_METRICS} FROM keyword_view ` +
            `WHERE ${dates} AND metrics.impressions > 0 AND ${live}${campaign}`,
        ];
      case "searchTerm":
        return [
          "SELECT search_term_view.search_term, search_term_view.status, segments.date, campaign.id, ad_group.id, " +
            `${BASE_METRICS} FROM search_term_view WHERE ${dates} AND metrics.impressions > 0 AND ${live}${campaign}`,
        ];
      case "location":
        // the city people were in; if Google won't give cities here, the country only. This view
        // wants every field it is filtered on in the SELECT too (campaign.status), unlike the others.
        return [
          "SELECT user_location_view.country_criterion_id, segments.geo_target_city, segments.date, campaign.id, campaign.status, " +
            `${BASE_METRICS} FROM user_location_view WHERE ${dates} AND metrics.impressions > 0 AND ${live}${campaign}`,
          "SELECT user_location_view.country_criterion_id, segments.date, campaign.id, campaign.status, " +
            `${BASE_METRICS} FROM user_location_view WHERE ${dates} AND metrics.impressions > 0 AND ${live}${campaign}`,
        ];
      case "age":
        return [
          "SELECT ad_group_criterion.age_range.type, segments.date, campaign.id, ad_group.id, " +
            `${BASE_METRICS} FROM age_range_view WHERE ${dates} AND metrics.impressions > 0 AND ${live}${campaign}`,
        ];
      case "gender":
        return [
          "SELECT ad_group_criterion.gender.type, segments.date, campaign.id, ad_group.id, " +
            `${BASE_METRICS} FROM gender_view WHERE ${dates} AND metrics.impressions > 0 AND ${live}${campaign}`,
        ];
      case "hour":
        return [
          `SELECT segments.date, segments.hour, campaign.id, ${BASE_METRICS} FROM campaign ` +
            `WHERE ${dates} AND metrics.impressions > 0 AND ${live}${campaign}`,
        ];
      case "network":
        return [
          `SELECT segments.date, segments.ad_network_type, campaign.id, ${BASE_METRICS} FROM campaign ` +
            `WHERE ${dates} AND metrics.impressions > 0 AND ${live}${campaign}`,
        ];
      case "conversionAction":
        // with a conversion action segment Google gives only conversion numbers
        return [
          "SELECT segments.date, segments.conversion_action_name, segments.conversion_action_category, campaign.id, " +
            "metrics.conversions, metrics.conversions_value, metrics.all_conversions, metrics.all_conversions_value " +
            `FROM campaign WHERE ${dates} AND ${live}${campaign}`,
        ];
      case "extras":
        return [
          `SELECT segments.date, campaign.id, ${BASE_METRICS}, metrics.all_conversions, metrics.all_conversions_value, ` +
            "metrics.view_through_conversions, metrics.interactions, metrics.top_impression_percentage, " +
            `metrics.absolute_top_impression_percentage FROM campaign WHERE ${dates} AND metrics.impressions > 0 ` +
            `AND ${live}${campaign}`,
          // without the top-of-page rates (not given for every campaign type)
          `SELECT segments.date, campaign.id, ${BASE_METRICS}, metrics.all_conversions, metrics.all_conversions_value, ` +
            `metrics.view_through_conversions, metrics.interactions FROM campaign WHERE ${dates} ` +
            `AND metrics.impressions > 0 AND ${live}${campaign}`,
        ];
      case "share":
        return [
          `SELECT segments.date, campaign.id, ${BASE_METRICS}, metrics.search_impression_share, ` +
            "metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share, " +
            "metrics.search_top_impression_share, metrics.search_absolute_top_impression_share FROM campaign " +
            `WHERE ${dates} AND metrics.impressions > 0 AND campaign.advertising_channel_type = 'SEARCH' AND ${live}${campaign}`,
        ];
    }
  }

  /**
   * Campaign facts that are not in the campaigns query (kept out of it so a field Google renamed
   * can't stop the whole sync). Tried in order until one works.
   */
  static campaignDetails(campaignId: string | null): string[] {
    const campaign = InsightsGaql.campaignFilter(campaignId);
    const base =
      "SELECT campaign.id, campaign.serving_status, campaign.primary_status, campaign.primary_status_reasons, " +
      "campaign.optimization_score";
    const where = ` FROM campaign WHERE campaign.status != 'REMOVED'${campaign}`;
    return [
      `${base}, campaign.start_date_time, campaign.end_date_time${where}`,
      `${base}, campaign.start_date, campaign.end_date${where}`,
      `${base}${where}`,
    ];
  }

  /** names of places by id, in one query (ids are digits only) */
  static places(ids: string[]): string {
    const clean = ids.filter((id) => DIGITS.test(id));
    if (!clean.length) throw new Error("No place ids");
    return (
      "SELECT geo_target_constant.id, geo_target_constant.name, geo_target_constant.canonical_name, " +
      `geo_target_constant.country_code, geo_target_constant.target_type FROM geo_target_constant ` +
      `WHERE geo_target_constant.id IN (${clean.join(", ")})`
    );
  }

  // ---------------------------------------------------------------- answers

  /** A row of a report's answer, or null when it can't be read. */
  static row(report: InsightReport, row: AdsRow): InsightRow | null {
    const campaignId = Gaql.id(Gaql.get(row, "campaign.id"));
    const date = Gaql.str(Gaql.get(row, "segments.date"));
    if (!campaignId || !date || !DAY.test(date)) return null;
    const adGroupId = Gaql.id(Gaql.get(row, "adGroup.id"));
    const numbers = InsightsGaql.numbers(row);
    const base = { report, date, campaignId, adGroupId: null as string | null, ...numbers };

    switch (report) {
      case "keyword": {
        const criterionId = Gaql.id(Gaql.get(row, "adGroupCriterion.criterionId"));
        if (!adGroupId || !criterionId) return null;
        return {
          ...base,
          adGroupId,
          key: `${adGroupId}~${criterionId}`,
          label: Gaql.str(Gaql.get(row, "adGroupCriterion.keyword.text")),
          info: {
            matchType: Gaql.str(Gaql.get(row, "adGroupCriterion.keyword.matchType")),
            criterionId,
          },
        };
      }
      case "searchTerm": {
        const term = Gaql.str(Gaql.get(row, "searchTermView.searchTerm"))?.trim();
        if (!term) return null;
        return {
          ...base,
          adGroupId,
          key: term.toLowerCase().slice(0, 300),
          label: term.slice(0, 300),
          info: { status: Gaql.str(Gaql.get(row, "searchTermView.status")) },
        };
      }
      case "location": {
        const city = InsightsGaql.placeId(Gaql.get(row, "segments.geoTargetCity"));
        const country = Gaql.id(Gaql.get(row, "userLocationView.countryCriterionId"));
        if (!city && !country) return null;
        // the label is filled in later, from the places' names
        return { ...base, key: city ?? `country:${country}`, label: null, info: { city, country } };
      }
      case "age": {
        const type = Gaql.str(Gaql.get(row, "adGroupCriterion.ageRange.type"));
        if (!type) return null;
        return { ...base, adGroupId, key: type, label: null };
      }
      case "gender": {
        const type = Gaql.str(Gaql.get(row, "adGroupCriterion.gender.type"));
        if (!type) return null;
        return { ...base, adGroupId, key: type, label: null };
      }
      case "hour": {
        const hour = Gaql.num(Gaql.get(row, "segments.hour"));
        if (hour === null || hour < 0 || hour > 23) return null;
        return { ...base, key: String(hour), label: null };
      }
      case "network": {
        const type = Gaql.str(Gaql.get(row, "segments.adNetworkType"));
        if (!type) return null;
        return { ...base, key: type, label: null };
      }
      case "conversionAction": {
        const name = Gaql.str(Gaql.get(row, "segments.conversionActionName"))?.trim();
        if (!name) return null;
        const all = Gaql.num(Gaql.get(row, "metrics.allConversions")) ?? 0;
        if (!numbers.conversions && !all) return null;
        return {
          ...base,
          key: name.slice(0, 200),
          label: name.slice(0, 200),
          info: { category: Gaql.str(Gaql.get(row, "segments.conversionActionCategory")) },
          allConversions: all,
          allConversionsValue: Gaql.num(Gaql.get(row, "metrics.allConversionsValue")) ?? 0,
        };
      }
      case "extras": {
        const top = Gaql.num(Gaql.get(row, "metrics.topImpressionPercentage"));
        const absTop = Gaql.num(Gaql.get(row, "metrics.absoluteTopImpressionPercentage"));
        return {
          ...base,
          key: campaignId,
          label: null,
          allConversions: Gaql.num(Gaql.get(row, "metrics.allConversions")) ?? 0,
          allConversionsValue: Gaql.num(Gaql.get(row, "metrics.allConversionsValue")) ?? 0,
          viewThroughConversions: Gaql.num(Gaql.get(row, "metrics.viewThroughConversions")) ?? 0,
          interactions: Gaql.num(Gaql.get(row, "metrics.interactions")) ?? 0,
          ...(top !== null ? { topImpressions: numbers.impressions * top } : {}),
          ...(absTop !== null ? { absoluteTopImpressions: numbers.impressions * absTop } : {}),
        };
      }
      case "share": {
        const share = Gaql.num(Gaql.get(row, "metrics.searchImpressionShare"));
        // no share (too few impressions): the row can't be added up
        if (share === null || share <= 0 || !numbers.impressions) return null;
        const eligible = numbers.impressions / share;
        const part = (path: string) => {
          const v = Gaql.num(Gaql.get(row, path));
          return v === null ? 0 : eligible * v;
        };
        return {
          ...base,
          key: campaignId,
          label: null,
          shareImpressions: numbers.impressions,
          eligibleImpressions: eligible,
          lostToBudget: part("metrics.searchBudgetLostImpressionShare"),
          lostToRank: part("metrics.searchRankLostImpressionShare"),
          topEligible: part("metrics.searchTopImpressionShare"),
          absoluteTopEligible: part("metrics.searchAbsoluteTopImpressionShare"),
        };
      }
    }
  }

  /** a campaign's facts from the details query */
  static details(row: AdsRow): CampaignDetails | null {
    const campaignId = Gaql.id(Gaql.get(row, "campaign.id"));
    if (!campaignId) return null;
    const reasons = Gaql.get(row, "campaign.primaryStatusReasons");
    const score = Gaql.num(Gaql.get(row, "campaign.optimizationScore"));
    const day = (...paths: string[]) => {
      for (const p of paths) {
        const v = Gaql.str(Gaql.get(row, p));
        if (v) return v.slice(0, 10);
      }
      return null;
    };
    return {
      campaignId,
      servingStatus: Gaql.str(Gaql.get(row, "campaign.servingStatus")),
      primaryStatus: Gaql.str(Gaql.get(row, "campaign.primaryStatus")),
      primaryStatusReasons: Array.isArray(reasons)
        ? reasons.filter((r): r is string => typeof r === "string").slice(0, 10)
        : [],
      optimizationScore: score,
      startDate: day("campaign.startDateTime", "campaign.startDate"),
      endDate: day("campaign.endDateTime", "campaign.endDate"),
    };
  }

  /** a place's id and name from the places query */
  static place(row: AdsRow): { id: string; name: string } | null {
    const id = Gaql.id(Gaql.get(row, "geoTargetConstant.id"));
    const name =
      Gaql.str(Gaql.get(row, "geoTargetConstant.canonicalName")) ?? Gaql.str(Gaql.get(row, "geoTargetConstant.name"));
    return id && name ? { id, name } : null;
  }

  /** "geoTargetConstants/1007768" -> "1007768" */
  static placeId(value: unknown): string | null {
    const s = Gaql.str(value);
    if (!s) return null;
    const id = s.split("/").pop() ?? "";
    return DIGITS.test(id) ? id : null;
  }

  private static numbers(row: AdsRow): InsightNumbers {
    return {
      impressions: Gaql.num(Gaql.get(row, "metrics.impressions")) ?? 0,
      clicks: Gaql.num(Gaql.get(row, "metrics.clicks")) ?? 0,
      cost: (Gaql.num(Gaql.get(row, "metrics.costMicros")) ?? 0) / MICROS,
      conversions: Gaql.num(Gaql.get(row, "metrics.conversions")) ?? 0,
      conversionsValue: Gaql.num(Gaql.get(row, "metrics.conversionsValue")) ?? 0,
    };
  }

  private static campaignFilter(campaignId: string | null): string {
    if (!campaignId) return "";
    if (!DIGITS.test(campaignId)) throw new Error(`Not an id: ${campaignId}`);
    return ` AND campaign.id = ${campaignId}`;
  }

  private static assertDays(...days: string[]): void {
    for (const d of days) if (!DAY.test(d)) throw new Error(`Not a date: ${d}`);
  }
}
