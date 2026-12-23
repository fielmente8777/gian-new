import mongoose from "mongoose";

import type { ReadScope } from "../types/ads-data.types.js";
import type {
  CampaignDetails,
  InsightFilter,
  InsightHours,
  InsightNumbers,
  InsightOverview,
  InsightReport,
  InsightRow,
  InsightsStore,
  InsightTable,
  InsightTableRow,
} from "../types/insights.types.js";

/** a raw row: any fields */
type Document = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** ours (gian-new); gian never reads it. AdsDataRepository.removeAccount empties it too. */
export const INSIGHTS_COLLECTION = "google_ads_insights";
const INSIGHTS = INSIGHTS_COLLECTION;
/** gian's collections this reads or adds fields to */
const CAMPAIGNS = "googleadscampaigns";
const KEYWORDS = "googleadskeywords";

const WRITE_BATCH = 1_000;
const QUERY_MS = 15_000;
/** a table never groups more than this many saved rows (a year of a big account's search terms) */
const MAX_SCAN = 300_000;

const NUMBER_FIELDS = [
  "impressions",
  "clicks",
  "cost",
  "conversions",
  "conversionsValue",
  "allConversions",
  "allConversionsValue",
  "viewThroughConversions",
  "interactions",
  "topImpressions",
  "absoluteTopImpressions",
  "shareImpressions",
  "eligibleImpressions",
  "lostToBudget",
  "lostToRank",
  "topEligible",
  "absoluteTopEligible",
] as const;

const SUMS = Object.fromEntries(NUMBER_FIELDS.map((f) => [f, { $sum: { $ifNull: [`$${f}`, 0] } }]));

/**
 * The extra Google Ads reports (google_ads_insights): one document per report, day, campaign
 * (and ad group) and key, only for days with numbers. Every read is inside the client's linked
 * accounts (ReadScope) and adds the days up in Mongo, with a time limit.
 */
export class InsightsRepository implements InsightsStore {
  private col(name = INSIGHTS) {
    return mongoose.connection.collection<Document>(name);
  }

  // ------------------------------------------------------------------ writes (sync)

  async replace(
    ndid: string,
    customerId: string,
    report: InsightReport,
    range: { start: string; end: string; campaignId: string | null },
    rows: InsightRow[],
  ): Promise<number> {
    await this.col().deleteMany({
      ndid,
      accountId: customerId,
      report,
      date: { $gte: range.start, $lte: range.end },
      ...(range.campaignId ? { campaignId: range.campaignId } : {}),
    });
    const now = new Date();
    const docs = rows.map((r) => ({ ndid, accountId: customerId, ...r, syncedAt: now }));
    for (let i = 0; i < docs.length; i += WRITE_BATCH) {
      await this.col().insertMany(docs.slice(i, i + WRITE_BATCH), { ordered: false });
    }
    return docs.length;
  }

  async writeCampaignDetails(ndid: string, customerId: string, rows: CampaignDetails[]): Promise<void> {
    const now = new Date();
    const ops = rows.map(({ campaignId, ...details }) => ({
      updateOne: {
        filter: { ndid, accountId: customerId, campaignId },
        update: { $set: { ...details, detailsSyncedAt: now } },
      },
    }));
    for (let i = 0; i < ops.length; i += WRITE_BATCH) {
      await this.col(CAMPAIGNS).bulkWrite(ops.slice(i, i + WRITE_BATCH), { ordered: false });
    }
  }

  // ------------------------------------------------------------------ reads

  async table(scope: ReadScope, report: InsightReport, filter: InsightFilter, limit: number): Promise<InsightTable> {
    const grouped = await this.col()
      .aggregate<Document>(
        [
          { $match: this.match(scope, report, filter) },
          { $limit: MAX_SCAN },
          {
            $group: {
              _id: "$key",
              label: { $last: "$label" },
              info: { $last: "$info" },
              ...SUMS,
            },
          },
          { $sort: { cost: -1, clicks: -1, impressions: -1, conversions: -1, _id: 1 } },
          { $limit: limit + 1 },
        ],
        { maxTimeMS: QUERY_MS, allowDiskUse: true },
      )
      .toArray();
    const rows = grouped.slice(0, limit).map((g) => InsightsRepository.tableRow(g));
    if (report === "keyword") await this.addQualityScores(scope, rows);
    return { rows, truncated: grouped.length > limit };
  }

  async hours(scope: ReadScope, filter: InsightFilter): Promise<InsightHours> {
    const match = this.match(scope, "hour", filter);
    const [byHour, byDay] = await Promise.all([
      this.col()
        .aggregate<Document>([{ $match: match }, { $limit: MAX_SCAN }, { $group: { _id: "$key", ...SUMS } }], {
          maxTimeMS: QUERY_MS,
        })
        .toArray(),
      this.col()
        .aggregate<Document>(
          [
            { $match: match },
            { $limit: MAX_SCAN },
            // 1 Monday … 7 Sunday
            { $group: { _id: { $isoDayOfWeek: { $dateFromString: { dateString: "$date" } } }, ...SUMS } },
          ],
          { maxTimeMS: QUERY_MS },
        )
        .toArray(),
    ]);
    const hourMap = new Map(byHour.map((h) => [Number(h._id), InsightsRepository.numbers(h)]));
    const dayMap = new Map(byDay.map((d) => [Number(d._id), InsightsRepository.numbers(d)]));
    return {
      hours: Array.from({ length: 24 }, (_, hour) => ({ hour, ...(hourMap.get(hour) ?? InsightsRepository.zero()) })),
      days: Array.from({ length: 7 }, (_, i) => ({ day: i + 1, ...(dayMap.get(i + 1) ?? InsightsRepository.zero()) })),
    };
  }

  async overview(scope: ReadScope, filter: InsightFilter): Promise<InsightOverview> {
    const total = async (report: InsightReport) =>
      (
        await this.col()
          .aggregate<Document>(
            [{ $match: this.match(scope, report, filter) }, { $limit: MAX_SCAN }, { $group: { _id: null, ...SUMS } }],
            { maxTimeMS: QUERY_MS },
          )
          .toArray()
      )[0] ?? null;
    const [extras, share] = await Promise.all([total("extras"), total("share")]);
    const n = (doc: Document | null, field: string) => Number(doc?.[field] ?? 0);
    const impressions = n(extras, "impressions");
    const eligible = n(share, "eligibleImpressions");
    const rate = (field: string) => (impressions > 0 && n(extras, field) > 0 ? n(extras, field) / impressions : null);
    return {
      allConversions: n(extras, "allConversions"),
      allConversionsValue: n(extras, "allConversionsValue"),
      viewThroughConversions: n(extras, "viewThroughConversions"),
      interactions: n(extras, "interactions"),
      topImpressionRate: rate("topImpressions"),
      absoluteTopImpressionRate: rate("absoluteTopImpressions"),
      impressionShare:
        eligible > 0
          ? {
              search: Math.min(n(share, "shareImpressions") / eligible, 1),
              lostToBudget: Math.min(n(share, "lostToBudget") / eligible, 1),
              lostToRank: Math.min(n(share, "lostToRank") / eligible, 1),
              top: n(share, "topEligible") > 0 ? Math.min(n(share, "topEligible") / eligible, 1) : null,
              absoluteTop:
                n(share, "absoluteTopEligible") > 0 ? Math.min(n(share, "absoluteTopEligible") / eligible, 1) : null,
            }
          : null,
    };
  }

  async synced(scope: ReadScope, report: InsightReport): Promise<boolean> {
    if (!scope.accountIds.length) return false;
    const one = await this.col().findOne(
      { ndid: scope.ndid, accountId: { $in: scope.accountIds }, report },
      { projection: { _id: 1 }, maxTimeMS: QUERY_MS },
    );
    return Boolean(one);
  }

  async ensureIndexes(): Promise<void> {
    await this.col().createIndex({ ndid: 1, accountId: 1, report: 1, date: 1 }, { name: "ndid_account_report_date" });
    await this.col().createIndex({ ndid: 1, campaignId: 1, report: 1, date: 1 }, { name: "ndid_campaign_report_date" });
  }

  // ------------------------------------------------------------------ helpers

  /** one report's rows of what is selected, inside the client's linked accounts */
  private match(scope: ReadScope, report: InsightReport, f: InsightFilter): Record<string, unknown> {
    const base = {
      ndid: scope.ndid,
      accountId: { $in: scope.accountIds },
      report,
      date: { $gte: f.start, $lte: f.end },
    };
    switch (f.level) {
      case "account":
        return { ...base, accountId: scope.accountIds.includes(f.entityId) ? f.entityId : "__none__" };
      case "campaign":
        return { ...base, campaignId: f.entityId };
      case "adgroup":
        return { ...base, adGroupId: f.entityId };
    }
  }

  /** each keyword's quality score and status, from the keyword list the sync saves */
  private async addQualityScores(scope: ReadScope, rows: InsightTableRow[]): Promise<void> {
    const ids = rows.map((r) => r.info.criterionId).filter((id): id is string => typeof id === "string");
    if (!ids.length) return;
    const docs = await this.col(KEYWORDS)
      .find(
        { ndid: scope.ndid, accountId: { $in: scope.accountIds }, keywordId: { $in: ids } },
        { projection: { keywordId: 1, adGroupId: 1, qualityScore: 1, status: 1 }, maxTimeMS: QUERY_MS },
      )
      .limit(ids.length + 50)
      .toArray();
    const byKey = new Map(docs.map((d) => [`${d.adGroupId}~${d.keywordId}`, d]));
    const byId = new Map(docs.map((d) => [String(d.keywordId), d]));
    for (const r of rows) {
      const doc = byKey.get(r.key) ?? byId.get(String(r.info.criterionId));
      if (!doc) continue;
      r.info = {
        ...r.info,
        qualityScore: typeof doc.qualityScore === "number" ? doc.qualityScore : null,
        status: doc.status == null ? null : String(doc.status),
      };
    }
  }

  private static tableRow(g: Document): InsightTableRow {
    const n = InsightsRepository.numbers(g);
    return {
      key: String(g._id),
      label: (g.label as string | null) ?? null,
      info: (g.info as Record<string, string | number | null>) ?? {},
      ...n,
      ctr: n.impressions > 0 ? n.clicks / n.impressions : 0,
      averageCpc: n.clicks > 0 ? n.cost / n.clicks : 0,
      conversionRate: n.clicks > 0 ? n.conversions / n.clicks : 0,
      costPerConversion: n.conversions > 0 ? n.cost / n.conversions : 0,
    };
  }

  private static numbers(doc: Document): InsightNumbers {
    const out: Record<string, number> = {};
    for (const f of NUMBER_FIELDS) {
      const v = Number(doc[f] ?? 0);
      if (v || ["impressions", "clicks", "cost", "conversions", "conversionsValue"].includes(f)) out[f] = v;
    }
    return out as unknown as InsightNumbers;
  }

  private static zero(): InsightNumbers {
    return { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0 };
  }
}
