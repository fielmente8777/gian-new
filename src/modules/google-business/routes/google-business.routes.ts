import type { RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { GoogleBusinessController } from "../controllers/google-business.controller.js";
import {
  CallbackQueryDto,
  connectionsSchema,
  connectUrlSchema,
  GoogleAccountParamsDto,
  LocationQueryDto,
  locationsSchema,
  PostReplyDto,
  ReviewIdDto,
  reviewsSchema,
  ReviewsQueryDto,
  SettingsDto,
  settingsSchema,
} from "../dtos/google-business.dto.js";

const ACCESS = { 403: "PERMISSION_DENIED" };
const GOOGLE = {
  404: "GOOGLE_BUSINESS_NOT_CONNECTED | LOCATION_NOT_FOUND",
  409: "GOOGLE_SIGN_IN_EXPIRED | GOOGLE_NO_ACCESS",
  429: "GOOGLE_RATE_LIMITED",
  503: "GOOGLE_BUSINESS_NOT_CONFIGURED | GOOGLE_API_DISABLED | GOOGLE_UNAVAILABLE",
};

/** /api/v1/google-business/*: Google reviews of the client's Business Profile listings (was gian's /api/v1/seo/*) */
export class GoogleBusinessRoutes extends BaseRoutes {
  constructor(
    c: GoogleBusinessController,
    auth: AuthenticateMiddleware,
    limits: { callback: RequestHandler; sync: RequestHandler; ai: RequestHandler },
  ) {
    super("/google-business", { tag: "Google Business Profile (reviews)" });
    const signedIn = auth.require();

    // ── connecting ──────────────────────────────────────────────────────────
    this.post(
      "/connect",
      {
        summary: "Start connecting: Google's sign-in page",
        description:
          "Open `url` in a new window. When the person has signed in, the listings are read and that window sends the page that opened it " +
          "`{ type: 'GOOGLE_BUSINESS_CONNECTED', email }` or `{ type: 'GOOGLE_BUSINESS_FAILED', reason }` with postMessage, then closes. " +
          "Owners and members with SEO access. Replaces gian /seo/oauth/start.",
        response: { schema: connectUrlSchema },
        errors: { ...ACCESS, 503: "GOOGLE_BUSINESS_NOT_CONFIGURED" },
      },
      signedIn,
      c.connect,
    );
    this.get(
      "/oauth/callback",
      {
        summary: "Google sends the sign-in window here (not called by apps)",
        description: "Answers a small HTML page. Replaces gian /seo/oauth/callback.",
        query: CallbackQueryDto,
        envelope: false,
      },
      limits.callback,
      c.callback,
    );
    this.get(
      "/connections",
      {
        summary: "The Google accounts the client signed in with",
        response: { schema: connectionsSchema },
        errors: ACCESS,
      },
      signedIn,
      c.listConnections,
    );
    this.delete(
      "/connections/:googleAccountId",
      {
        summary: "Disconnect one Google account",
        description:
          "Its listings, reviews and auto-reply settings are removed here, and Google is told to forget the sign-in. Replaces gian /seo/disconnect/:id.",
        params: GoogleAccountParamsDto,
        response: { status: 204 },
        errors: ACCESS,
      },
      signedIn,
      c.disconnect,
    );

    // ── listings ────────────────────────────────────────────────────────────
    this.get(
      "/locations",
      {
        summary: "The client's Google listings",
        description: "Replaces gian /seo/locations.",
        response: { schema: locationsSchema },
        errors: ACCESS,
      },
      signedIn,
      c.locations,
    );
    this.post(
      "/locations/sync",
      {
        summary: "Read the listings from Google again",
        description: "Once a minute per client. Replaces gian /seo/sync/accounts.",
        errors: { ...ACCESS, ...GOOGLE, 429: "SYNC_TOO_SOON | GOOGLE_RATE_LIMITED" },
      },
      signedIn,
      limits.sync,
      c.syncLocations,
    );

    // ── reviews ─────────────────────────────────────────────────────────────
    this.get(
      "/reviews",
      {
        summary: "A listing's reviews, newest first",
        description:
          "filter: all, unreplied, replied, positive (4-5 stars) or negative (1-3). Replaces gian /seo/locations/:id/reviews.",
        query: ReviewsQueryDto,
        response: { schema: reviewsSchema },
        errors: { ...ACCESS, 404: "LOCATION_NOT_FOUND" },
      },
      signedIn,
      c.reviews,
    );
    this.post(
      "/reviews/sync",
      {
        summary: "Read a listing's reviews from Google again",
        description: "Once a minute per listing. Replaces gian /seo/locations/:id/reviews/sync.",
        body: LocationQueryDto,
        errors: { ...ACCESS, ...GOOGLE, 429: "SYNC_TOO_SOON | GOOGLE_RATE_LIMITED" },
      },
      signedIn,
      limits.sync,
      c.syncReviews,
    );
    this.post(
      "/reviews/reply-draft",
      {
        summary: "Write a reply with AI (saved as a draft, not posted)",
        description:
          "In the listing's tone and signature. Charged to the hotel's AI credits (gian keeps the wallet): without credits " +
          "402 AI_CREDITS_INSUFFICIENT or 403 WALLET_SUSPENDED, and nothing is charged. Replaces gian /seo/reviews/:id/generate-reply.",
        body: ReviewIdDto,
        errors: {
          ...ACCESS,
          402: "AI_CREDITS_INSUFFICIENT",
          403: "WALLET_SUSPENDED | PERMISSION_DENIED",
          404: "REVIEW_NOT_FOUND",
          503: "AI_UNAVAILABLE",
        },
      },
      signedIn,
      limits.ai,
      c.draftReply,
    );
    this.post(
      "/reviews/reply",
      {
        summary: "Post a reply on Google",
        description:
          "One reply per review: a second click or the autopilot at the same time gets 409. Replaces gian /seo/reviews/:id/approve-reply.",
        body: PostReplyDto,
        response: { status: 204 },
        errors: {
          ...ACCESS,
          ...GOOGLE,
          404: "REVIEW_NOT_FOUND",
          409: "REVIEW_ALREADY_REPLIED | GOOGLE_SIGN_IN_EXPIRED",
        },
      },
      signedIn,
      limits.ai,
      c.postReply,
    );

    // ── auto-reply settings ─────────────────────────────────────────────────
    this.get(
      "/settings",
      {
        summary: "A listing's auto-reply settings",
        description: "Replaces gian GET /seo/locations/:id/autopilot.",
        query: LocationQueryDto,
        response: { schema: settingsSchema },
        errors: { ...ACCESS, 404: "LOCATION_NOT_FOUND" },
      },
      signedIn,
      c.settings,
    );
    this.patch(
      "/settings",
      {
        summary: "Change a listing's auto-reply settings",
        description:
          "With autoReplyEnabled the AI answers fresh reviews (last 30 days) with at least autoReplyMinStars every 30 minutes, up to 10 per run. " +
          "Replaces gian PATCH /seo/locations/:id/autopilot.",
        body: SettingsDto,
        response: { schema: settingsSchema },
        errors: { ...ACCESS, 404: "LOCATION_NOT_FOUND" },
      },
      signedIn,
      c.saveSettings,
    );
  }
}
