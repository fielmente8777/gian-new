import type { DateRange } from "../../../integrations/google-analytics/google-reports.client.js";
import type { AnalyticsConnection, PropertyKey } from "../types/google-analytics.types.js";
import type { ReportResult } from "./analytics-reports.js";
import type { AnalyticsService } from "./analytics.service.js";
import type { SearchConsoleService } from "./search-console.service.js";

type Overview = ReportResult<"overview">["chartData"];

/** One property's whole Google Analytics page, as the hotel's dashboard shows it. */
export interface StaffAnalyticsReports {
  range: DateRange;
  /** the same number of days just before, for "vs previous period" */
  previousRange: DateRange;
  overview: Overview;
  previousOverview: Overview;
  /** null = Google did not give this part (see `failed`); the rest still shows */
  trafficSources: ReportResult<"traffic-sources"> | null;
  pages: ReportResult<"pages">["topPages"] | null;
  conversions: ReportResult<"conversions"> | null;
  devices: ReportResult<"devices"> | null;
  geo: ReportResult<"geo"> | null;
  search: Awaited<ReturnType<SearchConsoleService["top"]>> | null;
  failed: string[];
}

const DAY_MS = 86_400_000;

/**
 * The Analytics reports for the admin console. It checks nobody: the admin module decides which
 * connections a staff member may open and passes that connection here. Same reports and the same
 * 10-minute cache as the hotel's own page, so both show the same numbers.
 */
export class StaffAnalyticsReportsService {
  constructor(
    private readonly analytics: Pick<AnalyticsService, "read">,
    private readonly search: Pick<SearchConsoleService, "top">,
  ) {}

  /** Fails only when the main numbers can't be read (sign-in expired, no access, ...). */
  async all(key: PropertyKey, connection: AnalyticsConnection, range: DateRange): Promise<StaffAnalyticsReports> {
    const previousRange = StaffAnalyticsReportsService.before(range);
    const overview = await this.analytics.read(connection, "overview", range);
    const failed: string[] = [];
    const part = async <T>(name: string, work: Promise<T>): Promise<T | null> => {
      try {
        return await work;
      } catch {
        failed.push(name);
        return null;
      }
    };
    const [previous, trafficSources, pages, conversions, devices, geo, search] = await Promise.all([
      part("previousOverview", this.analytics.read(connection, "overview", previousRange)),
      part("trafficSources", this.analytics.read(connection, "traffic-sources", range)),
      part("pages", this.analytics.read(connection, "pages", range)),
      part("conversions", this.analytics.read(connection, "conversions", range)),
      part("devices", this.analytics.read(connection, "devices", range)),
      part("geo", this.analytics.read(connection, "geo", range)),
      part("search", this.search.top(key, connection, range)),
    ]);
    return {
      range,
      previousRange,
      overview: overview.chartData,
      previousOverview: previous?.chartData ?? [],
      trafficSources,
      pages: pages?.topPages ?? null,
      conversions,
      devices,
      geo,
      search,
      failed,
    };
  }

  /** The same number of days just before a "YYYY-MM-DD" range. */
  static before({ startDate, endDate }: DateRange): DateRange {
    const start = Date.parse(startDate);
    const days = Math.round((Date.parse(endDate) - start) / DAY_MS) + 1;
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    return { startDate: iso(start - days * DAY_MS), endDate: iso(start - DAY_MS) };
  }
}
