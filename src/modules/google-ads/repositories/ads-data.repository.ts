import mongoose from "mongoose";

/** a raw row of gian's collections: any fields */
type Document = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Filter<T> = mongoose.mongo.Filter<T>;
type AnyBulkWriteOperation<T extends mongoose.mongo.Document> = mongoose.mongo.AnyBulkWriteOperation<T>;

import type {
  AccountData,
  AdData,
  AdGroupData,
  AdsDataStore,
  BreakdownRow,
  CampaignData,
  CampaignFacts,
  KeywordData,
  ListQuery,
  MetricRow,
  ReadScope,
  StaleCopy,
  Summary,
} from "../types/ads-data.types.js";
import type { BreakdownLevel, MetricTotals, Page, SummaryLevel } from "../types/google-ads.types.js";

/** gian's collection names (mongoose's plural of its model names). */
const COLLECTIONS = {
  accounts: "googleadsaccounts",
  campaigns: "googleadscampaigns",
  adGroups: "googleadsadgroups",
  ads: "googleadsads",
  keywords: "googleadskeywords",
  daily: "googleadsmetricsdailies",
  /** campaign-level daily rows gian's monthly dashboard report reads */
  report: "googleadsmetrics",
  /** gian-new's extra reports (InsightsRepository) */
  insights: "google_ads_insights",
} as const;

const WRITE_BATCH = 1_000;
const QUERY_MS = 15_000;
const CAMPAIGN_ROWS = { adId: { $in: ["ALL_ADS", null] } };
const AD_ROWS = { adId: { $nin: ["ALL_ADS", null] } };
const ACTIVE_ROWS = { $or: [{ impressions: { $gt: 0 } }, { clicks: { $gt: 0 } }, { cost: { $gt: 0 } }] };
const SUM = {
  impressions: { $sum: { $ifNull: ["$impressions", 0] } },
  clicks: { $sum: { $ifNull: ["$clicks", 0] } },
  cost: { $sum: { $ifNull: ["$cost", 0] } },
  conversions: { $sum: { $ifNull: ["$conversions", 0] } },
  conversionsValue: { $sum: { $ifNull: ["$conversionValue", 0] } },
};
/** gian saved statuses as names or as Google's numbers */
const STATUS_VALUES = {
  enabled: ["ENABLED", "2", 2],
  paused: ["PAUSED", "3", 3],
  removed: ["REMOVED", "4", 4],
};

const isDuplicateKey = (e: unknown) =>
  (e as { code?: number }).code === 11000 ||
  ((e as { writeErrors?: { code?: number }[] }).writeErrors ?? []).every((w) => w.code === 11000);

/**
 * gian's Google Ads collections (googleads*), read and written in the shapes gian's models gave
 * them. Every write is scoped by the client (ndid) and the account; every read takes a ReadScope,
 * the accounts linked to that client, so a client never sees an account that isn't linked to it,
 * even where the old connect flow left a copy under its ndid.
 */
export class AdsDataRepository implements AdsDataStore {
  private col(name: keyof typeof COLLECTIONS) {
    return mongoose.connection.collection<Document>(COLLECTIONS[name]);
  }

  // ------------------------------------------------------------------ writes (sync)

  async writeAccount(a: AccountData): Promise<void> {
    const now = new Date();
    // one row per client and account; gian's unique index also has googleAccountId, so the
    // old row (perhaps from another sign-in) is replaced, not duplicated
    await this.col("accounts").deleteMany({ ndid: a.ndid, clientCustomerId: a.customerId });
    await this.col("accounts").insertOne({
      ndid: a.ndid,
      googleAccountId: a.googleAccountId,
      managerAccountId: a.managerAccountId,
      clientCustomerId: a.customerId,
      accountName: a.name,
      currency: a.currency,
      timeZone: a.timeZone,
      status: a.status,
      isManager: false,
      isTestAccount: a.testAccount,
      linkedBy: "gian-new",
      createdAt: now,
      updatedAt: now,
    });
  }

  async writeCampaigns(ndid: string, customerId: string, rows: CampaignData[]): Promise<void> {
    const now = new Date();
    await this.bulk(
      "campaigns",
      rows.map((c) => ({
        updateOne: {
          filter: { ndid, campaignId: c.campaignId },
          update: {
            $set: { ndid, accountId: customerId, ...c, updatedAt: now },
            $setOnInsert: { isRegistered: true, createdAt: now },
          },
          upsert: true,
        },
      })),
    );
  }

  async writeAdGroups(ndid: string, customerId: string, rows: AdGroupData[]): Promise<void> {
    const now = new Date();
    await this.bulk(
      "adGroups",
      rows.map((g) => ({
        updateOne: {
          filter: { ndid, adGroupId: g.adGroupId },
          update: { $set: { ndid, accountId: customerId, ...g, updatedAt: now }, $setOnInsert: { createdAt: now } },
          upsert: true,
        },
      })),
    );
  }

  async writeAds(ndid: string, customerId: string, rows: AdData[]): Promise<void> {
    const now = new Date();
    await this.bulk(
      "ads",
      rows.map((a) => ({
        updateOne: {
          filter: { ndid, adId: a.adId },
          update: { $set: { ndid, accountId: customerId, ...a, updatedAt: now }, $setOnInsert: { createdAt: now } },
          upsert: true,
        },
      })),
    );
  }

  async writeKeywords(ndid: string, customerId: string, rows: KeywordData[]): Promise<void> {
    const now = new Date();
    // gian's unique index is { ndid, keywordId }; the same keyword id in two ad groups keeps the last
    await this.bulk(
      "keywords",
      rows.map((k) => ({
        updateOne: {
          filter: { ndid, keywordId: k.keywordId },
          update: { $set: { ndid, accountId: customerId, ...k, updatedAt: now }, $setOnInsert: { createdAt: now } },
          upsert: true,
        },
      })),
    );
  }

  /** marks stored items Google no longer returns as removed (a full sync only) */
  async markRemoved(
    ndid: string,
    customerId: string,
    level: "campaigns" | "adGroups" | "ads",
    keep: string[],
    campaignId: string | null,
  ): Promise<void> {
    const key = level === "campaigns" ? "campaignId" : level === "adGroups" ? "adGroupId" : "adId";
    await this.col(level).updateMany(
      {
        ndid,
        accountId: customerId,
        [key]: { $nin: keep },
        ...(campaignId ? { campaignId } : {}),
        status: { $nin: STATUS_VALUES.removed },
      },
      { $set: { status: "REMOVED", updatedAt: new Date() } },
    );
  }

  async replaceMetrics(
    ndid: string,
    customerId: string,
    range: { start: string; end: string; campaignId: string | null },
    rows: MetricRow[],
  ): Promise<number> {
    const dates = { $gte: range.start, $lte: range.end };
    // the whole range is replaced (also days that are now empty), so a day Google zeroed doesn't keep old numbers
    await this.col("daily").deleteMany({
      ndid,
      accountId: customerId,
      date: dates,
      ...(range.campaignId ? { campaignId: range.campaignId } : {}),
    });
    await this.col("report").deleteMany({
      ndid,
      accountId: customerId,
      level: "campaign",
      granularity: "daily",
      date: dates,
      ...(range.campaignId ? { entityId: range.campaignId } : {}),
    });

    const now = new Date();
    const daily = rows.map((r) => ({ ndid, accountId: customerId, ...r, createdAt: now, updatedAt: now }));
    const report = rows
      .filter((r) => r.adId === "ALL_ADS")
      .map((r) => ({
        ndid,
        accountId: customerId,
        level: "campaign",
        entityId: r.campaignId,
        campaignId: r.campaignId,
        date: r.date,
        granularity: "daily",
        device: r.device,
        impressions: r.impressions,
        clicks: r.clicks,
        cost: r.cost,
        conversions: r.conversions,
        conversionsValue: r.conversionValue,
        syncedAt: now,
      }));
    await this.insertAll("daily", daily);
    await this.insertAll("report", report);
    return daily.length;
  }

  async removeAccount(ndid: string, customerId: string): Promise<Record<string, number>> {
    const filter = { ndid, accountId: customerId };
    const counts: Record<string, number> = {};
    for (const name of ["campaigns", "adGroups", "ads", "keywords", "daily", "report", "insights"] as const) {
      counts[name] = (await this.col(name).deleteMany(filter)).deletedCount;
    }
    counts.accounts = (await this.col("accounts").deleteMany({ ndid, clientCustomerId: customerId })).deletedCount;
    return counts;
  }

  async staleCopies(links: { ndid: string; customerId: string }[], limit: number): Promise<StaleCopy[]> {
    const linked = new Set(links.map((l) => `${l.ndid}|${l.customerId}`));
    const docs = await this.col("accounts")
      .find(
        { isManager: { $ne: true } },
        { projection: { ndid: 1, clientCustomerId: 1, accountName: 1, updatedAt: 1 }, maxTimeMS: QUERY_MS },
      )
      .limit(5_000)
      .toArray();
    const stale = new Map<string, StaleCopy>();
    for (const d of docs) {
      const ndid = String(d.ndid ?? "");
      const customerId = String(d.clientCustomerId ?? "");
      const key = `${ndid}|${customerId}`;
      if (!ndid || !customerId || linked.has(key) || stale.has(key)) continue;
      stale.set(key, {
        ndid,
        customerId,
        name: (d.accountName as string) ?? null,
        campaigns: 0,
        updatedAt: (d.updatedAt as Date) ?? null,
      });
    }
    const list = [...stale.values()].slice(0, limit);
    if (list.length) {
      const counts = await this.col("campaigns")
        .aggregate<{ _id: { ndid: string; accountId: string }; n: number }>(
          [
            { $match: { $or: list.map((s) => ({ ndid: s.ndid, accountId: s.customerId })) } },
            { $group: { _id: { ndid: "$ndid", accountId: "$accountId" }, n: { $sum: 1 } } },
          ],
          { maxTimeMS: QUERY_MS },
        )
        .toArray();
      const byKey = new Map(counts.map((c) => [`${c._id.ndid}|${c._id.accountId}`, c.n]));
      for (const s of list) s.campaigns = byKey.get(`${s.ndid}|${s.customerId}`) ?? 0;
    }
    return list;
  }

  // ------------------------------------------------------------------ changes from our screens

  async setStatus(
    ndid: string,
    customerId: string,
    level: BreakdownLevel,
    ids: string[],
    status: string,
  ): Promise<void> {
    const { name, key } = AdsDataRepository.levelCollection(level);
    await this.col(name).updateMany(
      { ndid, accountId: customerId, [key]: { $in: ids } },
      { $set: { status, updatedAt: new Date() } },
    );
  }

  async setBudget(ndid: string, customerId: string, campaignId: string, budget: number): Promise<void> {
    await this.col("campaigns").updateOne(
      { ndid, accountId: customerId, campaignId },
      { $set: { budget, updatedAt: new Date() } },
    );
  }

  async saveNewCampaign(ndid: string, customerId: string, campaign: CampaignData): Promise<void> {
    await this.writeCampaigns(ndid, customerId, [campaign]);
  }

  // ------------------------------------------------------------------ reads

  async campaigns(
    scope: ReadScope,
    accountId: string,
    query: ListQuery,
  ): Promise<Page<CampaignData & { accountId: string } & CampaignFacts>> {
    if (!scope.accountIds.includes(accountId)) return AdsDataRepository.empty(query);
    return this.list("campaigns", { ndid: scope.ndid, accountId }, query, ["name"], (d) => ({
      accountId: String(d.accountId),
      campaignId: String(d.campaignId),
      name: (d.name as string) ?? null,
      status: AdsDataRepository.statusName(d.status),
      channelType: (d.channelType as string) ?? null,
      biddingStrategy: (d.biddingStrategy as string) ?? null,
      budget: typeof d.budget === "number" ? d.budget : null,
      // from the campaign details query (InsightsSync); missing until a sync after 2026-12-23
      servingStatus: (d.servingStatus as string) ?? null,
      primaryStatus: (d.primaryStatus as string) ?? null,
      primaryStatusReasons: Array.isArray(d.primaryStatusReasons) ? (d.primaryStatusReasons as string[]) : [],
      optimizationScore: typeof d.optimizationScore === "number" ? d.optimizationScore : null,
      startDate: (d.startDate as string) ?? null,
      endDate: (d.endDate as string) ?? null,
    }));
  }

  async adGroups(
    scope: ReadScope,
    campaignId: string,
    query: ListQuery,
  ): Promise<Page<AdGroupData & { accountId: string }>> {
    return this.list(
      "adGroups",
      { ndid: scope.ndid, accountId: { $in: scope.accountIds }, campaignId },
      query,
      ["name"],
      (d) => ({
        accountId: String(d.accountId),
        campaignId: String(d.campaignId),
        adGroupId: String(d.adGroupId),
        name: (d.name as string) ?? null,
        status: AdsDataRepository.statusName(d.status),
        type: (d.type as string) ?? null,
        cpcBid: typeof d.cpcBid === "number" ? d.cpcBid : null,
      }),
    );
  }

  async ads(scope: ReadScope, adGroupId: string, query: ListQuery): Promise<Page<AdData & { accountId: string }>> {
    return this.list(
      "ads",
      { ndid: scope.ndid, accountId: { $in: scope.accountIds }, adGroupId },
      query,
      ["headlines.text", "finalUrls"],
      (d) => ({
        accountId: String(d.accountId),
        campaignId: String(d.campaignId),
        adGroupId: String(d.adGroupId),
        adId: String(d.adId),
        adType: d.adType == null ? null : String(d.adType),
        status: AdsDataRepository.statusName(d.status),
        finalUrls: Array.isArray(d.finalUrls) ? (d.finalUrls as string[]) : [],
        headlines: AdsDataRepository.texts(d.headlines),
        descriptions: AdsDataRepository.texts(d.descriptions),
      }),
    );
  }

  async owned(
    scope: ReadScope,
    accountId: string,
    level: BreakdownLevel,
    ids: string[],
  ): Promise<{ id: string; adGroupId?: string }[]> {
    if (!scope.accountIds.includes(accountId)) return [];
    const { name, key } = AdsDataRepository.levelCollection(level);
    const docs = await this.col(name)
      .find(
        { ndid: scope.ndid, accountId, [key]: { $in: ids } },
        { projection: { [key]: 1, adGroupId: 1 }, maxTimeMS: QUERY_MS },
      )
      .limit(ids.length + 10)
      .toArray();
    return [
      ...new Map(
        docs.map((d) => [
          String(d[key]),
          { id: String(d[key]), adGroupId: d.adGroupId ? String(d.adGroupId) : undefined },
        ]),
      ).values(),
    ];
  }

  async summary(scope: ReadScope, level: SummaryLevel, entityId: string, start: string, end: string): Promise<Summary> {
    const rows = await this.col("daily")
      .aggregate<MetricTotals & { _id: string }>(
        [
          { $match: { ...this.entity(scope, level, entityId), date: { $gte: start, $lte: end } } },
          { $group: { _id: "$date", ...SUM } },
          { $sort: { _id: 1 } },
        ],
        { maxTimeMS: QUERY_MS },
      )
      .toArray();
    const totals: MetricTotals = { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0 };
    const series = rows.map((r) => {
      totals.impressions += r.impressions;
      totals.clicks += r.clicks;
      totals.cost += r.cost;
      totals.conversions += r.conversions;
      totals.conversionsValue += r.conversionsValue;
      return {
        date: r._id,
        impressions: r.impressions,
        clicks: r.clicks,
        cost: r.cost,
        conversions: r.conversions,
        conversionsValue: r.conversionsValue,
      };
    });
    return {
      totals,
      derived: {
        ctr: totals.impressions > 0 ? totals.clicks / totals.impressions : 0,
        averageCpc: totals.clicks > 0 ? totals.cost / totals.clicks : 0,
        conversionRate: totals.clicks > 0 ? totals.conversions / totals.clicks : 0,
        costPerConversion: totals.conversions > 0 ? totals.cost / totals.conversions : 0,
        roas: totals.cost > 0 ? totals.conversionsValue / totals.cost : 0,
        searchImpressionShare: null,
        searchImpressionShareApprox: false,
      },
      series,
    };
  }

  async devices(scope: ReadScope, level: SummaryLevel, entityId: string, start: string, end: string) {
    const rows = await this.col("daily")
      .aggregate<{ _id: unknown; clicks: number; impressions: number }>(
        [
          { $match: { ...this.entity(scope, level, entityId), date: { $gte: start, $lte: end } } },
          { $group: { _id: "$device", clicks: SUM.clicks, impressions: SUM.impressions } },
          { $sort: { clicks: -1 } },
        ],
        { maxTimeMS: QUERY_MS },
      )
      .toArray();
    return rows.map((r) => ({ device: String(r._id ?? "Unknown"), clicks: r.clicks, impressions: r.impressions }));
  }

  async breakdown(scope: ReadScope, level: BreakdownLevel, parentId: string, start: string, end: string) {
    const parent: Record<string, unknown> =
      level === "campaign"
        ? { accountId: parentId, ...CAMPAIGN_ROWS }
        : level === "adgroup"
          ? { campaignId: parentId, ...AD_ROWS }
          : { adGroupId: parentId, ...AD_ROWS };
    const groupKey = level === "campaign" ? "$campaignId" : level === "adgroup" ? "$adGroupId" : "$adId";
    const base = { ndid: scope.ndid, accountId: { $in: scope.accountIds }, ...parent };
    if (level === "campaign" && !scope.accountIds.includes(parentId)) return { rows: [], levelSynced: false };

    const [sums, lasts] = await Promise.all([
      this.col("daily")
        .aggregate<MetricTotals & { _id: string }>(
          [{ $match: { ...base, date: { $gte: start, $lte: end } } }, { $group: { _id: groupKey, ...SUM } }],
          {
            maxTimeMS: QUERY_MS,
          },
        )
        .toArray(),
      this.col("daily")
        .aggregate<{ _id: string; last: string }>(
          [{ $match: { ...base, ...ACTIVE_ROWS } }, { $group: { _id: groupKey, last: { $max: "$date" } } }],
          {
            maxTimeMS: QUERY_MS,
          },
        )
        .toArray(),
    ]);
    const lastById = new Map(lasts.map((l) => [String(l._id), l.last]));
    const rows: BreakdownRow[] = sums.map((r) =>
      AdsDataRepository.row(String(r._id), r, lastById.get(String(r._id)) ?? null),
    );
    for (const [id, last] of lastById) {
      if (!rows.some((r) => r.id === id)) {
        rows.push(
          AdsDataRepository.row(id, { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0 }, last),
        );
      }
    }
    return { rows, levelSynced: lastById.size > 0 || sums.length > 0 };
  }

  async lastActivity(scope: ReadScope, level: SummaryLevel, entityId: string): Promise<string | null> {
    const row = await this.col("daily").findOne(
      { ...this.entity(scope, level, entityId), ...ACTIVE_ROWS },
      {
        projection: { date: 1 },
        sort: { date: -1 },
        maxTimeMS: QUERY_MS,
      },
    );
    return (row?.date as string | undefined) ?? null;
  }

  async ensureIndexes(): Promise<void> {
    // reads by account and date; gian's own indexes stay as they are
    await this.col("daily").createIndex({ ndid: 1, accountId: 1, date: 1 }, { name: "ndid_account_date" });
    await this.col("daily").createIndex({ ndid: 1, campaignId: 1, date: 1 }, { name: "ndid_campaign_date" });
    await this.col("daily").createIndex({ ndid: 1, adGroupId: 1, date: 1 }, { name: "ndid_adgroup_date" });
    await this.col("campaigns").createIndex({ ndid: 1, accountId: 1 }, { name: "ndid_account" });
    await this.col("adGroups").createIndex({ ndid: 1, campaignId: 1 }, { name: "ndid_campaign" });
    await this.col("ads").createIndex({ ndid: 1, adGroupId: 1 }, { name: "ndid_adgroup" });
    await this.col("report").createIndex({ ndid: 1, level: 1, granularity: 1, date: 1 }, { name: "ndid_level_date" });
  }

  // ------------------------------------------------------------------ helpers

  /** the rows that make up one item's numbers, inside the client's linked accounts */
  private entity(scope: ReadScope, level: SummaryLevel, entityId: string): Filter<Document> {
    const own = { ndid: scope.ndid, accountId: { $in: scope.accountIds } };
    switch (level) {
      case "account":
        return { ...own, accountId: scope.accountIds.includes(entityId) ? entityId : "__none__", ...CAMPAIGN_ROWS };
      case "campaign":
        return { ...own, campaignId: entityId, ...CAMPAIGN_ROWS };
      case "adgroup":
        return { ...own, adGroupId: entityId, ...AD_ROWS };
      case "ad":
        return { ...own, adId: entityId };
    }
  }

  private async list<T>(
    name: keyof typeof COLLECTIONS,
    base: Record<string, unknown>,
    query: ListQuery,
    searchFields: string[],
    map: (d: Document) => T,
  ): Promise<Page<T>> {
    const filter: Record<string, unknown> = { ...base };
    const status = query.status ?? "active";
    if (status === "active") filter.status = { $nin: STATUS_VALUES.removed };
    else if (status !== "all") filter.status = { $in: STATUS_VALUES[status] };
    const search = query.search?.trim();
    if (search) {
      const words = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = searchFields.map((f) => ({ [f]: words }));
    }
    const [docs, total] = await Promise.all([
      this.col(name)
        .find(filter, { maxTimeMS: QUERY_MS })
        .sort({ name: 1, _id: 1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .toArray(),
      this.col(name).countDocuments(filter, { maxTimeMS: QUERY_MS }),
    ]);
    return {
      items: docs.map(map),
      page: query.page,
      limit: query.limit,
      total,
      hasMore: query.page * query.limit < total,
    };
  }

  private async bulk(name: keyof typeof COLLECTIONS, ops: AnyBulkWriteOperation<Document>[]): Promise<void> {
    for (let i = 0; i < ops.length; i += WRITE_BATCH) {
      try {
        await this.col(name).bulkWrite(ops.slice(i, i + WRITE_BATCH), { ordered: false });
      } catch (err) {
        // gian's unique indexes can refuse a row that another account already holds; the rest are written
        if (!isDuplicateKey(err)) throw err;
      }
    }
  }

  private async insertAll(name: keyof typeof COLLECTIONS, docs: Document[]): Promise<void> {
    for (let i = 0; i < docs.length; i += WRITE_BATCH) {
      try {
        await this.col(name).insertMany(docs.slice(i, i + WRITE_BATCH), { ordered: false });
      } catch (err) {
        if (!isDuplicateKey(err)) throw err;
      }
    }
  }

  private static levelCollection(level: BreakdownLevel): { name: "campaigns" | "adGroups" | "ads"; key: string } {
    if (level === "campaign") return { name: "campaigns", key: "campaignId" };
    if (level === "adgroup") return { name: "adGroups", key: "adGroupId" };
    return { name: "ads", key: "adId" };
  }

  private static statusName(value: unknown): string | null {
    if (value == null) return null;
    const v = String(value).toUpperCase();
    if (STATUS_VALUES.enabled.map(String).includes(v)) return "ENABLED";
    if (STATUS_VALUES.paused.map(String).includes(v)) return "PAUSED";
    if (STATUS_VALUES.removed.map(String).includes(v)) return "REMOVED";
    return v;
  }

  private static texts(value: unknown): { text: string }[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((v) => (typeof v === "string" ? v : (v as { text?: unknown })?.text))
      .filter((t): t is string => typeof t === "string" && t.length > 0)
      .map((text) => ({ text }));
  }

  private static row(id: string, t: MetricTotals, lastActivity: string | null): BreakdownRow {
    return {
      id,
      lastActivity,
      ...t,
      ctr: t.impressions > 0 ? t.clicks / t.impressions : 0,
      averageCpc: t.clicks > 0 ? t.cost / t.clicks : 0,
      costPerConversion: t.conversions > 0 ? t.cost / t.conversions : 0,
      roas: t.cost > 0 ? t.conversionsValue / t.cost : 0,
    };
  }

  private static empty<T>(query: ListQuery): Page<T> {
    return { items: [], page: query.page, limit: query.limit, total: 0, hasMore: false };
  }
}
