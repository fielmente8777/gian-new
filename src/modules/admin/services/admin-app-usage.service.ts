import type { AppUsageReports, UsageRow } from "../../../integrations/google-analytics/app-usage.client.js";
import { GoogleApiError } from "../../../integrations/google-analytics/google-api.error.js";
import type { ReportCache } from "../../google-analytics/index.js";
import { APP_FEATURES } from "../constants/app-features.js";

export interface UsageTotals {
  users: number;
  newUsers: number;
  sessions: number;
  /** seconds the app was really on screen, all users together */
  seconds: number;
}

export interface AppUsage {
  configured: true;
  days: number;
  totals: UsageTotals;
  /** the same number of days just before */
  previous: UsageTotals;
  daily: { date: string; users: number; sessions: number }[];
  pages: { name: string; views: number; users: number; seconds: number }[];
  features: { event: string; label: string; count: number; users: number }[];
  versions: { version: string; users: number }[];
  /** null: the app's "user_type" is not registered in Google Analytics yet */
  userTypes: { type: string; users: number }[] | null;
}

export interface LiveUsage {
  configured: true;
  /** people in the app in the last 30 minutes */
  users: number;
  pages: { name: string; users: number }[];
}

export type NotConfigured = { configured: false };

/** Screens without a name: app versions from before the app sent page names */
const UNNAMED = new Set(["", "(not set)", "MainActivity", "com.eazotel.app.MainActivity"]);

/**
 * How Eazotel's own mobile app is used, from Google Analytics (Firebase). Whole days up to
 * yesterday (Google needs up to a day to count), and the last 30 minutes live. Answers are kept
 * for a few minutes and shared, so many open consoles never mean many calls to Google.
 */
export class AdminAppUsageService {
  constructor(
    /** null: the APP_USAGE_* settings are empty */
    private readonly google: AppUsageReports | null,
    private readonly reports: ReportCache,
    private readonly liveReports: ReportCache,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async usage(days: number): Promise<AppUsage | NotConfigured> {
    const google = this.google;
    if (!google) return { configured: false };
    return this.reports.get(["usage", String(days)], () => this.load(google, days));
  }

  async live(): Promise<LiveUsage | NotConfigured> {
    const google = this.google;
    if (!google) return { configured: false };
    return this.liveReports.get(["live"], async () => {
      const [total, pages] = await Promise.all([
        google.live({ metrics: ["activeUsers"], limit: 1 }),
        google.live({ dimensions: ["unifiedScreenName"], metrics: ["activeUsers"], limit: 10 }),
      ]);
      return {
        configured: true,
        users: total[0]?.metrics[0] ?? 0,
        pages: AdminAppUsageService.named(pages).map((r) => ({ name: r.dimensions[0]!, users: r.metrics[0] ?? 0 })),
      };
    });
  }

  private async load(google: AppUsageReports, days: number): Promise<AppUsage> {
    const current = { startDate: `${days}daysAgo`, endDate: "yesterday" };
    const ranges = [current];
    const [[daily, totals, pages, features, versions], userTypes] = await Promise.all([
      google.batch([
        { dimensions: ["date"], metrics: ["activeUsers", "sessions"], limit: days + 1, ranges },
        {
          metrics: ["activeUsers", "newUsers", "sessions", "userEngagementDuration"],
          limit: 2,
          ranges: [
            { ...current, name: "current" },
            { startDate: `${days * 2}daysAgo`, endDate: `${days + 1}daysAgo`, name: "previous" },
          ],
        },
        {
          dimensions: ["unifiedScreenName"],
          metrics: ["screenPageViews", "activeUsers", "userEngagementDuration"],
          limit: 100,
          ranges,
        },
        {
          dimensions: ["eventName"],
          metrics: ["eventCount", "activeUsers"],
          limit: 100,
          only: { dimension: "eventName", values: Object.keys(APP_FEATURES) },
          ranges,
        },
        { dimensions: ["appVersion"], metrics: ["activeUsers"], limit: 10, ranges },
      ]),
      AdminAppUsageService.userTypes(google, ranges),
    ]);

    const used = new Map((features ?? []).map((r) => [r.dimensions[0], r.metrics]));
    return {
      configured: true,
      days,
      totals: AdminAppUsageService.totals(totals, "current"),
      previous: AdminAppUsageService.totals(totals, "previous"),
      daily: this.everyDay(days, daily ?? []),
      pages: AdminAppUsageService.named(pages ?? []).map(({ dimensions, metrics }) => ({
        name: dimensions[0]!,
        views: metrics[0] ?? 0,
        users: metrics[1] ?? 0,
        seconds: Math.round(metrics[2] ?? 0),
      })),
      features: Object.entries(APP_FEATURES)
        .map(([event, label]) => ({ event, label, count: used.get(event)?.[0] ?? 0, users: used.get(event)?.[1] ?? 0 }))
        .sort((a, b) => b.count - a.count),
      versions: (versions ?? [])
        .filter((r) => r.dimensions[0] && r.dimensions[0] !== "(not set)")
        .map((r) => ({ version: r.dimensions[0]!, users: r.metrics[0] ?? 0 })),
      userTypes,
    };
  }

  /** Google refuses a report on a dimension that isn't registered: the rest of the page still shows. */
  private static async userTypes(
    google: AppUsageReports,
    ranges: { startDate: string; endDate: string }[],
  ): Promise<AppUsage["userTypes"]> {
    try {
      const [rows] = await google.batch([
        { dimensions: ["customUser:user_type"], metrics: ["activeUsers"], limit: 10, ranges },
      ]);
      return (rows ?? [])
        .filter((r) => r.dimensions[0] && r.dimensions[0] !== "(not set)")
        .map((r) => ({ type: r.dimensions[0]!, users: r.metrics[0] ?? 0 }));
    } catch (err) {
      if (err instanceof GoogleApiError && err.problem === "INVALID_REQUEST") return null;
      throw err;
    }
  }

  private static totals(rows: UsageRow[] | undefined, range: string): UsageTotals {
    const m = rows?.find((r) => r.dimensions.at(-1) === range)?.metrics ?? [];
    return { users: m[0] ?? 0, newUsers: m[1] ?? 0, sessions: m[2] ?? 0, seconds: Math.round(m[3] ?? 0) };
  }

  private static named(rows: UsageRow[]): UsageRow[] {
    return rows.filter((r) => !UNNAMED.has(r.dimensions[0] ?? ""));
  }

  /** Google leaves out days without users: they show as 0, not as a gap. Days are India's. */
  private everyDay(days: number, rows: UsageRow[]): AppUsage["daily"] {
    const found = new Map(rows.map((r) => [r.dimensions[0], r.metrics]));
    const india = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
    return Array.from({ length: days }, (_, i) => {
      const date = india.format(new Date(this.now().getTime() - (days - i) * 86_400_000));
      const metrics = found.get(date.replaceAll("-", ""));
      return { date, users: metrics?.[0] ?? 0, sessions: metrics?.[1] ?? 0 };
    });
  }
}
