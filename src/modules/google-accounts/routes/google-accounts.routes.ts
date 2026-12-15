import type { RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { GoogleAccountsController } from "../controllers/google-accounts.controller.js";
import {
  driveConnectSchema,
  driveStatusSchema,
  gmailConnectSchema,
  GmailConnectDto,
  OAuthCallbackQueryDto,
} from "../dtos/google-accounts.dto.js";

interface Limits {
  start: RequestHandler;
  callback: RequestHandler;
}

/** /api/v1/gmail/*: connect a property's Gmail (was gian /api/v1/gmail-leads/connect + /callback) */
export class GmailRoutes extends BaseRoutes {
  constructor(c: GoogleAccountsController, auth: AuthenticateMiddleware, limits: Limits) {
    super("/gmail", { tag: "Gmail" });
    this.post(
      "/connect",
      {
        summary: "Start connecting a property's Gmail",
        description:
          "Answers Google's sign-in page; open it in the same tab. Google sends the browser back to the property's Gmail page " +
          "(/dashboard/client/:hid/integration/gmail) with ?gmail=connected|cancelled|error. Owner or admin of the account only. " +
          "Disconnecting is POST /integrations/gmail/disconnect.",
        body: GmailConnectDto,
        response: { schema: gmailConnectSchema },
        errors: { 403: "INTEGRATIONS_OWNER_ONLY", 404: "INTEGRATION_PROPERTY_NOT_FOUND", 503: "GMAIL_NOT_CONFIGURED" },
      },
      auth.require(),
      limits.start,
      c.gmailConnect,
    );
    this.get(
      "/oauth/callback",
      {
        summary: "Google sends the browser here (not called by apps)",
        description: "Redirects (302) to the dashboard with the outcome in ?gmail=.",
        query: OAuthCallbackQueryDto,
        envelope: false,
      },
      limits.callback,
      c.gmailCallback,
    );
  }
}

/** /api/v1/google-drive/*: connect a client's Google Drive for media imports (was gian /api/v1/knowledgebase/media/google/*) */
export class GoogleDriveRoutes extends BaseRoutes {
  constructor(c: GoogleAccountsController, auth: AuthenticateMiddleware, limits: Limits) {
    super("/google-drive", { tag: "Google Drive" });
    const signedIn = auth.require();
    this.get(
      "/status",
      {
        summary: "Is the client's Google Drive connected",
        description: "The import itself still runs on gian and reads this same connection.",
        response: { schema: driveStatusSchema },
      },
      signedIn,
      c.driveStatus,
    );
    this.post(
      "/connect",
      {
        summary: "Start connecting Google Drive",
        description:
          "Open `authUrl` in a popup. That window sends the page that opened it `{ type: 'google-drive-oauth', status: 'connected' | 'error', message }` " +
          "with postMessage, then closes.",
        response: { schema: driveConnectSchema },
        errors: { 503: "GOOGLE_DRIVE_NOT_CONFIGURED" },
      },
      signedIn,
      limits.start,
      c.driveConnect,
    );
    this.get(
      "/oauth/callback",
      {
        summary: "Google sends the sign-in window here (not called by apps)",
        description: "Answers a small HTML page.",
        query: OAuthCallbackQueryDto,
        envelope: false,
      },
      limits.callback,
      c.driveCallback,
    );
    this.delete(
      "/connection",
      {
        summary: "Disconnect Google Drive",
        description: "Deletes the saved sign-in and asks Google to forget it. Folders shared by link still import.",
      },
      signedIn,
      limits.start,
      c.driveDisconnect,
    );
  }
}
