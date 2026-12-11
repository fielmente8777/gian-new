import type { ReportRow, ReportSpec } from "../../../integrations/google-analytics/google-reports.client.js";

/** What to ask Google, and how its rows become what the dashboard shows. */
interface Report<T> {
  specs: ReportSpec[];
  read(rows: ReportRow[][]): T;
}

const report = <T>(specs: ReportSpec[], read: (rows: ReportRow[][]) => T): Report<T> => ({ specs, read });
const rowsOf = (rows: ReportRow[][], i = 0): ReportRow[] => rows[i] ?? [];
const dim = (row: ReportRow, i = 0): string => row.dimensions[i] ?? "";
const num = (row: ReportRow, i = 0): number => row.metrics[i] ?? 0;
const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();

type EventKind = "whatsapp" | "call" | "form";

const ODD_EVENT_NAMES: Record<string, EventKind> = {
  just_links_2: "whatsapp",
  just_links: "call",
  track_wa_text_main: "whatsapp",
  "6230594134_click": "call",
};

/** Which guest action a website event is: hotels name these events freely. */
export function eventKind(name: string): EventKind | null {
  const clean = name.toLowerCase().trim().replace(/[- ]/g, "_");
  const odd = ODD_EVENT_NAMES[clean];
  if (odd) return odd;
  if (/whatsapp|whastapp|wa_click/.test(clean)) return "whatsapp";
  if (/call|phone|\+91|click_lp/.test(clean)) return "call";
  if (/form|lead|enquiry/.test(clean)) return "form";
  return null;
}

/** The dashboard's Google Analytics reports. Each is ONE call to Google (nexon made up to three). */
export const ANALYTICS_REPORTS = {
  overview: report(
    [
      {
        dimensions: ["date"],
        metrics: [
          "activeUsers",
          "newUsers",
          "sessions",
          "screenPageViews",
          "eventCount",
          "averageSessionDuration",
          "bounceRate",
        ],
        limit: 2000,
        orderBy: "dimension",
      },
    ],
    (rows) => ({
      chartData: rowsOf(rows).map((row) => ({
        date: dim(row).replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"),
        users: num(row, 0),
        newUsers: num(row, 1),
        sessions: num(row, 2),
        pageViews: num(row, 3),
        eventCount: num(row, 4),
        avgSessionDuration: num(row, 5),
        bounceRate: num(row, 6),
      })),
    }),
  ),
  "traffic-sources": report(
    [
      { dimensions: ["sessionDefaultChannelGroup"], metrics: ["sessions", "activeUsers"], limit: 50 },
      { dimensions: ["sessionSource", "sessionMedium"], metrics: ["sessions", "activeUsers"], limit: 20 },
    ],
    (rows) => ({
      channels: rowsOf(rows, 0).map((row) => ({
        channel: dim(row) || "Unassigned",
        sessions: num(row, 0),
        users: num(row, 1),
      })),
      sources: rowsOf(rows, 1).map((row) => ({
        source: dim(row, 0),
        medium: dim(row, 1),
        sessions: num(row, 0),
        users: num(row, 1),
      })),
    }),
  ),
  pages: report(
    [
      {
        dimensions: ["pageTitle", "pagePath", "hostName"],
        metrics: ["screenPageViews", "activeUsers", "bounceRate", "averageSessionDuration"],
        limit: 10,
      },
    ],
    (rows) => ({
      topPages: rowsOf(rows).map((row) => ({
        pageName: dim(row, 0),
        pagePath: dim(row, 1),
        fullUrl: `https://${dim(row, 2)}${dim(row, 1)}`,
        views: num(row, 0),
        users: num(row, 1),
        bounceRate: num(row, 2),
        avgDuration: num(row, 3),
      })),
    }),
  ),
  conversions: report(
    [{ dimensions: ["eventName"], metrics: ["eventCount", "activeUsers", "conversions"], limit: 1000 }],
    (rows) => {
      const all = rowsOf(rows).map((row) => ({
        eventName: dim(row),
        eventCount: num(row, 0),
        users: num(row, 1),
        conversions: num(row, 2),
      }));
      const count = (kind: EventKind) =>
        all.filter((e) => eventKind(e.eventName) === kind).reduce((sum, e) => sum + e.eventCount, 0);
      return {
        events: all.slice(0, 20).map(({ eventName, eventCount, users }) => ({ eventName, eventCount, users })),
        conversions: all
          .filter((e) => e.conversions > 0)
          .sort((a, b) => b.conversions - a.conversions)
          .map(({ eventName, conversions, users }) => ({ eventName, conversions, users })),
        guestActions: { whatsapp: count("whatsapp"), call: count("call"), form: count("form") },
      };
    },
  ),
  devices: report(
    [
      { dimensions: ["deviceCategory"], metrics: ["activeUsers", "sessions"], limit: 10 },
      { dimensions: ["browser"], metrics: ["activeUsers"], limit: 10 },
      { dimensions: ["operatingSystem"], metrics: ["activeUsers"], limit: 10 },
    ],
    (rows) => ({
      devices: rowsOf(rows, 0).map((row) => ({
        name: capitalized(dim(row) || "Unknown"),
        value: num(row, 0),
        sessions: num(row, 1),
      })),
      browsers: rowsOf(rows, 1).map((row) => ({ name: dim(row) || "Unknown", value: num(row) })),
      operatingSystems: rowsOf(rows, 2).map((row) => ({ name: dim(row) || "Unknown", value: num(row) })),
    }),
  ),
  geo: report(
    [
      { dimensions: ["country", "countryId"], metrics: ["activeUsers"], limit: 20 },
      { dimensions: ["country", "city"], metrics: ["activeUsers"], limit: 50 },
    ],
    (rows) => ({
      countries: rowsOf(rows, 0).map((row) => ({ country: dim(row, 0), countryCode: dim(row, 1), users: num(row) })),
      cities: rowsOf(rows, 1).map((row) => ({ country: dim(row, 0), city: dim(row, 1), users: num(row) })),
    }),
  ),
} as const;

export type ReportName = keyof typeof ANALYTICS_REPORTS;
export type ReportResult<N extends ReportName> = ReturnType<(typeof ANALYTICS_REPORTS)[N]["read"]>;
