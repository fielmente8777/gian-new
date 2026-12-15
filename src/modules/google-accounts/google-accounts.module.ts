import { Router } from "express";

import {
  GoogleAccountProbeClient,
  type GoogleAccountProbe,
} from "../../integrations/google-accounts/google-account-probe.client.js";
import type { GoogleAccountsConfig } from "../../integrations/google-accounts/google-accounts.config.js";
import { GoogleOAuthClient } from "../../integrations/google-ads/google-oauth.client.js";
import { GianTokenCipher } from "../../integrations/gian/gian-token-cipher.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { GoogleAccountsController } from "./controllers/google-accounts.controller.js";
import { GoogleAccountsRepository } from "./repositories/google-accounts.repository.js";
import { GmailRoutes, GoogleDriveRoutes } from "./routes/google-accounts.routes.js";
import {
  DRIVE_SCOPE,
  GoogleAccountsService,
  type GoogleProductKit,
  type PropertiesOf,
} from "./services/google-accounts.service.js";
import type { GoogleAccountsStore } from "./types/google-accounts.types.js";

const GMAIL_CALLBACK = "/api/v1/gmail/oauth/callback";
const DRIVE_CALLBACK = "/api/v1/google-drive/oauth/callback";
// what gian asked for, plus who signed in
const GMAIL_SCOPES = "openid email https://www.googleapis.com/auth/gmail.readonly";
const DRIVE_SCOPES = `openid email ${DRIVE_SCOPE}`;

export interface GoogleAccountsModuleDeps {
  config: GoogleAccountsConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  properties: PropertiesOf;
  /** this API's public URL: Google's redirects come back here when the *_REDIRECT_URI are empty */
  publicUrl: string;
  /** pages allowed to call this API: a sign-in may report back to these */
  corsOrigins: readonly string[];
  overrides?: {
    store?: GoogleAccountsStore;
    /** null: that product not configured */
    gmail?: GoogleProductKit | null;
    drive?: GoogleProductKit | null;
    probe?: GoogleAccountProbe;
  };
}

/** Connecting Gmail (per property) and Google Drive (per client) with Google. See README.md. */
export class GoogleAccountsModule implements AppModule {
  readonly name = "google-accounts";
  readonly router: Router;
  private readonly store: GoogleAccountsStore;

  constructor({ config, logger, auth, properties, publicUrl, corsOrigins, overrides = {} }: GoogleAccountsModuleDeps) {
    this.store = overrides.store ?? new GoogleAccountsRepository();
    const base = publicUrl.replace(/\/+$/, "");
    const kit = (cipher: GianTokenCipher | null, redirect: string, scopes: string, what: string, keyName: string) => {
      const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = config;
      if (id && secret && cipher) return { oauth: new GoogleOAuthClient(id, secret, redirect, scopes), cipher };
      if (id || secret || cipher)
        logger.warn(
          `${what} needs GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and ${keyName}; one is missing, so it is off`,
        );
      return null;
    };
    const gmail =
      overrides.gmail !== undefined
        ? overrides.gmail
        : kit(
            GianTokenCipher.gmail(config.GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY),
            config.GOOGLE_GMAIL_REDIRECT_URI ?? `${base}${GMAIL_CALLBACK}`,
            GMAIL_SCOPES,
            "Gmail connect",
            "GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY",
          );
    const drive =
      overrides.drive !== undefined
        ? overrides.drive
        : kit(
            GianTokenCipher.secretBox(config.GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY),
            config.GOOGLE_DRIVE_REDIRECT_URI ?? `${base}${DRIVE_CALLBACK}`,
            DRIVE_SCOPES,
            "Google Drive connect",
            "GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY",
          );
    const service = new GoogleAccountsService(
      { gmail, drive, probe: overrides.probe ?? new GoogleAccountProbeClient() },
      this.store,
      properties,
      {
        origin: new URL(config.GOOGLE_ACCOUNTS_DASHBOARD_URL).origin,
        allowed: corsOrigins.filter((origin) => origin !== "*"),
      },
      logger,
    );
    const controller = new GoogleAccountsController(service);
    const limits = {
      start: RateLimiter.create({ windowMs: 60_000, limit: 20 }),
      callback: RateLimiter.create({ windowMs: 60_000, limit: 30 }),
    };
    this.router = Router();
    this.router.use(new GmailRoutes(controller, auth, limits).router);
    this.router.use(new GoogleDriveRoutes(controller, auth, limits).router);
  }

  async init(): Promise<void> {
    if (this.store instanceof GoogleAccountsRepository) await this.store.ensureIndexes();
  }
}
