import type { RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { ChatGptAdsController } from "../controllers/chatgpt-ads.controller.js";
import {
  AccountParamsDto,
  ConnectDto,
  connectedSchema,
  objectSchema,
  PropertyBodyDto,
  PropertyQueryDto,
  ReportQueryDto,
  runsSchema,
  statusSchema,
  SyncDto,
} from "../dtos/chatgpt-ads.dto.js";

const OWNER = "Owner or admin of the account only (403 CHATGPT_ADS_OWNER_ONLY).";
const NOT_FOUND = { 404: "CHATGPT_ADS_ACCOUNT_NOT_FOUND" };

/** /api/v1/chatgpt-ads/*: the hotel dashboard. The client is the signed-in one (ndid from the token). */
export class ChatGptAdsRoutes extends BaseRoutes {
  constructor(c: ChatGptAdsController, auth: AuthenticateMiddleware, connectLimit: RequestHandler) {
    super("/chatgpt-ads", { tag: "ChatGPT Ads" });
    const signedIn = auth.require();

    this.get(
      "/status",
      { summary: "The property's connected ad accounts", query: PropertyQueryDto, response: { schema: statusSchema } },
      signedIn,
      c.status,
    );
    this.post(
      "/connect",
      {
        summary: "Connect an ad account with its API key, or replace its key",
        description: `OpenAI says which ad account the key belongs to. The key is stored encrypted and never answered back. ${OWNER}`,
        body: ConnectDto,
        response: { schema: connectedSchema },
        errors: {
          409: "CHATGPT_ADS_ACCOUNT_TAKEN",
          422: "CHATGPT_ADS_REFUSED (details[0].field = KEY_INVALID, NO_ACCESS ...)",
          503: "CHATGPT_ADS_NOT_CONFIGURED",
        },
      },
      signedIn,
      connectLimit,
      c.connect,
    );
    this.delete(
      "/accounts/:accountId",
      {
        summary: "Disconnect an ad account",
        description: `Deletes the key and the synced numbers. Nothing changes in ChatGPT Ads. ${OWNER}`,
        params: AccountParamsDto,
        response: { schema: objectSchema },
        errors: NOT_FOUND,
      },
      signedIn,
      c.disconnect,
    );
    this.get(
      "/accounts/:accountId/report",
      {
        summary: "Everything the page shows for an account, a campaign or an ad group",
        description:
          "From our copy: totals, rates and daily series, the same for the previous period, and the rows of the " +
          "level below (campaigns, ad groups or ads). Money is in the ad account's currency.",
        params: AccountParamsDto,
        query: ReportQueryDto,
        response: { schema: objectSchema },
        errors: NOT_FOUND,
      },
      signedIn,
      c.report,
    );
    this.post(
      "/sync",
      {
        summary: "Queue a sync (answers 202 at once)",
        description: "Follow accounts[].lastSync in GET /status. Asking again while one runs returns that run.",
        body: SyncDto,
        response: { schema: runsSchema, description: "answered with HTTP 202: { runs }" },
        errors: { ...NOT_FOUND, 409: "CHATGPT_ADS_KEY_BROKEN", 429: "CHATGPT_ADS_TOO_MANY_SYNCS" },
      },
      signedIn,
      c.sync,
    );
    this.post(
      "/sync/on-open",
      {
        summary: "The page was opened: sync accounts whose data is older than 6 hours (answers 202 at once)",
        body: PropertyBodyDto,
        response: { schema: runsSchema, description: "answered with HTTP 202: { runs } queued or running" },
      },
      signedIn,
      c.syncOnOpen,
    );
  }
}
