import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminGoogleAdsController } from "../controllers/admin-google-ads.controller.js";
import {
  GoogleAdsAccountsQueryDto,
  GoogleAnalyticsListQueryDto,
  GoogleAnalyticsPropertyParamsDto,
  GoogleAnalyticsReportQueryDto,
  GoogleAdsBudgetDto,
  GoogleAdsCampaignParamsDto,
  GoogleAdsChangesQueryDto,
  GoogleAdsConnectionParamsDto,
  GoogleAdsCreateCampaignDto,
  GoogleAdsCustomerParamsDto,
  GoogleAdsLeadFormParamsDto,
  GoogleAdsLegacyHotelParamsDto,
  GoogleAdsLegacyParamsDto,
  GoogleAdsLinkDto,
  googleAdsListSchema,
  GoogleAdsLocationsQueryDto,
  googleAdsObjectSchema,
  GoogleAdsOldCopyParamsDto,
  googleAdsOverviewSchema,
  GoogleAdsPerformanceQueryDto,
  GoogleAdsRunParamsDto,
  GoogleAdsStatusDto,
  GoogleAdsSyncDto,
} from "../dtos/admin-google-ads.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

const GOOGLE =
  "422/429/503 GOOGLE_ADS_REFUSED (details[0].field: ACCESS_LEVEL_TEST_ONLY, NO_ACCESS, SIGN_IN_EXPIRED, RATE_LIMITED ...)";

/**
 * /api/v1/admin/google-ads/*. Every route needs `google_ads.manage` (advanced; super admins have
 * it). An admin with assigned properties links and changes only those clients' accounts.
 */
export class AdminGoogleAdsRoutes extends BaseRoutes {
  constructor(c: AdminGoogleAdsController, auth: AdminAuthenticateMiddleware) {
    super("/admin/google-ads", { tag: "Admin Google Ads" });
    const manage = auth.require("google_ads.manage");
    const account = { params: GoogleAdsCustomerParamsDto };

    this.get(
      "/",
      {
        summary: "Google sign-ins, gian's old sign-ins to import, counts and Google's access problem",
        response: { schema: googleAdsOverviewSchema },
      },
      manage,
      c.overview,
    );
    this.get(
      "/analytics",
      {
        summary: "Every hotel property's Google Analytics connection, with the client's subscription state",
        description: "Read only. `stateCounts` count the rows matching the search; `state` keeps one state.",
        query: GoogleAnalyticsListQueryDto,
        response: { schema: googleAdsObjectSchema, description: "{ items, stateCounts }" },
      },
      manage,
      c.analytics,
    );
    this.get(
      "/analytics/:ndid/:hid",
      {
        summary: "One property's Google Analytics, like the hotel's own page",
        description:
          "Visitors per day (and the period before), traffic sources, pages, events, devices, places and Google " +
          "searches. Kept 10 minutes. A part Google refuses is null and named in `failed`.",
        params: GoogleAnalyticsPropertyParamsDto,
        query: GoogleAnalyticsReportQueryDto,
        response: { schema: googleAdsObjectSchema, description: "{ connection, reports }" },
        errors: {
          404: "GOOGLE_NOT_CONNECTED (also for a property outside yours)",
          409: "GOOGLE_SIGN_IN_EXPIRED | GOOGLE_NO_ACCESS",
          429: "GOOGLE_RATE_LIMITED",
          503: "GOOGLE_NOT_CONFIGURED | GOOGLE_UNAVAILABLE",
        },
      },
      manage,
      c.analyticsReports,
    );
    this.get(
      "/accounts",
      {
        summary: "Every Google Ads account the connected sign-ins reach, with its client, in pages",
        query: GoogleAdsAccountsQueryDto,
        response: { schema: googleAdsObjectSchema, description: "{ items, page, limit, total, hasMore }" },
      },
      manage,
      c.accounts,
    );
    this.get(
      "/accounts/:customerId",
      {
        summary: "One account, its link and its last syncs",
        ...account,
        response: { schema: googleAdsObjectSchema },
        errors: { 403: "GOOGLE_ADS_OUT_OF_SCOPE", 404: "GOOGLE_ADS_ACCOUNT_NOT_FOUND" },
      },
      manage,
      c.account,
    );

    // ---------------------------------------------------------------- sign-ins
    this.post(
      "/connections/start",
      {
        summary: "Connect Eazotel's Google login (the manager account with every client)",
        description:
          "Answers Google's consent page URL; Google sends the browser back to the console's /google-ads with ?googleAds=connected&connection=<id>. Logged.",
        response: { schema: googleAdsObjectSchema },
        errors: { 503: "GOOGLE_ADS_NOT_CONFIGURED" },
      },
      manage,
      c.startAgency,
    );
    this.post(
      "/connections/:connectionId/refresh",
      {
        summary: "Ask Google again which accounts a sign-in reaches",
        params: GoogleAdsConnectionParamsDto,
        response: { schema: googleAdsObjectSchema },
        errors: { 404: "GOOGLE_ADS_CONNECTION_NOT_FOUND", 422: GOOGLE },
      },
      manage,
      c.refreshConnection,
    );
    this.delete(
      "/connections/:connectionId",
      {
        summary: "Disconnect a sign-in",
        description:
          "Its accounts move to another sign-in that reaches them; a hotel sign-in's accounts are otherwise unlinked. Logged.",
        params: GoogleAdsConnectionParamsDto,
        response: { schema: googleAdsObjectSchema },
        errors: { 404: "GOOGLE_ADS_CONNECTION_NOT_FOUND" },
      },
      manage,
      c.disconnect,
    );
    this.post(
      "/legacy/:googleAccountId/import",
      {
        summary: "Use a Google login gian's old flow saved as Eazotel's sign-in",
        description: "No new Google sign-in needed. gian's copies of that login in hotels are switched off. Logged.",
        params: GoogleAdsLegacyParamsDto,
        response: { schema: googleAdsObjectSchema },
        errors: { 404: "GOOGLE_ADS_CONNECTION_NOT_FOUND", 422: GOOGLE },
      },
      manage,
      c.importLegacy,
    );
    this.post(
      "/legacy/:googleAccountId/hotels/:ndid/turn-off",
      {
        summary: "Switch off gian's old sign-in in one hotel",
        params: GoogleAdsLegacyHotelParamsDto,
        response: { schema: googleAdsObjectSchema },
      },
      manage,
      c.turnOffLegacy,
    );

    // ---------------------------------------------------------------- links and syncs
    this.put(
      "/accounts/:customerId/link",
      {
        summary: "Link (or move) an account to a client property",
        description: "Moving deletes the old client's copy at once. The first sync is queued. Logged.",
        ...account,
        body: GoogleAdsLinkDto,
        response: { schema: googleAdsObjectSchema },
        errors: {
          400: "GOOGLE_ADS_MANAGER_ACCOUNT",
          403: "GOOGLE_ADS_OUT_OF_SCOPE",
          404: "GOOGLE_ADS_ACCOUNT_NOT_FOUND, CLIENT_NOT_FOUND, PROPERTY_NOT_FOUND",
        },
      },
      manage,
      c.link,
    );
    this.delete(
      "/accounts/:customerId/link",
      {
        summary: "Unlink an account: the client's copy of its data is deleted",
        ...account,
        response: { schema: googleAdsObjectSchema },
        errors: { 403: "GOOGLE_ADS_OUT_OF_SCOPE", 404: "GOOGLE_ADS_ACCOUNT_NOT_LINKED" },
      },
      manage,
      c.unlink,
    );
    this.post(
      "/accounts/:customerId/sync",
      {
        summary: "Queue a sync (answers 202 at once; poll /runs/:runId)",
        ...account,
        body: GoogleAdsSyncDto,
        response: { schema: googleAdsObjectSchema, description: "answered with HTTP 202: { run, created }" },
        errors: { 404: "GOOGLE_ADS_ACCOUNT_NOT_LINKED", 429: "GOOGLE_ADS_TOO_MANY_SYNCS" },
      },
      manage,
      c.sync,
    );
    this.get(
      "/runs/:runId",
      { summary: "A sync run's progress", params: GoogleAdsRunParamsDto, response: { schema: googleAdsObjectSchema } },
      manage,
      c.run,
    );

    // ---------------------------------------------------------------- numbers and changes
    this.get(
      "/accounts/:customerId/performance",
      {
        summary: "Totals, daily series and a page of campaigns with their numbers",
        ...account,
        query: GoogleAdsPerformanceQueryDto,
        response: { schema: googleAdsObjectSchema },
      },
      manage,
      c.performance,
    );
    this.get(
      "/accounts/:customerId/campaigns/:campaignId/adgroups",
      {
        summary: "A page of a campaign's ad groups with their numbers",
        params: GoogleAdsCampaignParamsDto,
        query: GoogleAdsPerformanceQueryDto,
        response: { schema: googleAdsObjectSchema, description: "{ items, page, limit, total, hasMore }" },
      },
      manage,
      c.adGroups,
    );
    this.get(
      "/accounts/:customerId/access",
      {
        summary: "Can this account be changed? (Google checks without changing anything)",
        ...account,
        response: { schema: googleAdsObjectSchema },
      },
      manage,
      c.access,
    );
    this.post(
      "/accounts/:customerId/status",
      {
        summary: "Pause or resume campaigns, ad groups or ads",
        ...account,
        body: GoogleAdsStatusDto,
        response: { schema: googleAdsObjectSchema },
        errors: { 422: GOOGLE },
      },
      manage,
      c.setStatus,
    );
    this.post(
      "/accounts/:customerId/budget",
      {
        summary: "Change a campaign's daily budget",
        ...account,
        body: GoogleAdsBudgetDto,
        response: { schema: googleAdsObjectSchema },
        errors: { 422: GOOGLE },
      },
      manage,
      c.setBudget,
    );
    this.get(
      "/accounts/:customerId/locations",
      {
        summary: "Places to target, by name",
        ...account,
        query: GoogleAdsLocationsQueryDto,
        response: { schema: googleAdsListSchema },
      },
      manage,
      c.locations,
    );
    this.post(
      "/accounts/:customerId/campaigns",
      {
        summary: "Create a Search campaign (PAUSED), or only check it (validateOnly)",
        ...account,
        body: GoogleAdsCreateCampaignDto,
        response: { schema: googleAdsObjectSchema },
        errors: { 400: "GOOGLE_ADS_INVALID_CHANGE", 422: GOOGLE },
      },
      manage,
      c.createCampaign,
    );
    this.get(
      "/accounts/:customerId/changes",
      {
        summary: "The latest changes made from Eazotel (dashboard and console)",
        ...account,
        query: GoogleAdsChangesQueryDto,
        response: { schema: googleAdsListSchema },
      },
      manage,
      c.changes,
    );

    // ---------------------------------------------------------------- lead forms
    this.get(
      "/accounts/:customerId/lead-forms",
      {
        summary: "The account's Google lead forms, whether each sends leads to us, and the URL and key",
        ...account,
        response: { schema: googleAdsObjectSchema },
        errors: { 422: GOOGLE },
      },
      manage,
      c.leadForms,
    );
    this.post(
      "/accounts/:customerId/lead-forms/:assetId/webhook",
      {
        summary: "Send a lead form's leads to the client's dashboard",
        description:
          "Writes our webhook into the form; when Google refuses, `manual` has the URL and key to paste in Google Ads. Logged.",
        params: GoogleAdsLeadFormParamsDto,
        response: { schema: googleAdsObjectSchema },
        errors: { 404: "GOOGLE_ADS_LEAD_FORM_NOT_FOUND", 503: "GOOGLE_ADS_NOT_CONFIGURED" },
      },
      manage,
      c.connectLeadForm,
    );

    // ---------------------------------------------------------------- cleanup
    this.get(
      "/old-copies",
      {
        summary: "Accounts clients hold a copy of without a link (left by gian's old connect flow)",
        response: { schema: googleAdsListSchema },
      },
      manage,
      c.oldCopies,
    );
    this.delete(
      "/old-copies/:ndid/:customerId",
      {
        summary: "Delete one client's old copy of an account",
        params: GoogleAdsOldCopyParamsDto,
        response: { schema: googleAdsObjectSchema },
        errors: { 400: "GOOGLE_ADS_INVALID_CHANGE", 403: "GOOGLE_ADS_OUT_OF_SCOPE" },
      },
      manage,
      c.removeOldCopy,
    );
  }
}
