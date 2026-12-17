import type { GianAi } from "../../../integrations/gian/gian-ai.client.js";
import { GoogleApiError, type GoogleProblem } from "../../../integrations/google-analytics/google-api.error.js";
import type { GoogleAdsOAuth } from "../../../integrations/google-ads/google-oauth.client.js";
import type { GoogleBusinessApi } from "../../../integrations/google-business/google-business.client.js";
import { AppError } from "../../../shared/errors/app-error.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { SecretBox } from "../../../shared/utils/secret-box.js";
import type { AuthContext } from "../../auth/index.js";
import {
  GoogleBusinessNotConfiguredError,
  GoogleBusinessNotConnectedError,
  LocationNotFoundError,
  ReviewAlreadyRepliedError,
  ReviewNotFoundError,
  SeoAccessDeniedError,
  SyncTooSoonError,
} from "../errors/google-business.errors.js";
import type {
  AutopilotSettings,
  GoogleBusinessStore,
  LocationRecord,
  ReviewFilter,
  ReviewPageResult,
} from "../types/google-business.types.js";

/** Everything that talks to Google. null until the server has the GOOGLE_BUSINESS_* settings. */
export interface GoogleBusinessKit {
  oauth: GoogleAdsOAuth;
  api: GoogleBusinessApi;
  box: SecretBox;
}

/** a sign-in must come back from Google within this time */
const STATE_TTL_MS = 15 * 60_000;
/** a sync reads Google again only after this pause (per client, per listing) */
const SYNC_COOLDOWN_MS = 60_000;
/** cooldown entries kept in memory */
const MAX_COOLDOWNS = 2_000;
const SEO_PERMISSION = "seoManager";

type FailReason = "cancelled" | "expired" | "failed";

export interface SignInResult {
  origin: string;
  message:
    | { type: "GOOGLE_BUSINESS_CONNECTED"; email: string | null }
    | { type: "GOOGLE_BUSINESS_FAILED"; reason: FailReason };
}

/** Google's problems in this product's words (never a 401: the dashboard would sign the person out). */
const PROBLEMS: Record<GoogleProblem, { status: number; code: string; message: string }> = {
  SIGN_IN_EXPIRED: {
    status: 409,
    code: "GOOGLE_SIGN_IN_EXPIRED",
    message: "The Google sign-in has expired. Connect Google Business Profile again.",
  },
  NO_ACCESS: {
    status: 409,
    code: "GOOGLE_NO_ACCESS",
    message: "The connected Google account can't manage this listing.",
  },
  API_DISABLED: {
    status: 503,
    code: "GOOGLE_API_DISABLED",
    message: "Google hasn't enabled the Business Profile APIs for Eazotel's Google project yet.",
  },
  RATE_LIMITED: {
    status: 429,
    code: "GOOGLE_RATE_LIMITED",
    message: "Google is asking us to slow down. Try again in a few minutes.",
  },
  INVALID_REQUEST: { status: 422, code: "GOOGLE_REFUSED", message: "Google refused the request." },
  UNAVAILABLE: {
    status: 503,
    code: "GOOGLE_UNAVAILABLE",
    message: "Google did not answer. Try again in a few minutes.",
  },
};

export function googleProblem(err: unknown): AppError {
  if (err instanceof AppError) return err;
  const g = GoogleApiError.from(err);
  const p = PROBLEMS[g.problem];
  return new AppError(p.status, p.code, p.message, { cause: g });
}

/**
 * A client's Google Business Profile: connect Google, read the listings and their reviews, reply
 * (the AI writes a draft through gian, which charges the AI credits; a person posts it), and the
 * auto-reply settings. Was gian's /api/v1/seo/*.
 *
 * Business Profile is per client (ndid), not per property: one Google sign-in usually manages all
 * the client's listings. Owners and members with SEO access may use it.
 */
export class GoogleBusinessService {
  private readonly cooldowns = new Map<string, number>();

  constructor(
    private readonly kit: GoogleBusinessKit | null,
    private readonly store: GoogleBusinessStore,
    private readonly ai: GianAi,
    private readonly dashboard: { origin: string; allowed: readonly string[] },
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get configured(): boolean {
    return this.kit !== null;
  }

  // ── connecting ────────────────────────────────────────────────────────────

  async start(ctx: AuthContext, origin: string | undefined): Promise<{ url: string }> {
    GoogleBusinessService.check(ctx);
    const { oauth } = this.require();
    const back = origin && this.dashboard.allowed.includes(origin) ? origin : this.dashboard.origin;
    const state = await this.store.startConnect({ ndid: ctx.ndid, userId: ctx.userId, origin: back }, STATE_TTL_MS);
    return { url: oauth.consentUrl(state) };
  }

  /** Google's redirect. Also reads the listings, so the hotel sees them right away. */
  async callback({ code, state, error }: { code?: string; state?: string; error?: string }): Promise<SignInResult> {
    const session = state ? await this.store.takeConnect(state) : null;
    if (!session) return GoogleBusinessService.failed(this.dashboard.origin, "expired");
    if (error || !code) return GoogleBusinessService.failed(session.origin, "cancelled");
    try {
      const { oauth, box } = this.require();
      const signIn = await oauth.exchange(code);
      await this.store.saveLogin(session.ndid, {
        googleAccountId: signIn.googleAccountId,
        googleEmail: signIn.email,
        sealedToken: box.seal(signIn.refreshToken),
      });
      try {
        await this.syncLogin(session.ndid, signIn.googleAccountId);
      } catch (err) {
        // connected either way; the Sync button tries again
        this.logger.warn(
          { ndid: session.ndid, err: (err as Error).message },
          "google business: first listing sync failed",
        );
      }
      return { origin: session.origin, message: { type: "GOOGLE_BUSINESS_CONNECTED", email: signIn.email } };
    } catch (err) {
      this.logger.warn({ ndid: session.ndid, err: (err as Error).message }, "google business: sign-in failed");
      return GoogleBusinessService.failed(session.origin, "failed");
    }
  }

  /** The Google accounts the client signed in with. */
  async connections(ctx: AuthContext): Promise<{ googleAccountId: string; googleEmail: string | null }[]> {
    GoogleBusinessService.check(ctx);
    return (await this.store.logins(ctx.ndid)).map(({ googleAccountId, googleEmail }) => ({
      googleAccountId,
      googleEmail,
    }));
  }

  /** Forgets one Google sign-in and what was read with it; Google is told to forget it too. */
  async disconnect(ctx: AuthContext, googleAccountId: string): Promise<void> {
    GoogleBusinessService.check(ctx);
    const sealed = await this.store.removeLogin(ctx.ndid, googleAccountId);
    if (sealed && this.kit) {
      try {
        await this.kit.oauth.revoke(this.kit.box.open(sealed));
      } catch {
        // already revoked, or a damaged value: the data is gone either way
      }
    }
  }

  // ── listings ──────────────────────────────────────────────────────────────

  async locations(ctx: AuthContext): Promise<LocationRecord[]> {
    GoogleBusinessService.check(ctx);
    return this.store.locations(ctx.ndid);
  }

  /** Reads the listings of every Google sign-in of the client again, one sign-in at a time. */
  async syncLocations(ctx: AuthContext): Promise<{ totalLocations: number; failed: number }> {
    GoogleBusinessService.check(ctx);
    this.require();
    this.cooldown(`locations:${ctx.ndid}`);
    const logins = await this.store.logins(ctx.ndid);
    if (!logins.length) throw new GoogleBusinessNotConnectedError();
    let totalLocations = 0;
    let failed = 0;
    let lastError: AppError | null = null;
    for (const login of logins) {
      try {
        totalLocations += await this.syncLogin(ctx.ndid, login.googleAccountId);
      } catch (err) {
        failed++;
        lastError = googleProblem(err);
        this.logger.warn(
          { ndid: ctx.ndid, code: lastError.code },
          "google business: listing sync failed for one sign-in",
        );
      }
    }
    if (failed === logins.length && lastError) throw lastError;
    return { totalLocations, failed };
  }

  // ── reviews ───────────────────────────────────────────────────────────────

  async syncReviews(
    ctx: AuthContext,
    locationId: string,
  ): Promise<{ synced: number; totalReviewCount: number | null; averageRating: number | null }> {
    GoogleBusinessService.check(ctx);
    const location = await this.location(ctx, locationId);
    this.cooldown(`reviews:${ctx.ndid}:${locationId}`);
    return this.syncLocationReviews(location);
  }

  /** Reads the listing's reviews from Google and saves them (used by the autopilot too). */
  async syncLocationReviews(location: LocationRecord, maxPages?: number) {
    const page = await this.use(location.ndid, location.googleAccountId, (api, token) =>
      api.reviews(token, location.locationId, maxPages),
    );
    await this.store.upsertReviews(location.ndid, location.locationId, page.reviews);
    await this.store.setLocationStats(
      location.ndid,
      location.locationId,
      { averageRating: page.averageRating, totalReviewCount: page.totalReviewCount },
      this.now(),
    );
    return { synced: page.reviews.length, totalReviewCount: page.totalReviewCount, averageRating: page.averageRating };
  }

  async reviews(
    ctx: AuthContext,
    locationId: string,
    filter: ReviewFilter,
    page: number,
    limit: number,
  ): Promise<ReviewPageResult> {
    GoogleBusinessService.check(ctx);
    await this.location(ctx, locationId);
    return this.store.reviews(ctx.ndid, locationId, filter, page, limit);
  }

  /** An AI-written draft in the listing's tone, saved on the review. Charged to the AI credits (gian). */
  async draftReply(ctx: AuthContext, reviewId: string): Promise<{ aiReply: string }> {
    GoogleBusinessService.check(ctx);
    const review = await this.store.review(ctx.ndid, reviewId);
    if (!review) throw new ReviewNotFoundError();
    const location = await this.location(ctx, review.locationId);
    const settings = await this.store.settings(ctx.ndid, review.locationId);
    const aiReply = await this.ai.reviewReply({
      ndid: ctx.ndid,
      reviewId,
      reviewerName: review.reviewerDisplayName,
      starRating: review.starRating,
      comment: review.comment,
      locationName: location.locationName,
      tone: settings.autoReplyTone,
      ...(settings.autoReplySignature ? { signature: settings.autoReplySignature } : {}),
    });
    await this.store.saveDraft(ctx.ndid, reviewId, aiReply);
    return { aiReply };
  }

  /** Posts the reply on Google. Claimed first: a double click or the autopilot can't post twice. */
  async postReply(ctx: AuthContext, reviewId: string, text: string): Promise<void> {
    GoogleBusinessService.check(ctx);
    const review = await this.store.review(ctx.ndid, reviewId);
    if (!review) throw new ReviewNotFoundError();
    const location = await this.location(ctx, review.locationId);
    await this.reply(location, reviewId, text, false);
  }

  /** Claim → Google → saved. Answers ReviewAlreadyRepliedError when another reply got there first. */
  async reply(location: LocationRecord, reviewId: string, text: string, auto: boolean): Promise<void> {
    const now = this.now();
    if (!(await this.store.claimReply(location.ndid, reviewId, now))) throw new ReviewAlreadyRepliedError();
    try {
      await this.use(location.ndid, location.googleAccountId, (api, token) => api.reply(token, reviewId, text));
    } catch (err) {
      await this.store.releaseReply(location.ndid, reviewId);
      throw err;
    }
    await this.store.markReplied(location.ndid, reviewId, text, auto, this.now());
  }

  // ── auto-reply settings ───────────────────────────────────────────────────

  async settings(ctx: AuthContext, locationId: string): Promise<AutopilotSettings> {
    GoogleBusinessService.check(ctx);
    await this.location(ctx, locationId);
    return this.store.settings(ctx.ndid, locationId);
  }

  async saveSettings(
    ctx: AuthContext,
    locationId: string,
    changes: Partial<AutopilotSettings>,
  ): Promise<AutopilotSettings> {
    GoogleBusinessService.check(ctx);
    await this.location(ctx, locationId);
    return this.store.saveSettings(ctx.ndid, locationId, changes);
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  /** Calls Google with the sign-in's access token; Google's errors in this product's words. */
  async use<T>(
    ndid: string,
    googleAccountId: string,
    work: (api: GoogleBusinessApi, token: string) => Promise<T>,
  ): Promise<T> {
    const { oauth, api, box } = this.require();
    const sealed = await this.store.sealedToken(ndid, googleAccountId);
    if (!sealed) throw new GoogleBusinessNotConnectedError();
    try {
      return await work(api, await oauth.accessToken(box.open(sealed)));
    } catch (err) {
      throw googleProblem(err);
    }
  }

  private async syncLogin(ndid: string, googleAccountId: string): Promise<number> {
    const listings = await this.use(ndid, googleAccountId, async (api, token) => {
      const all = [];
      for (const account of await api.accounts(token)) all.push(...(await api.locations(token, account.name)));
      return all;
    });
    await this.store.replaceLocations(ndid, googleAccountId, listings, this.now());
    return listings.length;
  }

  private async location(ctx: AuthContext, locationId: string): Promise<LocationRecord> {
    const location = await this.store.location(ctx.ndid, locationId);
    if (!location) throw new LocationNotFoundError();
    return location;
  }

  private require(): GoogleBusinessKit {
    if (!this.kit) throw new GoogleBusinessNotConfiguredError();
    return this.kit;
  }

  private cooldown(key: string): void {
    const now = this.now().getTime();
    const until = this.cooldowns.get(key);
    if (until && until > now) throw new SyncTooSoonError(Math.ceil((until - now) / 1000));
    if (this.cooldowns.size >= MAX_COOLDOWNS) {
      for (const [k, v] of this.cooldowns) if (v <= now) this.cooldowns.delete(k);
      if (this.cooldowns.size >= MAX_COOLDOWNS) this.cooldowns.delete(this.cooldowns.keys().next().value!);
    }
    this.cooldowns.set(key, now + SYNC_COOLDOWN_MS);
  }

  /** Owners, and team members with SEO access on any property. */
  static check(ctx: AuthContext): void {
    if (ctx.isAdmin || ctx.perms.includes(SEO_PERMISSION) || ctx.props.some((p) => p.perms.includes(SEO_PERMISSION)))
      return;
    throw new SeoAccessDeniedError();
  }

  private static failed(origin: string, reason: FailReason): SignInResult {
    return { origin, message: { type: "GOOGLE_BUSINESS_FAILED", reason } };
  }
}
