import { z } from "zod";

import { OpenAiAdsApiError } from "./openai-ads-api.error.js";

const BASE = "https://api.ads.openai.com/v1";
/** for the background sync: patient; waits before trying again after "slow down", a timeout or a 5xx */
const BACKGROUND: OpenAiAdsClientOptions = { timeoutMs: 30_000, retryWaitsMs: [2_000, 6_000] };
/** a longer wait than this is not slept through: the error goes up and the next sync tries again */
const MAX_WAIT_MS = 30_000;
const LIST_PAGE = 500;
const INSIGHTS_PAGE = 2_000;
/** stops a list that never ends (a repeated cursor, an account far bigger than ours) */
const MAX_PAGES = 50;

export type AdsLevel = "campaign" | "ad_group" | "ad";

export interface AdsAccountInfo {
  id: string;
  name: string | null;
  currency: string;
  timezone: string;
  status: string | null;
}

export interface AdsItem {
  id: string;
  name: string | null;
  /** active, paused, archived ... as OpenAI says it */
  status: string | null;
  /** ads only: the headline and where it links */
  title: string | null;
  url: string | null;
}

/** One item on one day. `null`: OpenAI did not give the number (not the same as 0). */
export interface InsightRow {
  id: string;
  date: string;
  name: string | null;
  campaignId: string | null;
  adGroupId: string | null;
  impressions: number | null;
  clicks: number | null;
  spend: number | null;
  conversions: number | null;
  conversionsValue: number | null;
}

export interface InsightQuery {
  level: AdsLevel;
  /** delivery: impressions, clicks, spend; conversions: goal conversions and purchase value */
  report: "delivery" | "conversions";
  /** YYYY-MM-DD in the ad account's timezone, both included */
  start: string;
  end: string;
  timezone: string;
}

/** The OpenAI Ads API calls this backend makes: reads only. Tests use a fake. */
export interface OpenAiAdsApi {
  account(key: string): Promise<AdsAccountInfo>;
  campaigns(key: string): Promise<AdsItem[]>;
  /** OpenAI lists ad groups one campaign at a time */
  adGroups(key: string, campaignId: string): Promise<AdsItem[]>;
  /** every ad of the account; OpenAI does not say which ad group an ad is in (insights do) */
  ads(key: string): Promise<AdsItem[]>;
  insights(key: string, query: InsightQuery): Promise<InsightRow[]>;
}

export interface OpenAiAdsClientOptions {
  timeoutMs: number;
  /** one wait per extra try; empty: one try, for a call someone is waiting for */
  retryWaitsMs: readonly number[];
}

const text = z.string().nullish();
const accountSchema = z.object({
  id: z.string().min(1),
  name: text,
  account_name: text,
  brand_name: text,
  currency_code: text,
  timezone: text,
  status: text,
});
const itemSchema = z.object({
  id: z.string().min(1),
  name: text,
  status: text,
  creative: z.object({ title: text, target_url: text }).nullish(),
});
const listSchema = z.object({
  data: z.array(z.record(z.string(), z.unknown())).default([]),
  has_more: z.boolean().nullish(),
  last_id: text,
});

/** the items an item is in, asked with it so it can be placed */
const PARENTS: Record<AdsLevel, AdsLevel[]> = { campaign: [], ad_group: ["campaign"], ad: ["campaign", "ad_group"] };

/**
 * The OpenAI Ads API (ChatGPT Ads) over fetch: https://developers.openai.com/ads/reference/overview
 *
 * A key belongs to one ad account, so there is no account to choose in a request. This client has
 * GET only: nothing here can change a hotel's campaigns or spend its money, even with a key that may.
 */
export class OpenAiAdsApiClient implements OpenAiAdsApi {
  constructor(
    private readonly options: OpenAiAdsClientOptions = BACKGROUND,
    private readonly fetcher: typeof fetch = fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async account(key: string): Promise<AdsAccountInfo> {
    const a = OpenAiAdsApiClient.read(accountSchema, await this.get(key, "/ad_account"));
    return {
      id: a.id,
      name: a.account_name || a.brand_name || a.name || null,
      currency: (a.currency_code || "USD").toUpperCase(),
      timezone: OpenAiAdsApiClient.zone(a.timezone),
      status: a.status ?? null,
    };
  }

  campaigns(key: string): Promise<AdsItem[]> {
    return this.items(key, "/campaigns");
  }

  adGroups(key: string, campaignId: string): Promise<AdsItem[]> {
    return this.items(key, "/ad_groups", { campaign_id: campaignId });
  }

  ads(key: string): Promise<AdsItem[]> {
    return this.items(key, "/ads");
  }

  async insights(key: string, query: InsightQuery): Promise<InsightRow[]> {
    const params = OpenAiAdsApiClient.insightParams(query);
    const rows = await this.pages(key, "/ad_account/insights", params, INSIGHTS_PAGE);
    return rows
      .map((row) => OpenAiAdsApiClient.insightRow(row, query))
      .filter((row): row is InsightRow => row !== null);
  }

  static insightParams(q: InsightQuery): [string, string][] {
    const own = q.level;
    const fields =
      q.report === "delivery"
        ? [
            "metadata.readable_time",
            ...PARENTS[own].map((parent) => `${parent}.id`),
            `${own}.id`,
            `${own}.name`,
            `${own}.impressions`,
            `${own}.clicks`,
            `${own}.spend`,
          ]
        : ["readable_time", `${own}_id`, "conversions", "order_created_attributed_sales"];
    return [
      ["aggregation_level", q.level],
      ["time_granularity", "daily"],
      ["time_ranges[]", JSON.stringify({ type: "date_range", since: q.start, until: q.end, timezone: q.timezone })],
      ...fields.map((f): [string, string] => ["fields[]", f]),
    ];
  }

  /** OpenAI answers with flat keys: campaign.id -> campaign_id, campaign.clicks -> clicks. */
  static insightRow(row: Record<string, unknown>, q: InsightQuery): InsightRow | null {
    const own = q.level;
    const str = (value: unknown) => (typeof value === "string" && value ? value : null);
    const num = (name: string) => {
      const value = row[name] ?? row[`${own}_${name}`];
      if (value === null || value === undefined || value === "") return null;
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    };
    const id = str(row[`${own}_id`]);
    const date = OpenAiAdsApiClient.day(row, q.timezone);
    // a row of another day would be saved outside the dates being replaced
    if (!id || !date || date < q.start || date > q.end) return null;
    return {
      id,
      date,
      name: str(row[`${own}_name`]),
      campaignId: q.level === "campaign" ? id : str(row.campaign_id),
      adGroupId: q.level === "ad_group" ? id : str(row.ad_group_id),
      impressions: num("impressions"),
      clicks: num("clicks"),
      spend: num("spend"),
      conversions: num("conversions"),
      conversionsValue: num("order_created_attributed_sales"),
    };
  }

  /** The day a row is about: its start (Unix seconds) read in the account's timezone. */
  private static day(row: Record<string, unknown>, timezone: string): string | null {
    const start = Number(row.start_time);
    if (Number.isFinite(start) && start > 0) return OpenAiAdsApiClient.dayOf(new Date(start * 1000), timezone);
    return /^\d{4}-\d{2}-\d{2}/.exec(String(row.readable_time ?? ""))?.[0] ?? null;
  }

  /** "YYYY-MM-DD" of a moment in a timezone */
  static dayOf(at: Date, timezone: string): string {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(at);
  }

  /** the name as OpenAI gives it, when this runtime knows it */
  private static zone(value: string | null | undefined): string {
    if (!value) return "UTC";
    try {
      new Intl.DateTimeFormat("en-CA", { timeZone: value });
      return value;
    } catch {
      return "UTC";
    }
  }

  private async items(key: string, path: string, params: Record<string, string> = {}): Promise<AdsItem[]> {
    const rows = await this.pages(key, path, Object.entries(params), LIST_PAGE);
    return rows.map((row) => {
      const item = OpenAiAdsApiClient.read(itemSchema, row);
      return {
        id: item.id,
        name: item.name ?? null,
        status: item.status?.toLowerCase() ?? null,
        title: item.creative?.title ?? null,
        url: item.creative?.target_url ?? null,
      };
    });
  }

  private async pages(key: string, path: string, params: [string, string][], limit: number) {
    const rows: Record<string, unknown>[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query: [string, string][] = [
        ...params,
        ["limit", String(limit)],
        ...(after ? [["after", after] as [string, string]] : []),
      ];
      const body = OpenAiAdsApiClient.read(listSchema, await this.get(key, path, query));
      rows.push(...body.data);
      if (!body.has_more) return rows;
      // more to come but no way to ask for it: half a report must not pass for a whole one
      if (!body.last_id || body.last_id === after) break;
      after = body.last_id;
    }
    throw new OpenAiAdsApiError(200, "UNKNOWN", "the list did not end");
  }

  private async get(key: string, path: string, params: [string, string][] = []): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(key, path, params);
      } catch (err) {
        const planned = this.options.retryWaitsMs[attempt];
        if (!(err instanceof OpenAiAdsApiError) || !err.retryable || planned === undefined) throw err;
        const wait = Math.max(planned, err.retryAfterMs ?? 0);
        if (wait > MAX_WAIT_MS) throw err;
        await this.sleep(wait);
      }
    }
  }

  private async once(key: string, path: string, params: [string, string][]): Promise<unknown> {
    const query = params.length ? `?${new URLSearchParams(params).toString()}` : "";
    let res: Response;
    let body: string;
    try {
      res = await this.fetcher(`${BASE}${path}${query}`, {
        headers: { authorization: `Bearer ${key}`, accept: "application/json" },
        // the key must never follow a redirect to another host
        redirect: "error",
        signal: AbortSignal.timeout(this.options.timeoutMs),
      });
      body = await res.text();
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") throw new OpenAiAdsApiError(504, "TIMEOUT");
      throw new OpenAiAdsApiError(503, "UNAVAILABLE", err instanceof Error ? err.message : String(err));
    }
    let json: unknown = null;
    try {
      json = body ? JSON.parse(body) : null;
    } catch {
      if (res.ok) throw new OpenAiAdsApiError(502, "UNAVAILABLE", "the answer was not JSON");
    }
    if (res.ok) return json;
    const said = (json as { error?: { message?: unknown } | string } | null)?.error;
    const message = typeof said === "string" ? said : typeof said?.message === "string" ? said.message : "";
    const seconds = Number(res.headers.get("retry-after"));
    throw new OpenAiAdsApiError(
      res.status,
      OpenAiAdsApiError.classify(res.status),
      message,
      Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null,
    );
  }

  private static read<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
    const result = schema.safeParse(value);
    if (!result.success) throw new OpenAiAdsApiError(502, "UNKNOWN", "an answer in a form we don't know");
    return result.data;
  }
}
