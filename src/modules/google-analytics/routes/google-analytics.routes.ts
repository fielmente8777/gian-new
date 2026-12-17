import type { RequestHandler } from "express";
import type { z } from "zod";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware, ServiceTokenMiddleware } from "../../auth/index.js";
import type { GoogleAnalyticsController } from "../controllers/google-analytics.controller.js";
import {
  CallbackQueryDto,
  ChoosePropertyDto,
  connectionSchema,
  connectUrlSchema,
  conversionsSchema,
  devicesSchema,
  geoSchema,
  HidDto,
  overviewSchema,
  pagesSchema,
  propertiesSchema,
  ReportQueryDto,
  SearchConsoleDto,
  searchConsoleSchema,
  searchQueriesSchema,
  trafficSourcesSchema,
} from "../dtos/google-analytics.dto.js";

const READ = { 403: "PROPERTY_ACCESS_DENIED" };
const WRITE = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED" };
const GOOGLE = {
  404: "GOOGLE_NOT_CONNECTED",
  409: "GOOGLE_SIGN_IN_EXPIRED | GOOGLE_NO_ACCESS",
  429: "GOOGLE_RATE_LIMITED",
  503: "GOOGLE_NOT_CONFIGURED | GOOGLE_UNAVAILABLE",
};

/** /api/v1/google/*: a property's Google Analytics and Search Console (nexon's /google/*) */
export class GoogleAnalyticsRoutes extends BaseRoutes {
  constructor(c: GoogleAnalyticsController, auth: AuthenticateMiddleware, callbackLimit: RequestHandler) {
    super("/google", { tag: "Google Analytics & Search Console" });
    const signedIn = auth.require();

    // ── connecting ──────────────────────────────────────────────────────────
    this.get(
      "/analytics/connection",
      {
        summary: "Whether the property is connected to Google Analytics",
        description: "Replaces nexon /google/status/<hid>.",
        query: HidDto,
        response: { schema: connectionSchema },
        errors: READ,
      },
      signedIn,
      c.status,
    );
    this.post(
      "/analytics/connect",
      {
        summary: "1. Start connecting: Google's sign-in page",
        description:
          "Open `url` in a small window. When the person has signed in, that window sends the page that opened it " +
          "`{ type: 'GOOGLE_OAUTH_SUCCESS', email }` or `{ type: 'GOOGLE_OAUTH_FAILED', reason }` with postMessage and " +
          "closes. Replaces nexon /google/auth.",
        body: HidDto,
        response: { schema: connectUrlSchema },
        errors: { ...WRITE, 503: "GOOGLE_NOT_CONFIGURED" },
      },
      signedIn,
      c.connect,
    );
    this.get(
      "/oauth/callback",
      {
        summary: "Google sends the sign-in window here (not called by apps)",
        description: "Answers a small HTML page. Replaces nexon /google/callback.",
        query: CallbackQueryDto,
        envelope: false,
      },
      callbackLimit,
      c.callback,
    );
    this.get(
      "/analytics/properties",
      {
        summary: "2. The Analytics properties of the Google account just signed in to",
        description:
          "Only for the person who signed in with Google for this property in the last hour. Replaces nexon " +
          "/google/properties, which showed any connected account's properties to anyone.",
        query: HidDto,
        response: { schema: propertiesSchema },
        errors: { ...GOOGLE, 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED | GOOGLE_SIGN_IN_NEEDED" },
      },
      signedIn,
      c.properties,
    );
    this.put(
      "/analytics/connection",
      {
        summary: "3. Connect the property to one of those Analytics properties",
        description: "Replaces nexon /google/save-property.",
        body: ChoosePropertyDto,
        response: { schema: connectionSchema },
        errors: {
          ...GOOGLE,
          403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED | GOOGLE_SIGN_IN_NEEDED",
          422: "UNKNOWN_ANALYTICS_PROPERTY",
        },
      },
      signedIn,
      c.choose,
    );
    this.delete(
      "/analytics/connection",
      {
        summary: "Disconnect the property from Google Analytics",
        description: "The Google sign-in itself stays, other hotels may use it. Replaces nexon /google/disconnect.",
        query: HidDto,
        response: { status: 204 },
        errors: WRITE,
      },
      signedIn,
      c.disconnect,
    );

    // ── reports ─────────────────────────────────────────────────────────────
    const report = (path: string, summary: string, replaces: string, schema: z.ZodType, handler: RequestHandler) =>
      this.get(
        `/analytics/${path}`,
        {
          summary,
          description: `Google's numbers are kept for 10 minutes. Replaces nexon /google/${replaces}/<hid>.`,
          query: ReportQueryDto,
          response: { schema },
          errors: { ...READ, ...GOOGLE },
        },
        signedIn,
        handler,
      );
    report("overview", "Visitors, sessions and page views per day", "analytics-data", overviewSchema, c.overview);
    report(
      "traffic-sources",
      "Where visitors come from: channels, and the top 20 sources",
      "analytics-traffic-sources",
      trafficSourcesSchema,
      c.report("traffic-sources"),
    );
    report("pages", "The 10 most viewed pages", "analytics-pages", pagesSchema, c.report("pages"));
    report(
      "conversions",
      "Top website events, conversions, and guest actions (WhatsApp, call, form)",
      "analytics-conversions",
      conversionsSchema,
      c.report("conversions"),
    );
    report(
      "devices",
      "Visitors by device, browser and operating system",
      "analytics-devices",
      devicesSchema,
      c.report("devices"),
    );
    report("geo", "Visitors by country and city", "analytics-geo", geoSchema, c.report("geo"));

    // ── Search Console ──────────────────────────────────────────────────────
    this.get(
      "/search-console",
      {
        summary: "The website whose Google searches are shown",
        description: "Replaces nexon /google/gsc-settings/<property_id>.",
        query: HidDto,
        response: { schema: searchConsoleSchema },
        errors: { ...READ, 404: "GOOGLE_NOT_CONNECTED" },
      },
      signedIn,
      c.searchSettings,
    );
    this.put(
      "/search-console",
      {
        summary: "Choose the website whose Google searches are shown",
        description:
          "It must be the hotel's own website (the one its Analytics property measures, or the one on its profile), and " +
          "the connected Google account must have it in Search Console. Replaces nexon /google/save-gsc-settings.",
        body: SearchConsoleDto,
        response: { schema: searchConsoleSchema },
        errors: { ...WRITE, ...GOOGLE, 422: "SEARCH_CONSOLE_SITE_NOT_YOURS | SEARCH_CONSOLE_SITE_NOT_FOUND" },
      },
      signedIn,
      c.saveSearchSettings,
    );
    this.get(
      "/search-console/queries",
      {
        summary: "The top 10 Google searches that brought visitors",
        description:
          "The website is found by itself the first time, when it can be. Kept for 10 minutes. Replaces nexon " +
          "/google/analytics-search-queries/<property_id>.",
        query: ReportQueryDto,
        response: { schema: searchQueriesSchema },
        errors: {
          ...READ,
          ...GOOGLE,
          409: "SEARCH_CONSOLE_NOT_SET_UP | GOOGLE_SIGN_IN_EXPIRED | GOOGLE_NO_ACCESS",
          422: "GOOGLE_REFUSED",
        },
      },
      signedIn,
      c.searchQueries,
    );
  }
}

/**
 * /api/v1/internal/google/*: the same reports for our own servers (gian's monthly report email),
 * with X-Internal-Token + X-Account-Ndid instead of a user's login. Replaces gian reading nexon's
 * open /google/* paths. Answers 503 INTERNAL_NOT_CONFIGURED until GIAN_INTERNAL_TOKEN is set.
 */
export class GoogleAnalyticsServiceRoutes extends BaseRoutes {
  constructor(c: GoogleAnalyticsController, service: ServiceTokenMiddleware) {
    super("/internal/google", { tag: "Google Analytics & Search Console" });
    const asOwner = service.asAccountOwner();
    const reports: [string, z.ZodType, RequestHandler][] = [
      ["overview", overviewSchema, c.overview],
      ["traffic-sources", trafficSourcesSchema, c.report("traffic-sources")],
      ["pages", pagesSchema, c.report("pages")],
      ["conversions", conversionsSchema, c.report("conversions")],
      ["devices", devicesSchema, c.report("devices")],
      ["geo", geoSchema, c.report("geo")],
    ];
    for (const [path, schema, handler] of reports) {
      this.get(
        `/analytics/${path}`,
        {
          summary: `Server only: the ${path} report of a property`,
          description: "Same answer as /api/v1/google/analytics/" + path + ", for gian. Headers X-Internal-Token and X-Account-Ndid.",
          query: ReportQueryDto,
          response: { schema },
          errors: { ...READ, ...GOOGLE },
        },
        asOwner,
        handler,
      );
    }
    this.get(
      "/search-console",
      {
        summary: "Server only: the website whose Google searches are shown",
        query: HidDto,
        response: { schema: searchConsoleSchema },
        errors: { ...READ, ...GOOGLE },
      },
      asOwner,
      c.searchSettings,
    );
    this.get(
      "/search-console/queries",
      {
        summary: "Server only: the top Google searches that brought visitors",
        query: ReportQueryDto,
        response: { schema: searchQueriesSchema },
        errors: { ...READ, ...GOOGLE, 409: "SEARCH_CONSOLE_NOT_SET_UP | GOOGLE_SIGN_IN_EXPIRED | GOOGLE_NO_ACCESS" },
      },
      asOwner,
      c.searchQueries,
    );
  }
}
