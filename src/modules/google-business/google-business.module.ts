import type { Router } from "express";

import type { GianAi } from "../../integrations/gian/gian-ai.client.js";
import { GoogleOAuthClient } from "../../integrations/google-ads/google-oauth.client.js";
import type { GoogleBusinessConfig } from "../../integrations/google-business/google-business.config.js";
import { GoogleBusinessClient } from "../../integrations/google-business/google-business.client.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import { SecretBox } from "../../shared/utils/secret-box.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { GoogleBusinessController } from "./controllers/google-business.controller.js";
import { GoogleBusinessRepository } from "./repositories/google-business.repository.js";
import { GoogleBusinessRoutes } from "./routes/google-business.routes.js";
import { AutopilotWorker } from "./services/autopilot.worker.js";
import { GoogleBusinessService, type GoogleBusinessKit } from "./services/google-business.service.js";
import type { GoogleBusinessStore } from "./types/google-business.types.js";

const CALLBACK_PATH = "/api/v1/google-business/oauth/callback";
// what gian asked for: manage the listings and reviews, and who signed in
const SCOPES = ["openid", "email", "https://www.googleapis.com/auth/business.manage"].join(" ");

export interface GoogleBusinessModuleDeps {
  config: GoogleBusinessConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  /** writes the AI replies and charges the AI credits (gian) */
  ai: GianAi;
  /** this API's public URL: Google's redirect comes back here when GOOGLE_BUSINESS_REDIRECT_URI is empty */
  publicUrl: string;
  /** pages allowed to call this API: the sign-in window may also report back to these */
  corsOrigins: readonly string[];
  overrides?: {
    store?: GoogleBusinessStore;
    /** null: Google not configured */
    kit?: GoogleBusinessKit | null;
    now?: () => Date;
  };
}

/** Google reviews of a client's Business Profile listings (was gian's /api/v1/seo/*). See README.md. */
export class GoogleBusinessModule implements AppModule {
  readonly name = "google-business";
  readonly router: Router;
  readonly autopilot: AutopilotWorker;
  private readonly store: GoogleBusinessStore;
  private readonly runAutopilot: boolean;

  constructor({ config, logger, auth, ai, publicUrl, corsOrigins, overrides = {} }: GoogleBusinessModuleDeps) {
    this.store = overrides.store ?? new GoogleBusinessRepository();
    const kit = overrides.kit !== undefined ? overrides.kit : GoogleBusinessModule.kit(config, publicUrl, logger);
    const dashboard = {
      origin: new URL(config.GOOGLE_BUSINESS_DASHBOARD_URL).origin,
      allowed: corsOrigins.filter((origin) => origin !== "*"),
    };
    const service = new GoogleBusinessService(kit, this.store, ai, dashboard, logger, overrides.now);
    this.autopilot = new AutopilotWorker(this.store, service, ai, logger, overrides.now);
    this.runAutopilot = config.GOOGLE_BUSINESS_AUTOPILOT;
    this.router = new GoogleBusinessRoutes(new GoogleBusinessController(service), auth, {
      callback: RateLimiter.create({ windowMs: 60_000, limit: 30 }),
      sync: RateLimiter.create({ windowMs: 60_000, limit: 20 }),
      ai: RateLimiter.create({ windowMs: 60_000, limit: 30 }),
    }).router;
  }

  async init(): Promise<void> {
    if (this.store instanceof GoogleBusinessRepository) await this.store.ensureIndexes();
    if (this.runAutopilot) this.autopilot.start();
  }

  async shutdown(): Promise<void> {
    this.autopilot.stop();
  }

  private static kit(config: GoogleBusinessConfig, publicUrl: string, logger: Logger): GoogleBusinessKit | null {
    const {
      GOOGLE_BUSINESS_CLIENT_ID: id,
      GOOGLE_BUSINESS_CLIENT_SECRET: secret,
      GOOGLE_BUSINESS_TOKEN_SECRET: sealKey,
    } = config;
    if (!id || !secret || !sealKey) {
      if (id || secret || sealKey) {
        logger.warn(
          "Google reviews need GOOGLE_BUSINESS_CLIENT_ID, _CLIENT_SECRET and _TOKEN_SECRET; one is missing, so they are off",
        );
      }
      return null;
    }
    const redirect = config.GOOGLE_BUSINESS_REDIRECT_URI ?? `${publicUrl.replace(/\/+$/, "")}${CALLBACK_PATH}`;
    return {
      oauth: new GoogleOAuthClient(id, secret, redirect, SCOPES),
      api: new GoogleBusinessClient(),
      box: new SecretBox(sealKey),
    };
  }
}
