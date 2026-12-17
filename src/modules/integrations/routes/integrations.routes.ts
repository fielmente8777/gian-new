import type { RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { IntegrationsController } from "../controllers/integrations.controller.js";
import {
  disconnectResultSchema,
  HotelAppParamsDto,
  hotelStatusSchema,
  MetaCallbackQueryDto,
  MetaVerifyQueryDto,
  OtpLessKeysDto,
  otpLessResultSchema,
  PropertyBodyDto,
  PropertyQueryDto,
} from "../dtos/integrations.dto.js";
import { z } from "zod";

const OWNER = "Owner or admin of the account only (403 INTEGRATIONS_OWNER_ONLY).";

/** /api/v1/integrations/*: the hotel dashboard's Integrations page. */
export class IntegrationsRoutes extends BaseRoutes {
  constructor(c: IntegrationsController, auth: AuthenticateMiddleware, limit: RequestHandler) {
    super("/integrations", { tag: "Integrations" });
    const signedIn = auth.require();

    this.get(
      "/",
      {
        summary: "Which apps are connected to a property",
        description:
          "Read from each app's own records (not gian's flags). `hid` defaults to the first property the user may open. apps.<app>.warnings lists problems such as Meta pages whose leads are not saved.",
        query: PropertyQueryDto,
        response: { schema: hotelStatusSchema },
        errors: { 404: "INTEGRATION_PROPERTY_NOT_FOUND" },
      },
      signedIn,
      c.status,
    );
    this.post(
      "/:app/disconnect",
      {
        summary: "Disconnect an app from a property",
        description: `app: meta_leads, exotel, gmail or google_analytics. Really stops the app (Meta pages unlinked, Exotel keys deleted when no property uses them, Gmail sync stopped). WhatsApp still disconnects through gian. ${OWNER}`,
        params: HotelAppParamsDto,
        body: PropertyBodyDto,
        response: { schema: disconnectResultSchema },
        errors: { 404: "INTEGRATION_PROPERTY_NOT_FOUND" },
      },
      signedIn,
      limit,
      c.disconnect,
    );
    this.post(
      "/otpless",
      {
        summary: "Connect OTPless (save its client id and secret) for a property",
        description: `Replaces nexon's POST /otp/connect. Keys are kept per account (nexon's OTPLess record); the property's integrations.optless flag is turned on. The secret is never sent back. ${OWNER}`,
        body: OtpLessKeysDto,
        response: { schema: otpLessResultSchema },
        errors: { 404: "INTEGRATION_PROPERTY_NOT_FOUND" },
      },
      signedIn,
      limit,
      c.connectOtpLess,
    );
    this.post(
      "/meta/start",
      {
        summary: "Start Sign in with Meta for a property (when it runs on this server)",
        description: `Answers Meta's consent page URL. Meta sends the browser back to the dashboard's Meta Lead Ads page with ?meta=connected|cancelled|expired|no_pages|failed. 503 META_NOT_CONFIGURED while sign-in still runs through gian (capabilities.metaSignIn false). ${OWNER}`,
        body: PropertyBodyDto,
        response: { schema: z.object({ url: z.string() }) },
        errors: { 503: "META_NOT_CONFIGURED" },
      },
      signedIn,
      limit,
      c.metaStart,
    );
  }
}

/** /api/v1/meta/*: Meta calls these, not screens. */
export class MetaRoutes extends BaseRoutes {
  constructor(c: IntegrationsController) {
    super("/meta", { tag: "Integrations" });
    this.get(
      "/oauth/callback",
      {
        summary: "Meta's redirect after Sign in with Meta",
        description: "Redirects (302) to the dashboard with the outcome in ?meta=. Off (503) until META_LOGIN_HERE.",
        query: MetaCallbackQueryDto,
        envelope: false,
        errors: { 503: "META_NOT_CONFIGURED" },
      },
      c.metaCallback,
    );
    this.get(
      "/webhook",
      {
        summary: "Meta's webhook subscription check",
        description: "Answers hub.challenge as text when hub.verify_token matches META_WEBHOOK_VERIFY_TOKEN.",
        query: MetaVerifyQueryDto,
        envelope: false,
        errors: { 403: "META_WEBHOOK_VERIFY_FAILED", 503: "META_NOT_CONFIGURED" },
      },
      c.metaVerify,
    );
    this.post(
      "/webhook",
      {
        summary: "Meta's webhook (lead forms, WhatsApp, Instagram), passed on to gian",
        description:
          "Checks X-Hub-Signature-256 over the exact body, then posts the same bytes and signature to gian. 502 when gian did not take it, so Meta retries.",
        envelope: false,
        errors: { 401: "META_WEBHOOK_SIGNATURE_INVALID", 503: "META_NOT_CONFIGURED" },
      },
      c.metaEvent,
    );
  }
}
