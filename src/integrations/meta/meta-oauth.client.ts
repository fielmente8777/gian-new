import { z } from "zod";

import { MetaGraphError, type GraphPage } from "./meta-graph.client.js";

const TIMEOUT_MS = 15_000;

/** What the hotel is asked to allow, the same list gian asks for (gian src/constants/metaScopes.ts). */
export const META_LOGIN_SCOPES = [
  "pages_show_list",
  "instagram_basic",
  "instagram_manage_messages",
  // subscribing a page to `messages` (Instagram DMs); Meta refuses it without this
  "pages_messaging",
  "pages_manage_ads",
  "pages_manage_metadata",
  "pages_read_engagement",
  "leads_retrieval",
  "ads_read",
] as const;

/**
 * Still waiting for Meta's App Review: asked only from the accounts in META_REVIEW_NDIDS (the
 * reviewer's test hotel), "*" for everyone once Meta approves them.
 */
export const META_REVIEW_SCOPES = ["read_insights", "instagram_manage_insights", "business_management"] as const;

const tokenSchema = z.object({ access_token: z.string() });
const meSchema = z.object({ id: z.string(), name: z.string().optional(), email: z.string().optional() });
const debugSchema = z.object({
  data: z.object({
    granular_scopes: z
      .array(z.object({ scope: z.string(), target_ids: z.array(z.string()).optional() }))
      .optional(),
  }),
});
const pageSchema = z.object({
  id: z.string(),
  name: z.string(),
  access_token: z.string().optional(),
  category: z.string().optional(),
  picture: z.unknown().optional(),
  instagram_business_account: z
    .object({
      id: z.string(),
      username: z.string().optional(),
      profile_picture_url: z.string().optional(),
      followers_count: z.number().optional(),
    })
    .optional(),
});
const errorSchema = z.object({ error: z.object({ message: z.string().optional(), code: z.number().optional() }).optional() });

export interface MetaAppCredentials {
  appId: string;
  appSecret: string;
  /** e.g. "v24.0" */
  version: string;
}

export interface MetaUser {
  id: string;
  name: string | null;
  email: string | null;
}

/** Meta's side of "Sign in with Meta" and of disconnecting. Tests use a fake. */
export interface MetaLogin {
  /** Meta's consent page for this app; `inReview` also asks for META_REVIEW_SCOPES */
  authUrl(redirectUri: string, state: string, inReview?: boolean): string;
  /** code → long-lived user token (about 60 days) */
  exchangeCode(code: string, redirectUri: string): Promise<string>;
  me(userToken: string): Promise<MetaUser>;
  /** the pages the person ticked in Meta's dialog (empty: they did not choose, so all of theirs) */
  grantedPageIds(userToken: string): Promise<string[]>;
  /** pages with their page tokens and Instagram accounts: the ticked ones, else every page of the user */
  pages(userToken: string, pageIds: string[]): Promise<GraphPage[]>;
  /** stops lead webhooks for the page; resolves false with Meta's reason, never throws */
  unsubscribeLeadgen(pageId: string, pageToken: string): Promise<{ ok: boolean; reason?: string }>;
}

/**
 * "Sign in with Meta" over fetch, the same calls gian's metaAuth makes: code → short-lived →
 * long-lived token, debug_token for the pages ticked in the dialog, then those pages with their
 * page tokens. Every answer is checked with zod.
 */
export class MetaOAuthClient implements MetaLogin {
  constructor(private readonly app: MetaAppCredentials) {}

  private get graph(): string {
    return `https://graph.facebook.com/${this.app.version}`;
  }

  authUrl(redirectUri: string, state: string, inReview = false): string {
    const query = new URLSearchParams({
      client_id: this.app.appId,
      redirect_uri: redirectUri,
      scope: [...META_LOGIN_SCOPES, ...(inReview ? META_REVIEW_SCOPES : [])].join(","),
      response_type: "code",
      state,
      // shows the page picker again, so a hotel can add or remove pages
      auth_type: "rerequest",
    });
    return `https://www.facebook.com/${this.app.version}/dialog/oauth?${query}`;
  }

  async exchangeCode(code: string, redirectUri: string): Promise<string> {
    const short = tokenSchema.parse(
      await this.get("/oauth/access_token", {
        client_id: this.app.appId,
        client_secret: this.app.appSecret,
        redirect_uri: redirectUri,
        code,
      }),
    );
    const long = tokenSchema.parse(
      await this.get("/oauth/access_token", {
        grant_type: "fb_exchange_token",
        client_id: this.app.appId,
        client_secret: this.app.appSecret,
        fb_exchange_token: short.access_token,
      }),
    );
    return long.access_token;
  }

  async me(userToken: string): Promise<MetaUser> {
    const me = meSchema.parse(await this.get("/me", { fields: "id,name,email", access_token: userToken }));
    return { id: me.id, name: me.name ?? null, email: me.email ?? null };
  }

  async grantedPageIds(userToken: string): Promise<string[]> {
    const debug = debugSchema.parse(
      await this.get("/debug_token", {
        input_token: userToken,
        access_token: `${this.app.appId}|${this.app.appSecret}`,
      }),
    );
    const ids = (debug.data.granular_scopes ?? [])
      .filter((s) => s.scope === "pages_show_list")
      .flatMap((s) => s.target_ids ?? []);
    return [...new Set(ids)];
  }

  async pages(userToken: string, pageIds: string[]): Promise<GraphPage[]> {
    const fields =
      "id,name,access_token,category,picture,instagram_business_account{id,username,profile_picture_url,followers_count}";
    const raw: unknown[] = [];
    if (pageIds.length) {
      // one request for up to 50 ids; a page the token can't read is left out
      for (let i = 0; i < pageIds.length; i += 50) {
        const ids = pageIds.slice(i, i + 50).join(",");
        const body = z.record(z.string(), z.unknown()).parse(await this.get("/", { ids, fields, access_token: userToken }));
        raw.push(...Object.values(body));
      }
    } else {
      let next: string | undefined = `${this.graph}/me/accounts?${new URLSearchParams({ fields, limit: "100", access_token: userToken })}`;
      for (let i = 0; next && i < 10; i++) {
        const body = z
          .object({ data: z.array(z.unknown()), paging: z.object({ next: z.string().optional() }).optional() })
          .parse(await this.request(next, { method: "GET" }));
        raw.push(...body.data);
        next = body.paging?.next;
      }
    }
    return raw
      .map((p) => pageSchema.safeParse(p))
      .filter((r) => r.success && r.data.access_token)
      .map((r) => {
        const p = r.data!;
        const ig = p.instagram_business_account;
        return {
          id: p.id,
          name: p.name,
          accessToken: p.access_token as string,
          category: p.category ?? null,
          picture: p.picture ?? null,
          instagram: ig
            ? { igId: ig.id, username: ig.username ?? null, pictureUrl: ig.profile_picture_url ?? null, followers: ig.followers_count ?? null }
            : null,
        };
      });
  }

  async unsubscribeLeadgen(pageId: string, pageToken: string): Promise<{ ok: boolean; reason?: string }> {
    try {
      await this.request(`${this.graph}/${encodeURIComponent(pageId)}/subscribed_apps`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${pageToken}` },
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
  }

  private get(path: string, query: Record<string, string>): Promise<unknown> {
    return this.request(`${this.graph}${path}?${new URLSearchParams(query)}`, { method: "GET" });
  }

  private async request(url: string, init: RequestInit): Promise<unknown> {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const message = errorSchema.safeParse(body).data?.error?.message ?? `Meta answered ${res.status}`;
      throw new MetaGraphError(res.status, message);
    }
    return body;
  }
}
