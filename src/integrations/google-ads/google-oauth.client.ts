import { createHash } from "node:crypto";

import { z } from "zod";

import { GoogleAdsApiError } from "./google-ads-api.error.js";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const SCOPES = "https://www.googleapis.com/auth/adwords openid email";
const TIMEOUT_MS = 15_000;
/** Access tokens kept in memory (one per saved sign-in); the oldest goes first. */
const MAX_CACHED_TOKENS = 500;
/** Refresh a minute before Google's expiry. */
const EARLY_MS = 60_000;

const tokenSchema = z.object({
  access_token: z.string(),
  expires_in: z.number().optional(),
  refresh_token: z.string().optional(),
  id_token: z.string().optional(),
});
const idTokenSchema = z.object({ sub: z.string(), email: z.string().optional() });

/** What a finished Google sign-in gives us. */
export interface GoogleSignIn {
  refreshToken: string;
  googleAccountId: string;
  email: string | null;
}

/** Google's OAuth, as Google Ads needs it. Tests use a fake. */
export interface GoogleAdsOAuth {
  /** Google's consent page; `state` comes back unchanged to the redirect URI. */
  consentUrl(state: string): string;
  /** Swaps the code from the redirect for a refresh token and the Google account's id. */
  exchange(code: string): Promise<GoogleSignIn>;
  /** A short-lived access token for a saved refresh token (cached until it nearly expires). */
  accessToken(refreshToken: string): Promise<string>;
  /** Tells Google to forget the sign-in. Never throws: disconnecting must work even if Google is down. */
  revoke(refreshToken: string): Promise<boolean>;
}

/**
 * Google OAuth 2.0 over fetch. `prompt=consent` + `access_type=offline` so Google always returns
 * a refresh token, and `select_account` so the person picks which Gmail to use.
 */
export class GoogleOAuthClient implements GoogleAdsOAuth {
  private readonly cache = new Map<string, { token: string; expiresAt: number }>();

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
    private readonly redirectUri: string,
    /** what the consent page asks for (Google Analytics asks for its own) */
    private readonly scopes: string = SCOPES,
  ) {}

  consentUrl(state: string): string {
    const params = new URLSearchParams({
      client_id: this.clientId,
      redirect_uri: this.redirectUri,
      response_type: "code",
      scope: this.scopes,
      access_type: "offline",
      include_granted_scopes: "true",
      prompt: "select_account consent",
      state,
    });
    return `${AUTH_URL}?${params}`;
  }

  async exchange(code: string): Promise<GoogleSignIn> {
    const body = await this.tokenRequest({
      grant_type: "authorization_code",
      code,
      redirect_uri: this.redirectUri,
    });
    if (!body.refresh_token) {
      // Google sends one only with prompt=consent; without it the sign-in is useless later
      throw new GoogleAdsApiError(
        400,
        "INVALID_REQUEST",
        "Google did not return a refresh token. Try connecting again.",
      );
    }
    if (!body.id_token)
      throw new GoogleAdsApiError(400, "INVALID_REQUEST", "Google did not say which account signed in.");
    // The id token came straight from Google's token endpoint over TLS, so its payload can be
    // read without checking the signature (OpenID Connect Core 3.1.3.7).
    const payload = idTokenSchema.safeParse(GoogleOAuthClient.decodeJwtPayload(body.id_token));
    if (!payload.success)
      throw new GoogleAdsApiError(400, "INVALID_REQUEST", "Google's sign-in answer was not readable.");
    this.remember(body.refresh_token, body.access_token, body.expires_in);
    return { refreshToken: body.refresh_token, googleAccountId: payload.data.sub, email: payload.data.email ?? null };
  }

  async accessToken(refreshToken: string): Promise<string> {
    const key = GoogleOAuthClient.keyOf(refreshToken);
    const cached = this.cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.token;
    const body = await this.tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken });
    this.remember(refreshToken, body.access_token, body.expires_in);
    return body.access_token;
  }

  async revoke(refreshToken: string): Promise<boolean> {
    this.cache.delete(GoogleOAuthClient.keyOf(refreshToken));
    try {
      const res = await fetch(REVOKE_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: refreshToken }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private async tokenRequest(fields: Record<string, string>): Promise<z.infer<typeof tokenSchema>> {
    let res: Response;
    try {
      res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: this.clientId, client_secret: this.clientSecret, ...fields }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError"))
        throw GoogleAdsApiError.timeout();
      throw new GoogleAdsApiError(503, "GOOGLE_UNAVAILABLE", err instanceof Error ? err.message : String(err));
    }
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const parsed = z
        .object({ error: z.string().optional(), error_description: z.string().optional() })
        .safeParse(body);
      const text =
        [parsed.data?.error, parsed.data?.error_description].filter(Boolean).join(": ") ||
        `Google answered ${res.status}`;
      throw new GoogleAdsApiError(res.status, GoogleAdsApiError.classify(res.status, text), text);
    }
    const parsed = tokenSchema.safeParse(body);
    if (!parsed.success)
      throw new GoogleAdsApiError(502, "GOOGLE_UNAVAILABLE", "Google's token answer was not readable");
    return parsed.data;
  }

  private remember(refreshToken: string, token: string, expiresIn = 3600): void {
    if (this.cache.size >= MAX_CACHED_TOKENS) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(GoogleOAuthClient.keyOf(refreshToken), {
      token,
      expiresAt: Date.now() + expiresIn * 1000 - EARLY_MS,
    });
  }

  /** The cache never holds the refresh token itself, only its hash. */
  private static keyOf(refreshToken: string): string {
    return createHash("sha256").update(refreshToken).digest("base64url");
  }

  static decodeJwtPayload(jwt: string): unknown {
    const part = jwt.split(".")[1];
    if (!part) return null;
    try {
      return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    } catch {
      return null;
    }
  }
}
