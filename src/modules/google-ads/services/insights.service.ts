import type { ReadScope } from "../types/ads-data.types.js";
import {
  AD_GROUP_REPORTS,
  type InsightLevel,
  type InsightReport,
  type InsightsStore,
  type InsightView,
} from "../types/insights.types.js";
import { ReportsService } from "./reports.service.js";

/** the most rows a table answers with (the biggest spend first) */
const TABLE_ROWS = 300;

/**
 * The extra Google Ads reports, as the dashboard reads them: keywords, search terms, places, age,
 * gender, hours, networks, conversion actions and an overview (all conversions, top of page,
 * impression share). Read from our database only, inside the client's linked accounts.
 *
 * `synced` false: this report was never saved for the client's accounts (a sync after 2026-12-23
 * fetches it). `available` false: Google gives this report per campaign only and an ad group was
 * asked; read it for the campaign instead.
 */
export class InsightsService {
  constructor(private readonly store: InsightsStore) {}

  /** has the extra reports' sync ever run for these accounts? */
  hasReports(scope: ReadScope): Promise<boolean> {
    return this.store.synced(scope, "extras");
  }

  async read(scope: ReadScope, view: InsightView, level: InsightLevel, entityId: string, start: string, end: string) {
    const range = ReportsService.range(start, end);
    const filter = { level, entityId, start: range.start, end: range.end };
    const report: InsightReport = view === "overview" ? "extras" : view;
    const head = { view, level, entityId, start: range.start, end: range.end };

    if (level === "adgroup" && !AD_GROUP_REPORTS.includes(report)) {
      return { ...head, available: false, synced: true };
    }
    const synced = await this.store.synced(scope, report);

    if (view === "hour") return { ...head, available: true, synced, ...(await this.store.hours(scope, filter)) };
    if (view === "overview") return { ...head, available: true, synced, ...(await this.store.overview(scope, filter)) };
    return { ...head, available: true, synced, ...(await this.store.table(scope, report, filter, TABLE_ROWS)) };
  }
}
