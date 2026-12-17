import { JWT } from "google-auth-library";
import { z } from "zod";

import type { ServiceAccountKey } from "./app-usage.config.js";
import { GoogleApiError } from "./google-api.error.js";

const DATA_API = "https://analyticsdata.googleapis.com/v1beta";
const TIMEOUT_MS = 20_000;

const valueSchema = z.object({ value: z.string().default("") });
const reportSchema = z.object({
  rows: z
    .array(
      z.object({
        dimensionValues: z.array(valueSchema).default([]),
        metricValues: z.array(valueSchema).default([]),
      }),
    )
    .default([]),
});
const batchSchema = z.object({ reports: z.array(reportSchema).default([]) });

export interface UsageSpec {
  dimensions?: string[];
  metrics: string[];
  limit: number;
  /** only these values of a dimension */
  only?: { dimension: string; values: string[] };
  /** "NdaysAgo" / "yesterday"; a named range comes back as the row's last dimension. Not for live reports. */
  ranges?: { startDate: string; endDate: string; name?: string }[];
}

export interface UsageRow {
  dimensions: string[];
  metrics: number[];
}

/** Reports of Eazotel's own mobile app. Tests use a fake. */
export interface AppUsageReports {
  /** up to 5 reports in one call, answered in the same order */
  batch(specs: UsageSpec[]): Promise<UsageRow[][]>;
  /** the last 30 minutes */
  live(spec: UsageSpec): Promise<UsageRow[]>;
}

/** Google Analytics Data API with a service account, read only: one property, phones only (no web). */
export class AppUsageClient implements AppUsageReports {
  private readonly auth: JWT;
  private readonly property: string;

  constructor(propertyId: string, key: ServiceAccountKey) {
    this.property = `${DATA_API}/properties/${propertyId}`;
    this.auth = new JWT({
      email: key.client_email,
      key: key.private_key,
      scopes: ["https://www.googleapis.com/auth/analytics.readonly"],
      transporterOptions: { timeout: TIMEOUT_MS },
    });
  }

  async batch(specs: UsageSpec[]): Promise<UsageRow[][]> {
    const { reports } = await this.call(batchSchema, "batchRunReports", {
      requests: specs.map((s) => AppUsageClient.request(s)),
    });
    return specs.map((_, i) => AppUsageClient.rows(reports[i]));
  }

  async live(spec: UsageSpec): Promise<UsageRow[]> {
    return AppUsageClient.rows(await this.call(reportSchema, "runRealtimeReport", AppUsageClient.request(spec)));
  }

  private static request({ dimensions = [], metrics, limit, only, ranges }: UsageSpec) {
    const inList = (fieldName: string, values: string[]) => ({ filter: { fieldName, inListFilter: { values } } });
    return {
      dimensions: dimensions.map((name) => ({ name })),
      metrics: metrics.map((name) => ({ name })),
      ...(ranges ? { dateRanges: ranges } : {}),
      dimensionFilter: {
        andGroup: {
          expressions: [inList("platform", ["Android", "iOS"]), ...(only ? [inList(only.dimension, only.values)] : [])],
        },
      },
      orderBys: [{ metric: { metricName: metrics[0] }, desc: true }],
      limit: String(limit),
    };
  }

  private static rows(report: z.output<typeof reportSchema> | undefined): UsageRow[] {
    return (report?.rows ?? []).map((row) => ({
      dimensions: row.dimensionValues.map((v) => v.value),
      metrics: row.metricValues.map((v) => Number(v.value) || 0),
    }));
  }

  private async call<S extends z.ZodType>(schema: S, method: string, body: unknown): Promise<z.output<S>> {
    let res: Response;
    let answer: unknown;
    try {
      const { token } = await this.auth.getAccessToken();
      res = await fetch(`${this.property}:${method}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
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
