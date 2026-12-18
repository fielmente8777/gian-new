import { ServiceUnavailableError } from "../../shared/errors/http-errors.js";

const COSTS_URL = "https://api.openai.com/v1/organization/costs";
const USAGE_URL = "https://api.openai.com/v1/organization/usage/completions";
const PROJECTS_URL = "https://api.openai.com/v1/organization/projects";
/** most daily buckets the Usage API returns per page */
const USAGE_PAGE_LIMIT = 31;
const TIMEOUT_MS = 15_000;
const ATTEMPTS = 3;
const MAX_WAIT_MS = 10_000;
/** most daily buckets OpenAI returns per page */
const PAGE_LIMIT = 180;

/** One cost line: one UTC day, one line item (model / feature), one project. */
export interface OpenAiCostRow {
  /** unix seconds, start of the day bucket */
  startTime: number;
  endTime: number;
  lineItem: string;
  projectId: string | null;
  amountUsd: number;
}

/** Completions usage of one UTC day, one model, one API key, one project (Usage API). */
export interface OpenAiUsageRow {
  startTime: number;
  model: string | null;
  apiKeyId: string | null;
  projectId: string | null;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
}

export interface OpenAiProject {
  id: string;
  name: string;
  status: string;
}

/** One API key of a project. OpenAI only ever shows its masked value. */
export interface OpenAiApiKey {
  id: string;
  name: string;
  redactedValue: string;
  projectId: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  owner: string | null;
}

interface CostsPage {
  data?: { start_time: number; end_time: number; results?: Record<string, unknown>[] }[];
  has_more?: boolean;
  next_page?: string | null;
}

/** OpenAI's plain lists (projects, API keys): cursor = the last id. */
interface ListPage {
  data?: Record<string, unknown>[];
  has_more?: boolean;
  last_id?: string | null;
}

/**
 * OpenAI could not be read. `upstreamStatus` is OpenAI's HTTP status (null when it never
 * answered). The message never carries the key or OpenAI's response body.
 */
export class OpenAiAdminApiError extends ServiceUnavailableError {
  constructor(
    readonly upstreamStatus: number | null,
    code = "OPENAI_ADMIN_API_FAILED",
    message = "OpenAI's cost data is not available right now",
  ) {
    super(message, { code });
  }
}

/**
 * Reads the organization's costs from OpenAI's Costs API (GET /v1/organization/costs), which
 * needs an Admin key (sk-admin-…), not a normal project key. OpenAI has no endpoint for the
 * prepaid balance itself, so the ai-credits module works the balance out as top-ups recorded
 * by staff minus these costs.
 *
 * Why a class: the key and the fetch function are given once (tests pass a fake fetch), and
 * the paging, retry and error rules live in one place.
 *   - follows every `next_page` cursor until `has_more` is false
 *   - retries 429 and 5xx up to 3 times, waiting Retry-After (capped at 10 s) or 250 ms, 500 ms
 *   - every request times out after 15 s
 *   - any amount not in USD stops the read: dropping it would make spend look smaller
 */
export class OpenAiAdminClient {
  constructor(
    private readonly key: string,
    private readonly request: typeof fetch = fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Cost lines between two unix times (seconds): start included, end excluded. */
  async costs(startTime: number, endTime: number): Promise<OpenAiCostRow[]> {
    const rows: OpenAiCostRow[] = [];
    let cursor: string | null = null;
    do {
      const page = await this.fetchPage(this.costsUrl(startTime, endTime, cursor));
      for (const bucket of page.data ?? []) {
        for (const item of bucket.results ?? []) rows.push(OpenAiAdminClient.row(bucket, item));
      }
      cursor = page.has_more ? (page.next_page ?? null) : null;
      if (page.has_more && !cursor) throw new OpenAiAdminApiError(null, "OPENAI_COSTS_CURSOR_MISSING");
    } while (cursor);
    return rows;
  }

  /**
   * Completions usage by day, model, API key and project (GET /v1/organization/usage/completions).
   * Same admin key, paging and retry rules as costs.
   */
  async usage(startTime: number, endTime: number): Promise<OpenAiUsageRow[]> {
    const rows: OpenAiUsageRow[] = [];
    let cursor: string | null = null;
    do {
      const url = new URL(USAGE_URL);
      url.searchParams.set("start_time", String(startTime));
      url.searchParams.set("end_time", String(endTime));
      url.searchParams.set("bucket_width", "1d");
      url.searchParams.set("limit", String(USAGE_PAGE_LIMIT));
      for (const g of ["model", "api_key_id", "project_id"]) url.searchParams.append("group_by", g);
      if (cursor) url.searchParams.set("page", cursor);
      const page = await this.fetchPage(url);
      for (const bucket of page.data ?? []) {
        for (const item of bucket.results ?? []) {
          const n = (key: string) => (Number.isFinite(Number(item[key])) ? Number(item[key]) : 0);
          const s = (key: string) => (typeof item[key] === "string" && item[key] ? (item[key] as string) : null);
          rows.push({
            startTime: bucket.start_time,
            model: s("model"),
            apiKeyId: s("api_key_id"),
            projectId: s("project_id"),
            requests: n("num_model_requests"),
            inputTokens: n("input_tokens"),
            outputTokens: n("output_tokens"),
            cachedTokens: n("input_cached_tokens"),
          });
        }
      }
      cursor = page.has_more ? (page.next_page ?? null) : null;
    } while (cursor);
    return rows;
  }

  /** The organization's projects (GET /v1/organization/projects), archived ones too. */
  async projects(): Promise<OpenAiProject[]> {
    const out: OpenAiProject[] = [];
    let after: string | null = null;
    do {
      const url = new URL(PROJECTS_URL);
      url.searchParams.set("limit", "100");
      url.searchParams.set("include_archived", "true");
      if (after) url.searchParams.set("after", after);
      const page = (await this.fetchPage(url)) as unknown as ListPage;
      for (const p of page.data ?? []) {
        if (typeof p.id === "string") out.push({ id: p.id, name: String(p.name ?? p.id), status: String(p.status ?? "active") });
      }
      after = page.has_more ? (page.last_id ?? null) : null;
    } while (after);
    return out;
  }

  /** A project's API keys (GET /v1/organization/projects/{id}/api_keys): names and masked values only. */
  async apiKeys(projectId: string): Promise<OpenAiApiKey[]> {
    const out: OpenAiApiKey[] = [];
    let after: string | null = null;
    do {
      const url = new URL(`${PROJECTS_URL}/${encodeURIComponent(projectId)}/api_keys`);
      url.searchParams.set("limit", "100");
      if (after) url.searchParams.set("after", after);
      const page = (await this.fetchPage(url)) as unknown as ListPage;
      for (const k of page.data ?? []) {
        if (typeof k.id !== "string") continue;
        const owner = k.owner as { user?: { email?: string; name?: string }; service_account?: { name?: string } } | undefined;
        out.push({
          id: k.id,
          name: String(k.name ?? k.id),
          redactedValue: String(k.redacted_value ?? ""),
          projectId,
          createdAt: new Date(Number(k.created_at ?? 0) * 1000),
          lastUsedAt: k.last_used_at ? new Date(Number(k.last_used_at) * 1000) : null,
          owner: owner?.user?.email ?? owner?.user?.name ?? owner?.service_account?.name ?? null,
        });
      }
      after = page.has_more ? (page.last_id ?? null) : null;
    } while (after);
    return out;
  }

  private costsUrl(startTime: number, endTime: number, cursor: string | null): URL {
    const url = new URL(COSTS_URL);
    url.searchParams.set("start_time", String(startTime));
    url.searchParams.set("end_time", String(endTime));
    url.searchParams.set("bucket_width", "1d");
    url.searchParams.set("limit", String(PAGE_LIMIT));
    url.searchParams.append("group_by", "line_item");
    url.searchParams.append("group_by", "project_id");
    if (cursor) url.searchParams.set("page", cursor);
    return url;
  }

  private async fetchPage(url: URL): Promise<CostsPage> {
    let lastStatus: number | null = null;
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      let response: Response;
      try {
        response = await this.request(url, {
          headers: { Authorization: `Bearer ${this.key}` },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        // network error or timeout
        lastStatus = null;
        if (attempt < ATTEMPTS) await this.sleep(OpenAiAdminClient.backoff(attempt));
        continue;
      }
      if (response.ok) {
        try {
          return (await response.json()) as CostsPage;
        } catch {
          throw new OpenAiAdminApiError(response.status, "OPENAI_COSTS_UNREADABLE");
        }
      }
      lastStatus = response.status;
      // 401/403 (wrong or non-admin key), 400 (bad query): retrying won't help
      if (response.status !== 429 && response.status < 500) {
        throw new OpenAiAdminApiError(response.status, OpenAiAdminClient.codeFor(response.status));
      }
      if (attempt < ATTEMPTS) await this.sleep(OpenAiAdminClient.retryAfter(response, attempt));
    }
    throw new OpenAiAdminApiError(lastStatus);
  }

  private static row(bucket: { start_time: number; end_time: number }, item: Record<string, unknown>): OpenAiCostRow {
    const amount = item.amount as { value?: unknown; currency?: unknown } | undefined;
    const currency = typeof amount?.currency === "string" ? amount.currency.toLowerCase() : "usd";
    if (currency !== "usd") {
      throw new OpenAiAdminApiError(null, "OPENAI_COST_CURRENCY_UNSUPPORTED", `OpenAI reported a cost in ${currency}`);
    }
    const value = Number(amount?.value ?? 0);
    return {
      startTime: bucket.start_time,
      endTime: bucket.end_time,
      lineItem: typeof item.line_item === "string" && item.line_item ? item.line_item : "unknown",
      projectId: typeof item.project_id === "string" && item.project_id ? item.project_id : null,
      amountUsd: Number.isFinite(value) ? value : 0,
    };
  }

  private static codeFor(status: number): string {
    return status === 401 || status === 403 ? "OPENAI_ADMIN_KEY_REJECTED" : "OPENAI_ADMIN_API_FAILED";
  }

  private static backoff(attempt: number): number {
    return 250 * 2 ** (attempt - 1);
  }

  /** Retry-After in seconds or as a date; otherwise the normal backoff. */
  private static retryAfter(response: Response, attempt: number): number {
    const header = response.headers.get("retry-after");
    if (!header) return OpenAiAdminClient.backoff(attempt);
    const seconds = Number(header);
    const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
    return Math.min(Math.max(Number.isFinite(ms) ? ms : 0, 0), MAX_WAIT_MS);
  }
}
