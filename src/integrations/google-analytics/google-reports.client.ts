import { z } from "zod";

import { GoogleApiError } from "./google-api.error.js";

const DATA_API = "https://analyticsdata.googleapis.com/v1beta";
const ADMIN_API = "https://analyticsadmin.googleapis.com/v1beta";
const SEARCH_API = "https://www.googleapis.com/webmasters/v3";
const TIMEOUT_MS = 20_000;
/** Google lists 200 accounts a page; 10 pages are far more than any sign-in has. */
const MAX_ACCOUNT_PAGES = 10;

const valueSchema = z.object({ value: z.string().default("") });
const reportsSchema = z.object({
  reports: z
    .array(
      z.object({
        rows: z
          .array(
            z.object({
              dimensionValues: z.array(valueSchema).default([]),
              metricValues: z.array(valueSchema).default([]),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});
const accountsSchema = z.object({
  accountSummaries: z
    .array(
      z.object({
        displayName: z.string().default(""),
        propertySummaries: z
          .array(z.object({ property: z.string(), displayName: z.string().default("") }))
          .default([]),
      }),
    )
    .default([]),
  nextPageToken: z.string().optional(),
});
const sitesSchema = z.object({
  siteEntry: z.array(z.object({ siteUrl: z.string(), permissionLevel: z.string().optional() })).default([]),
});
const searchSchema = z.object({
  rows: z
    .array(
      z.object({
        keys: z.array(z.string()),
        clicks: z.number(),
        impressions: z.number(),
        ctr: z.number(),
        position: z.number(),
      }),
    )
    .default([]),
});

export interface DateRange {
  startDate: string;
  endDate: string;
}

export interface ReportSpec {
  dimensions: string[];
  metrics: string[];
  /** most rows to return: the biggest of the first metric first, or by the first dimension */
  limit: number;
  orderBy?: "metric" | "dimension";
}

export interface ReportRow {
  dimensions: string[];
  metrics: number[];
}

export interface AnalyticsProperty {
  propertyId: string;
  name: string;
  account: string;
}

export interface SearchRow {
  keyword: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
}

/** Google Analytics 4 and Search Console, read only. Tests use a fake. */
export interface GoogleReports {
  /** Up to 5 reports of one property in ONE call to Google, answered in the same order. */
  reports(accessToken: string, propertyId: string, range: DateRange, specs: ReportSpec[]): Promise<ReportRow[][]>;
  /** Every Analytics property this Google account can open. */
  properties(accessToken: string): Promise<AnalyticsProperty[]>;
  /** The Search Console sites this Google account may read, e.g. "sc-domain:hotel.com". */
  searchSites(accessToken: string): Promise<string[]>;
  searchQueries(accessToken: string, siteUrl: string, range: DateRange, limit: number): Promise<SearchRow[]>;
}

/** The real one, over fetch: every call has a 20 s limit and every answer is checked with zod. */
export class GoogleReportsClient implements GoogleReports {
  async reports(
    accessToken: string,
    propertyId: string,
    range: DateRange,
    specs: ReportSpec[],
  ): Promise<ReportRow[][]> {
    const url = `${DATA_API}/properties/${encodeURIComponent(propertyId)}:batchRunReports`;
    const { reports } = await this.call(reportsSchema, accessToken, url, {
      requests: specs.map((spec) => ({
        dimensions: spec.dimensions.map((name) => ({ name })),
        metrics: spec.metrics.map((name) => ({ name })),
        dateRanges: [range],
        limit: String(spec.limit),
        orderBys: [
          spec.orderBy === "dimension"
            ? { dimension: { dimensionName: spec.dimensions[0] } }
            : { metric: { metricName: spec.metrics[0] }, desc: true },
        ],
      })),
    });
    return specs.map((_, i) =>
      (reports[i]?.rows ?? []).map((row) => ({
        dimensions: row.dimensionValues.map((v) => v.value),
        metrics: row.metricValues.map((v) => Number(v.value) || 0),
      })),
    );
  }

  async properties(accessToken: string): Promise<AnalyticsProperty[]> {
    const found: AnalyticsProperty[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_ACCOUNT_PAGES; page++) {
      const query = new URLSearchParams({ pageSize: "200", ...(pageToken ? { pageToken } : {}) });
      const body = await this.call(accountsSchema, accessToken, `${ADMIN_API}/accountSummaries?${query}`);
      for (const account of body.accountSummaries) {
        for (const property of account.propertySummaries) {
          found.push({
            propertyId: property.property.split("/").at(-1) ?? "",
            name: property.displayName,
            account: account.displayName,
          });
        }
      }
      pageToken = body.nextPageToken;
      if (!pageToken) break;
    }
    return found;
  }

  async searchSites(accessToken: string): Promise<string[]> {
    const { siteEntry } = await this.call(sitesSchema, accessToken, `${SEARCH_API}/sites`);
    return siteEntry.filter((s) => s.permissionLevel !== "siteUnverifiedUser").map((s) => s.siteUrl);
  }

  async searchQueries(accessToken: string, siteUrl: string, range: DateRange, limit: number): Promise<SearchRow[]> {
    const url = `${SEARCH_API}/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
    const { rows } = await this.call(searchSchema, accessToken, url, {
      ...range,
      dimensions: ["query"],
      rowLimit: limit,
    });
    return rows.map(({ keys, ...numbers }) => ({ keyword: keys[0] ?? "", ...numbers }));
  }

  private async call<S extends z.ZodType>(
    schema: S,
    accessToken: string,
    url: string,
    body?: unknown,
  ): Promise<z.output<S>> {
    let res: Response;
    let answer: unknown;
    try {
      res = await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      answer = await res.json().catch(() => null);
    } catch (err) {
      throw GoogleApiError.from(err);
    }
    if (!res.ok) {
      const reason = (answer as { error?: unknown } | null)?.error ?? "";
      throw GoogleApiError.fromAnswer(res.status, JSON.stringify(reason));
    }
    const parsed = schema.safeParse(answer);
    if (!parsed.success) throw new GoogleApiError("UNAVAILABLE", "Google's answer was not readable");
    return parsed.data;
  }
}
