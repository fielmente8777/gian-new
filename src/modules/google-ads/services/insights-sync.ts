import type { AdsCallAuth, GoogleAdsApi } from "../../../integrations/google-ads/google-ads-api.client.js";
import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import type { AccountLink } from "../types/google-ads.types.js";
import { INSIGHT_REPORTS, type InsightReport, type InsightRow, type InsightsStore } from "../types/insights.types.js";
import { Gaql } from "./gaql.js";
import { InsightsGaql } from "./insights-gaql.js";

/** at most this many rows of one report in one sync (a big account keeps its biggest days) */
const MAX_REPORT_ROWS = 60_000;
/** names of at most this many places are asked, 200 per query */
const MAX_PLACES = 2_000;
const PLACES_PER_QUERY = 200;

/** what a sync of the extra reports did */
export interface InsightsOutcome {
  rows: number;
  warnings: string[];
}

/**
 * The extra reports of one sync run (see InsightsGaql). Each report is read for every window of
 * dates and saved in one replace, only when all its windows worked, so a refused report keeps the
 * days it had. A report Google refuses (a campaign type without it, an old field) is a warning,
 * never a failed run; a broken sign-in or the access level still stops the run.
 *
 * Calls to Google: one query per report per 31-day window, one after the other (never in
 * parallel), plus one query per 200 places for their names.
 */
export class InsightsSync {
  constructor(private readonly store: InsightsStore) {}

  async run(
    api: GoogleAdsApi,
    auth: AdsCallAuth,
    link: AccountLink,
    window: { start: string; end: string; campaignId: string | null },
    beat: () => Promise<void>,
  ): Promise<InsightsOutcome> {
    const outcome: InsightsOutcome = { rows: 0, warnings: [] };
    const search = (query: string, maxRows: number) => api.search(auth, link.customerId, query, { maxRows });

    await this.details(search, link, window.campaignId, outcome);
    await beat();

    for (const report of INSIGHT_REPORTS) {
      try {
        const rows = await this.read(search, report, window, beat);
        if (report === "location") await this.name(search, rows);
        outcome.rows += await this.store.replace(link.ndid, link.customerId, report, window, rows);
      } catch (err) {
        if (InsightsSync.stops(err)) throw err;
        outcome.warnings.push(`${InsightsSync.title(report)}: ${GoogleAdsApiError.words(err)}`);
      }
      await beat();
    }
    return outcome;
  }

  /** one report over every window; a refused query is tried in its next form */
  private async read(
    search: (query: string, maxRows: number) => Promise<unknown[]>,
    report: InsightReport,
    range: { start: string; end: string; campaignId: string | null },
    beat: () => Promise<void>,
  ): Promise<InsightRow[]> {
    const rows: InsightRow[] = [];
    let form = 0;
    for (const window of Gaql.windows(range.start, range.end)) {
      const left = MAX_REPORT_ROWS - rows.length;
      if (left <= 0) break;
      for (;;) {
        const queries = InsightsGaql.queries(report, window.start, window.end, range.campaignId);
        try {
          const answer = await search(queries[form]!, left);
          for (const r of answer) {
            const row = InsightsGaql.row(report, r as Record<string, unknown>);
            if (row) rows.push(row);
          }
          break;
        } catch (err) {
          if (InsightsSync.stops(err) || form + 1 >= queries.length) throw err;
          form += 1;
        }
      }
      await beat();
    }
    return rows;
  }

  /** campaign facts (serving status, optimization score, dates); a warning when Google refuses */
  private async details(
    search: (query: string, maxRows: number) => Promise<unknown[]>,
    link: AccountLink,
    campaignId: string | null,
    outcome: InsightsOutcome,
  ): Promise<void> {
    const queries = InsightsGaql.campaignDetails(campaignId);
    for (let i = 0; i < queries.length; i++) {
      try {
        const answer = await search(queries[i]!, 10_000);
        const rows = answer
          .map((r) => InsightsGaql.details(r as Record<string, unknown>))
          .filter((d) => d !== null);
        await this.store.writeCampaignDetails(link.ndid, link.customerId, rows);
        return;
      } catch (err) {
        if (InsightsSync.stops(err)) throw err;
        if (i === queries.length - 1) outcome.warnings.push(`Campaign details: ${GoogleAdsApiError.words(err)}`);
      }
    }
  }

  /** fills in the places' names (cities, then countries); unnamed places keep their id */
  private async name(search: (query: string, maxRows: number) => Promise<unknown[]>, rows: InsightRow[]) {
    const ids = new Set<string>();
    for (const r of rows) {
      const city = r.info?.city;
      const country = r.info?.country;
      if (typeof city === "string") ids.add(city);
      if (typeof country === "string") ids.add(country);
      if (ids.size >= MAX_PLACES) break;
    }
    const names = new Map<string, string>();
    const list = [...ids];
    for (let i = 0; i < list.length; i += PLACES_PER_QUERY) {
      try {
        const answer = await search(InsightsGaql.places(list.slice(i, i + PLACES_PER_QUERY)), PLACES_PER_QUERY);
        for (const r of answer) {
          const place = InsightsGaql.place(r as Record<string, unknown>);
          if (place) names.set(place.id, place.name);
        }
      } catch (err) {
        if (InsightsSync.stops(err)) throw err;
        break; // names are nice to have; the numbers are saved anyway
      }
    }
    for (const r of rows) {
      const city = typeof r.info?.city === "string" ? r.info.city : null;
      const country = typeof r.info?.country === "string" ? r.info.country : null;
      r.label = (city && names.get(city)) || (country && names.get(country)) || null;
      if (country && names.has(country)) r.info = { ...r.info, countryName: names.get(country)! };
    }
  }

  /** errors that must stop the whole run (the next report would fail the same way) */
  private static stops(err: unknown): boolean {
    return err instanceof GoogleAdsApiError && (err.signInBroken || err.problem === "ACCESS_LEVEL_TEST_ONLY");
  }

  private static title(report: InsightReport): string {
    const titles: Record<InsightReport, string> = {
      keyword: "Keyword numbers",
      searchTerm: "Search terms",
      location: "Locations",
      age: "Age",
      gender: "Gender",
      hour: "Hours",
      network: "Networks",
      conversionAction: "Conversion actions",
      extras: "All conversions and top of page",
      share: "Impression share",
    };
    return titles[report];
  }
}
