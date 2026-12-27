import { errors, jwtVerify, SignJWT } from "jose";

import type { MetaLogin } from "../../../integrations/meta/meta-oauth.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { MetaPagesPort } from "../../meta-pages/index.js";
import type { IntegrationRecordsStore, PropertyRef } from "../types/integrations.types.js";

/** a sign-in the hotel starts itself; a link staff send to a hotel lasts longer */
const HOTEL_STATE_TTL = "20m";
const LINK_STATE_TTL = "3d";
const AUDIENCE = "meta-sign-in";

export interface MetaConnectSettings {
  /** the full callback URL registered with Meta: <PUBLIC_URL>/api/v1/meta/oauth/callback */
  redirectUri: string;
  /** the hotel dashboard's origin */
  dashboardUrl: string;
  stateSecret: string;
  /** accounts asked for the permissions still in Meta's App Review; "*" = everyone */
  reviewNdids?: readonly string[];
}

interface StateClaims {
  ndid: string;
  hid: string;
  by: string;
}

/** Outcomes the dashboard reads from ?meta= after the sign-in. */
export type MetaConnectOutcome = "connected" | "cancelled" | "expired" | "no_pages" | "failed";

/**
 * "Sign in with Meta" for a property, run here instead of gian once the Meta app's redirect URI
 * points here (META_LOGIN_HERE). The state is a short-lived signed token naming the property, so
 * the callback needs no session. Pages are saved with the same rules gian's fixed callback uses
 * (MetaPageOwnership.signInPlan): the hotel's pages are linked to it, pages another client already
 * receives leads from stay theirs, nothing already in the document is dropped.
 */
export class MetaConnectService {
  private readonly key: Uint8Array;

  constructor(
    private readonly login: MetaLogin,
    private readonly metaPages: MetaPagesPort,
    private readonly records: IntegrationRecordsStore,
    private readonly settings: MetaConnectSettings,
    private readonly logger: Logger,
  ) {
    this.key = new TextEncoder().encode(settings.stateSecret);
  }

  /** Meta's consent page for this property. `link`: a link staff send to the hotel (lasts 3 days). */
  async start(property: PropertyRef, by: string, link = false): Promise<string> {
    const state = await new SignJWT({ ndid: property.ndid, hid: property.hid, by } satisfies StateClaims)
      .setProtectedHeader({ alg: "HS256" })
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(link ? LINK_STATE_TTL : HOTEL_STATE_TTL)
      .sign(this.key);
    return this.login.authUrl(this.settings.redirectUri, state, this.inReview(property.ndid));
  }

  private inReview(ndid: string): boolean {
    const accounts = this.settings.reviewNdids ?? [];
    return accounts.includes("*") || accounts.includes(ndid);
  }

  /** Meta sends the browser here. Always answers a dashboard URL to redirect to, never an error page. */
  async callback(query: { code?: string; state?: string; error?: string }): Promise<string> {
    const claims = await this.claims(query.state);
    if (!claims) return this.back(null, "expired");
    const property = { ndid: claims.ndid, hid: claims.hid };
    if (query.error || !query.code) return this.back(property, "cancelled");

    try {
      const token = await this.login.exchangeCode(query.code, this.settings.redirectUri);
      const [account, granted] = await Promise.all([this.login.me(token), this.login.grantedPageIds(token)]);
      const pages = await this.login.pages(token, granted);
      if (!pages.length) return this.back(property, "no_pages");

      const result = await this.metaPages.saveSignIn(property, { account, userToken: token, pages });
      if (result.linked.length) await this.records.setFlags(property, { meta: true });
      for (const failed of result.subscribeFailed) {
        this.logger.warn({ pageId: failed.pageId, reason: failed.reason }, "meta sign-in: lead webhook not subscribed");
      }
      return this.back(property, "connected", {
        linked: String(result.linked.length),
        kept: String(result.keptWithOthers.length),
        unlinked: String(result.unlinked.length),
      });
    } catch (err) {
      this.logger.error({ err, ndid: property.ndid, hid: property.hid }, "meta sign-in failed");
      return this.back(property, "failed");
    }
  }

  private async claims(state: string | undefined): Promise<StateClaims | null> {
    if (!state) return null;
    try {
      const { payload } = await jwtVerify(state, this.key, { algorithms: ["HS256"], audience: AUDIENCE });
      const { ndid, hid, by } = payload as Partial<StateClaims>;
      return typeof ndid === "string" && typeof hid === "string" ? { ndid, hid, by: String(by ?? "") } : null;
    } catch (err) {
      if (err instanceof errors.JOSEError) return null;
      throw err;
    }
  }

  private back(property: PropertyRef | null, outcome: MetaConnectOutcome, extra: Record<string, string> = {}): string {
    const base = this.settings.dashboardUrl.replace(/\/+$/, "");
    const query = new URLSearchParams({ meta: outcome, ...extra }).toString();
    // the dashboard opens the property in the path; without one it lands on its home page
    return property ? `${base}/dashboard/client/${encodeURIComponent(property.hid)}/integration/meta-lead-ads?${query}` : `${base}/?${query}`;
  }
}
