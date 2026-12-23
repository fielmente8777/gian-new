import type { RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { GoogleAdsController } from "../controllers/google-ads.controller.js";
import {
  AccountParamsDto,
  AdGroupParamsDto,
  BreakdownQueryDto,
  CampaignParamsDto,
  ChangesQueryDto,
  ConnectionParamsDto,
  ConnectStartDto,
  CreateCampaignDto,
  CustomerParamsDto,
  EntityParamsDto,
  HotelLinkDto,
  InsightsQueryDto,
  ListQueryDto,
  listSchema,
  LocationsQueryDto,
  ManageAccessQueryDto,
  OAuthCallbackQueryDto,
  objectSchema,
  RunParamsDto,
  runSchema,
  SetBudgetDto,
  SetStatusDto,
  statusSchema,
  SummaryQueryDto,
  SyncDto,
} from "../dtos/google-ads.dto.js";

const OWNER = "Owner or admin of the account only (403 GOOGLE_ADS_OWNER_ONLY).";
const GOOGLE_ERRORS = "GOOGLE_ADS_REFUSED (details[0].field = ACCESS_LEVEL_TEST_ONLY, NO_ACCESS, SIGN_IN_EXPIRED ...)";

/**
 * /api/v1/google-ads/*: the hotel dashboard. The client is the signed-in one (ndid from the
 * token); every read is limited to the accounts linked to it. See the module README.
 */
export class GoogleAdsRoutes extends BaseRoutes {
  constructor(c: GoogleAdsController, auth: AuthenticateMiddleware, connectLimit: RequestHandler) {
    super("/google-ads", { tag: "Google Ads" });
    const signedIn = auth.require();

    // ------------------------------------------------------------ connecting
    this.get(
      "/status",
      { summary: "Linked accounts and the hotel's own Google sign-ins", response: { schema: statusSchema } },
      signedIn,
      c.status,
    );
    this.post(
      "/connect/start",
      {
        summary: "Start connecting the hotel's own Google login",
        description: `Answers Google's consent page URL. Google sends the browser back to the dashboard's Integrations page with ?googleAds=connected&connection=<id> (or cancelled, expired, failed, agency_login). ${OWNER}`,
        body: ConnectStartDto,
        response: { schema: objectSchema },
        errors: { 503: "GOOGLE_ADS_NOT_CONFIGURED" },
      },
      signedIn,
      connectLimit,
      c.start,
    );
    this.get(
      "/oauth/callback",
      {
        summary: "Google's redirect after the consent page (hotel dashboard and admin console)",
        description:
          "Not called by screens. Redirects (302) to the screen that started the sign-in, with the outcome in the query string.",
        query: OAuthCallbackQueryDto,
        envelope: false,
      },
      c.callback,
    );
    this.get(
      "/connections/:connectionId/accounts",
      {
        summary: "Accounts the hotel's Google sign-in reaches, to pick from",
        description: `state: available, linked (already yours), taken (another business), managed (Eazotel links it), manager. ${OWNER}`,
        params: ConnectionParamsDto,
        response: { schema: objectSchema },
        errors: { 404: "GOOGLE_ADS_CONNECTION_NOT_FOUND" },
      },
      signedIn,
      c.pickable,
    );
    this.post(
      "/connections/:connectionId/refresh",
      {
        summary: "Ask Google again which accounts this sign-in reaches",
        params: ConnectionParamsDto,
        response: { schema: objectSchema },
        errors: { 404: "GOOGLE_ADS_CONNECTION_NOT_FOUND", 422: GOOGLE_ERRORS },
      },
      signedIn,
      connectLimit,
      c.refresh,
    );
    this.post(
      "/connections/:connectionId/link",
      {
        summary: "Link picked accounts to the hotel (all or none)",
        description: `Each account then syncs in the background. ${OWNER}`,
        params: ConnectionParamsDto,
        body: HotelLinkDto,
        response: { schema: objectSchema },
        errors: {
          400: "GOOGLE_ADS_MANAGER_ACCOUNT, GOOGLE_ADS_INVALID_CHANGE",
          403: "GOOGLE_ADS_ACCOUNT_MANAGED",
          404: "GOOGLE_ADS_CONNECTION_NOT_FOUND, GOOGLE_ADS_ACCOUNT_NOT_FOUND",
          409: "GOOGLE_ADS_ACCOUNT_TAKEN",
        },
      },
      signedIn,
      c.link,
    );
    this.delete(
      "/connections/:connectionId",
      {
        summary: "Disconnect the hotel's Google sign-in",
        description: `Accounts linked through it are unlinked and their data leaves the dashboard. ${OWNER}`,
        params: ConnectionParamsDto,
        response: { schema: objectSchema },
        errors: { 404: "GOOGLE_ADS_CONNECTION_NOT_FOUND" },
      },
      signedIn,
      c.disconnect,
    );
    this.delete(
      "/accounts/:customerId/link",
      {
        summary: "Unlink an account the hotel linked itself",
        description: `Accounts Eazotel linked can only be unlinked by Eazotel (403 GOOGLE_ADS_ACCOUNT_MANAGED). ${OWNER}`,
        params: CustomerParamsDto,
        response: { schema: objectSchema },
        errors: { 404: "GOOGLE_ADS_ACCOUNT_NOT_LINKED" },
      },
      signedIn,
      c.unlink,
    );

    // ------------------------------------------------------------ reading (our database only)
    this.get(
      "/accounts",
      { summary: "The hotel's linked Google Ads accounts", response: { schema: listSchema } },
      signedIn,
      c.accounts,
    );
    this.get(
      "/campaigns/:accountId",
      {
        summary: "Campaigns of a linked account, in pages",
        params: AccountParamsDto,
        query: ListQueryDto,
        response: { schema: listSchema },
      },
      signedIn,
      c.campaigns,
    );
    this.get(
      "/adgroups/:campaignId",
      {
        summary: "Ad groups of a campaign, in pages",
        params: CampaignParamsDto,
        query: ListQueryDto,
        response: { schema: listSchema },
      },
      signedIn,
      c.adGroups,
    );
    this.get(
      "/ads/:adGroupId",
      {
        summary: "Ads of an ad group, in pages",
        params: AdGroupParamsDto,
        query: ListQueryDto,
        response: { schema: listSchema },
      },
      signedIn,
      c.ads,
    );
    this.get(
      "/metrics/summary/:entityId",
      {
        summary: "Totals and the daily series of an account, campaign, ad group or ad",
        description: "For level=account, entityId is the account id. lastActivity: the newest day with any numbers.",
        params: EntityParamsDto,
        query: SummaryQueryDto,
        response: { schema: objectSchema },
      },
      signedIn,
      c.summary,
    );
    this.get(
      "/metrics/devices/:entityId",
      {
        summary: "Clicks and impressions per device",
        params: EntityParamsDto,
        query: SummaryQueryDto,
        response: { schema: objectSchema },
      },
      signedIn,
      c.devices,
    );
    this.get(
      "/metrics/breakdown",
      {
        summary: "Totals per child of an account, campaign or ad group, in one answer",
        description: "levelSynced false: this level was never synced for this parent.",
        query: BreakdownQueryDto,
        response: { schema: objectSchema },
      },
      signedIn,
      c.breakdown,
    );

    this.get(
      "/metrics/insights/:entityId",
      {
        summary: "Google Ads' other reports for an account, campaign or ad group",
        description:
          "view: keyword, searchTerm, location, age, gender, hour, network, conversionAction, overview " +
          "(all conversions, view-through, interactions, top of page rates, Search impression share). " +
          "Tables: rows (most spend first, up to 300) and truncated. hour: hours[24] and days[7] (1 Monday). " +
          "synced false: never fetched yet (sync once). available false: Google gives this view per campaign " +
          "only (hour, network, location, conversionAction, overview): ask for the campaign.",
        params: EntityParamsDto,
        query: InsightsQueryDto,
        response: { schema: objectSchema },
      },
      signedIn,
      c.insights,
    );

    // ------------------------------------------------------------ syncing (background)
    this.post(
      "/sync",
      {
        summary: "Queue a sync from Google (answers 202 at once)",
        description:
          "One account, or every linked account. Poll GET /sync/runs/:runId. Asking again while one runs returns that run.",
        body: SyncDto,
        response: { schema: objectSchema, description: "answered with HTTP 202: { runs }" },
        errors: { 404: "GOOGLE_ADS_ACCOUNT_NOT_LINKED", 429: "GOOGLE_ADS_TOO_MANY_SYNCS" },
      },
      signedIn,
      c.sync,
    );
    this.post(
      "/sync/on-open",
      {
        summary: "The page was opened: sync accounts whose data is older than 6 hours (answers 202 at once)",
        description:
          "At most one sync per account per 6-hour block (India time), not counted against manual syncs. " +
          "3 days normally; 90 days for an account whose extra reports were never fetched. " +
          "runs: the runs to follow (also ones already running); fresh: accounts that needed nothing.",
        response: { schema: objectSchema, description: "answered with HTTP 202: { runs, fresh }" },
      },
      signedIn,
      c.syncOnOpen,
    );
    this.get(
      "/sync/runs/:runId",
      {
        summary: "A sync run's progress",
        params: RunParamsDto,
        response: { schema: runSchema },
        errors: { 404: "GOOGLE_ADS_ACCOUNT_NOT_LINKED" },
      },
      signedIn,
      c.run,
    );

    // ------------------------------------------------------------ changing Google Ads
    this.get(
      "/manage/access",
      {
        summary: "Can this account be changed from here? (Google checks without changing anything)",
        query: ManageAccessQueryDto,
        response: { schema: objectSchema },
      },
      signedIn,
      c.access,
    );
    this.post(
      "/manage/status",
      {
        summary: "Pause or resume campaigns, ad groups or ads",
        description: OWNER,
        body: SetStatusDto,
        response: { schema: objectSchema },
        errors: { 422: GOOGLE_ERRORS, 429: "GOOGLE_ADS_TOO_MANY_CHANGES" },
      },
      signedIn,
      c.setStatus,
    );
    this.post(
      "/manage/budget",
      {
        summary: "Change a campaign's daily budget",
        description: OWNER,
        body: SetBudgetDto,
        response: { schema: objectSchema },
        errors: { 422: GOOGLE_ERRORS, 429: "GOOGLE_ADS_TOO_MANY_CHANGES" },
      },
      signedIn,
      c.setBudget,
    );
    this.get(
      "/manage/locations",
      {
        summary: "Places to target, by name",
        description: OWNER,
        query: LocationsQueryDto,
        response: { schema: listSchema },
      },
      signedIn,
      c.locations,
    );
    this.post(
      "/manage/campaigns",
      {
        summary: "Create a Search campaign (PAUSED), or only check it (validateOnly)",
        description: OWNER,
        body: CreateCampaignDto,
        response: { schema: objectSchema },
        errors: { 400: "GOOGLE_ADS_INVALID_CHANGE", 422: GOOGLE_ERRORS, 429: "GOOGLE_ADS_TOO_MANY_CHANGES" },
      },
      signedIn,
      c.createCampaign,
    );
    this.get(
      "/manage/changes",
      { summary: "The latest changes made from Eazotel", query: ChangesQueryDto, response: { schema: listSchema } },
      signedIn,
      c.changes,
    );
  }
}
