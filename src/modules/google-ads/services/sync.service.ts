import type { AdsCallAuth, GoogleAdsApi } from "../../../integrations/google-ads/google-ads-api.client.js";
import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import type { AdsDataStore, MetricRow } from "../types/ads-data.types.js";
import type {
  AccountLink,
  ConnectionStore,
  DirectoryStore,
  LinkStore,
  StoredConnection,
  SyncCounts,
  SyncRun,
} from "../types/google-ads.types.js";
import { Gaql } from "./gaql.js";
import type { GoogleAccess } from "./google-access.js";
import type { InsightsSync } from "./insights-sync.js";

/** one sync may take at most this long; then it stops with what it has saved */
const RUN_LIMIT_MS = 10 * 60_000;
const MAX_KEYWORDS = 20_000;
const MAX_METRIC_ROWS = 200_000;

/** A sync that couldn't finish, with a problem code the screens can switch on. */
export class SyncFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SyncFailure";
  }
}

/**
 * One sync run: pulls one Google Ads account from Google into gian's googleads* collections,
 * under the client the account is linked to. Steps, each saved before the next starts:
 *   campaigns -> ad groups -> ads -> keywords -> daily numbers (campaign rows, then ad rows)
 *   -> the extra reports (InsightsSync: campaign details, keyword numbers, search terms, places,
 *      age, gender, hours, networks, conversion actions, all conversions, impression share).
 * A heartbeat is sent between steps (so a slow run is not taken for a dead one), and the whole
 * run stops after 10 minutes. Parts Google can't give for some campaign types (ad numbers of
 * Performance Max, keywords) become warnings, not failures.
 */
export class SyncService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly links: LinkStore,
    private readonly connections: ConnectionStore,
    private readonly directory: DirectoryStore,
    private readonly data: AdsDataStore,
    /** the extra reports (keywords, search terms, places …); left out in some tests */
    private readonly insights?: InsightsSync,
  ) {}

  async run(run: SyncRun, heartbeat: () => Promise<void>): Promise<SyncCounts> {
    const deadline = Date.now() + RUN_LIMIT_MS;
    const beat = async () => {
      if (Date.now() > deadline)
        throw new SyncFailure("TOO_SLOW", "The sync took longer than 10 minutes and stopped. Sync again to continue.");
      await heartbeat();
    };

    const link = await this.links.find(run.customerId);
    if (!link || link.ndid !== run.ndid)
      throw new SyncFailure("UNLINKED", "The account is no longer linked to this client.");
    const connection = await this.route(link);

    const counts: SyncCounts = { campaigns: 0, adGroups: 0, ads: 0, keywords: 0, metricRows: 0, warnings: [] };
    const { ndid, customerId } = link;
    const campaignId = run.campaignId;
    const full = !campaignId;

    try {
      await this.google.use(connection, link.loginCustomerId, async (api, auth) => {
        const search = (query: string, maxRows?: number) =>
          api.search(auth, customerId, query, maxRows ? { maxRows } : {});

        const campaigns = SyncService.mapped(await search(Gaql.campaigns(campaignId)), Gaql.campaign);
        await this.data.writeCampaigns(ndid, customerId, campaigns);
        if (full)
          await this.data.markRemoved(
            ndid,
            customerId,
            "campaigns",
            campaigns.map((c) => c.campaignId),
            null,
          );
        counts.campaigns = campaigns.length;
        await beat();

        const adGroups = SyncService.mapped(await search(Gaql.adGroups(campaignId)), Gaql.adGroup);
        await this.data.writeAdGroups(ndid, customerId, adGroups);
        await this.data.markRemoved(
          ndid,
          customerId,
          "adGroups",
          adGroups.map((g) => g.adGroupId),
          campaignId,
        );
        counts.adGroups = adGroups.length;
        await beat();

        const ads = SyncService.mapped(await search(Gaql.ads(campaignId)), Gaql.ad);
        await this.data.writeAds(ndid, customerId, ads);
        await this.data.markRemoved(
          ndid,
          customerId,
          "ads",
          ads.map((a) => a.adId),
          campaignId,
        );
        counts.ads = ads.length;
        await beat();

        counts.keywords = await this.optional(counts, "keywords", async () => {
          const keywords = SyncService.mapped(await search(Gaql.keywords(campaignId), MAX_KEYWORDS), Gaql.keyword);
          await this.data.writeKeywords(ndid, customerId, keywords);
          return keywords.length;
        });
        await beat();

        counts.metricRows = await this.metrics(api, auth, link, run, counts, beat);
        await beat();

        if (this.insights) {
          const extra = await this.insights.run(
            api,
            auth,
            link,
            { start: run.start, end: run.end, campaignId: run.campaignId },
            beat,
          );
          counts.insightRows = extra.rows;
          counts.warnings.push(...extra.warnings);
        }
      });
    } catch (err) {
      if (err instanceof SyncFailure) throw err;
      if (err instanceof GoogleAdsApiError) throw new SyncFailure(err.problem, err.explanation);
      throw err;
    }
    return counts;
  }

  /** The daily numbers of the run's dates, in windows of 31 days, then saved in one replace. */
  private async metrics(
    api: GoogleAdsApi,
    auth: AdsCallAuth,
    link: AccountLink,
    run: SyncRun,
    counts: SyncCounts,
    beat: () => Promise<void>,
  ): Promise<number> {
    const rows: MetricRow[] = [];
    let adRowsFailed = false;
    for (const window of Gaql.windows(run.start, run.end)) {
      const campaignRows = await api.search(
        auth,
        link.customerId,
        Gaql.campaignMetrics(window.start, window.end, run.campaignId),
        {
          maxRows: MAX_METRIC_ROWS,
        },
      );
      rows.push(...SyncService.mapped(campaignRows, (r) => Gaql.metric(r, false)));
      if (!adRowsFailed) {
        try {
          const adRows = await api.search(
            auth,
            link.customerId,
            Gaql.adMetrics(window.start, window.end, run.campaignId),
            {
              maxRows: MAX_METRIC_ROWS,
            },
          );
          rows.push(...SyncService.mapped(adRows, (r) => Gaql.metric(r, true)));
        } catch (err) {
          // Performance Max and Smart campaigns have no ad rows; the campaign numbers stay
          if (err instanceof GoogleAdsApiError && (err.signInBroken || err.problem === "ACCESS_LEVEL_TEST_ONLY"))
            throw err;
          adRowsFailed = true;
          counts.warnings.push(`Ad-level numbers: ${GoogleAdsApiError.words(err)}`);
        }
      }
      if (rows.length > MAX_METRIC_ROWS)
        throw new SyncFailure("TOO_BIG", "This account has too many rows for one sync. Sync fewer days.");
      await beat();
    }
    return this.data.replaceMetrics(
      link.ndid,
      link.customerId,
      { start: run.start, end: run.end, campaignId: run.campaignId },
      rows,
    );
  }

  /**
   * The sign-in the link uses, or another active one that reaches the account (the link is
   * moved to it). Fails when none is left, saying what to do.
   */
  private async route(link: AccountLink): Promise<StoredConnection> {
    const current = await this.connections.findById(link.connectionId);
    if (current && current.status === "active") return current;
    for (const entry of await this.directory.routesTo(link.customerId)) {
      if (entry.missing || entry.connectionId === link.connectionId) continue;
      // a hotel's own sign-in only syncs that hotel's accounts
      if (entry.connectionKind === "hotel") {
        const other = await this.connections.findById(entry.connectionId);
        if (!other || other.status !== "active" || other.ndid !== link.ndid) continue;
        await this.links.setRoute(link.customerId, other.id, entry.loginCustomerId);
        return other;
      }
      const other = await this.connections.findById(entry.connectionId);
      if (other && other.status === "active") {
        await this.links.setRoute(link.customerId, other.id, entry.loginCustomerId);
        return other;
      }
    }
    if (current && current.status === "broken") {
      throw new SyncFailure(
        "SIGN_IN_EXPIRED",
        current.lastError ?? "The Google sign-in of this account expired. Connect Google Ads again.",
      );
    }
    throw new SyncFailure(
      "NO_SIGN_IN",
      "No connected Google sign-in reaches this account any more. Connect Google Ads again.",
    );
  }

  private async optional(counts: SyncCounts, what: string, work: () => Promise<number>): Promise<number> {
    try {
      return await work();
    } catch (err) {
      if (err instanceof GoogleAdsApiError && (err.signInBroken || err.problem === "ACCESS_LEVEL_TEST_ONLY")) throw err;
      counts.warnings.push(`${what}: ${GoogleAdsApiError.words(err)}`);
      return 0;
    }
  }

  private static mapped<T>(rows: unknown[], map: (row: Record<string, unknown>) => T | null): T[] {
    const out: T[] = [];
    for (const row of rows) {
      const value = map(row as Record<string, unknown>);
      if (value !== null) out.push(value);
    }
    return out;
  }
}
