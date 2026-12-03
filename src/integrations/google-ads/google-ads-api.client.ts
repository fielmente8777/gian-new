import { GoogleAdsApiError } from "./google-ads-api.error.js";

const HOST = "https://googleads.googleapis.com";
const TIMEOUT_MS = 30_000;
/** search answers in pages of up to 10,000 rows; this caps one query at 50,000 rows */
const DEFAULT_MAX_ROWS = 50_000;
/** waits before trying again after "slow down" or a timeout; then the error goes up */
const RETRY_WAITS_MS = [2_000, 6_000];

/** One row of a GAQL answer, as the REST API returns it (camelCase; int64 values are strings). */
export type AdsRow = Record<string, unknown>;

/** Who calls: the access token, and the manager account to go through (login-customer-id). */
export interface AdsCallAuth {
  accessToken: string;
  /** the manager account the sign-in reaches this account through; empty for a direct account */
  loginCustomerId?: string | null;
}

export interface MutateAnswer {
  /** one entry per operation, e.g. { campaignResult: { resourceName: "customers/1/campaigns/2" } } */
  mutateOperationResponses: Record<string, { resourceName?: string } | undefined>[];
}

/** The Google Ads API calls this backend makes. Tests use a fake. */
export interface GoogleAdsApi {
  /** customers/123... the signed-in Google login can open directly */
  accessibleCustomers(accessToken: string): Promise<string[]>;
  /** Every row of a GAQL query (all pages, up to `maxRows`). */
  search(auth: AdsCallAuth, customerId: string, query: string, options?: { maxRows?: number }): Promise<AdsRow[]>;
  /** Several changes in one request: all of them or none. */
  mutate(
    auth: AdsCallAuth,
    customerId: string,
    operations: Record<string, unknown>[],
    options?: { validateOnly?: boolean },
  ): Promise<MutateAnswer>;
}

/**
 * The Google Ads REST API over fetch (no SDK, so nothing to install and nothing hidden): every call
 * has a timeout, "slow down" answers are retried twice with a pause and then reported, and every
 * error becomes a GoogleAdsApiError with a problem code and words people can act on.
 */
export class GoogleAdsApiClient implements GoogleAdsApi {
  constructor(
    private readonly version: string,
    private readonly developerToken: string | null,
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async accessibleCustomers(accessToken: string): Promise<string[]> {
    const body = (await this.call("GET", `/customers:listAccessibleCustomers`, { accessToken })) as {
      resourceNames?: string[];
    } | null;
    return (body?.resourceNames ?? []).map((name) => name.replace("customers/", "")).filter((id) => /^\d+$/.test(id));
  }

  async search(
    auth: AdsCallAuth,
    customerId: string,
    query: string,
    options: { maxRows?: number } = {},
  ): Promise<AdsRow[]> {
    const maxRows = options.maxRows ?? DEFAULT_MAX_ROWS;
    const rows: AdsRow[] = [];
    let pageToken: string | undefined;
    do {
      const body = (await this.call("POST", `/customers/${GoogleAdsApiClient.id(customerId)}/googleAds:search`, auth, {
        query,
        ...(pageToken ? { pageToken } : {}),
      })) as { results?: AdsRow[]; nextPageToken?: string } | null;
      for (const row of body?.results ?? []) {
        if (rows.length >= maxRows) return rows;
        rows.push(row);
      }
      pageToken = body?.nextPageToken || undefined;
    } while (pageToken && rows.length < maxRows);
    return rows;
  }

  async mutate(
    auth: AdsCallAuth,
    customerId: string,
    operations: Record<string, unknown>[],
    options: { validateOnly?: boolean } = {},
  ): Promise<MutateAnswer> {
    const body = (await this.call("POST", `/customers/${GoogleAdsApiClient.id(customerId)}/googleAds:mutate`, auth, {
      mutateOperations: operations,
      ...(options.validateOnly ? { validateOnly: true } : {}),
    })) as Partial<MutateAnswer> | null;
    return { mutateOperationResponses: body?.mutateOperationResponses ?? [] };
  }

  private async call(method: "GET" | "POST", path: string, auth: AdsCallAuth, payload?: unknown): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.once(method, path, auth, payload);
      } catch (err) {
        const wait = RETRY_WAITS_MS[attempt];
        if (!(err instanceof GoogleAdsApiError) || !err.retryable || wait === undefined) throw err;
        await this.sleep(wait);
      }
    }
  }

  private async once(method: "GET" | "POST", path: string, auth: AdsCallAuth, payload?: unknown): Promise<unknown> {
    const headers: Record<string, string> = { authorization: `Bearer ${auth.accessToken}` };
    if (this.developerToken) headers["developer-token"] = this.developerToken;
    if (auth.loginCustomerId) headers["login-customer-id"] = GoogleAdsApiClient.id(auth.loginCustomerId);
    if (payload !== undefined) headers["content-type"] = "application/json";

    let res: Response;
    try {
      res = await fetch(`${HOST}/${this.version}${path}`, {
        method,
        headers,
        ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError"))
        throw GoogleAdsApiError.timeout();
      throw new GoogleAdsApiError(503, "GOOGLE_UNAVAILABLE", err instanceof Error ? err.message : String(err));
    }
    const text = await res.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    if (res.ok) return body;
    throw GoogleAdsApiClient.toError(res.status, body, text);
  }

  /**
   * Google's error answer:
   *   { error: { code, message, status, details: [{ "@type": ".../GoogleAdsFailure",
   *       errors: [{ errorCode: { authorizationError: "USER_PERMISSION_DENIED" }, message }], requestId }] } }
   */
  static toError(status: number, body: unknown, raw = ""): GoogleAdsApiError {
    const error = (body as { error?: { message?: string; status?: string; details?: unknown[] } } | null)?.error;
    const codes: string[] = [];
    const messages: string[] = [];
    let requestId: string | null = null;
    for (const detail of error?.details ?? []) {
      const d = detail as { errors?: { errorCode?: Record<string, string>; message?: string }[]; requestId?: string };
      if (d.requestId) requestId = d.requestId;
      for (const e of d.errors ?? []) {
        codes.push(...Object.values(e.errorCode ?? {}).map(String));
        if (e.message) messages.push(e.message);
      }
    }
    const googleMessage = messages[0] ?? error?.message ?? (raw.slice(0, 300) || `Google Ads answered ${status}`);
    const everything = [error?.status, error?.message, ...codes, ...messages].filter(Boolean).join(" ");
    return new GoogleAdsApiError(
      status,
      GoogleAdsApiError.classify(status, everything || raw),
      googleMessage,
      codes,
      requestId,
    );
  }

  /** "123-456-7890" or "1234567890" -> "1234567890" */
  static id(customerId: string): string {
    return customerId.replace(/-/g, "");
  }
}
