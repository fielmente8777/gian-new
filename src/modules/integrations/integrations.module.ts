import { Router } from "express";

import type { MetaLogin } from "../../integrations/meta/meta-oauth.client.js";
import { WhatsAppBusinessClient, type WhatsAppBusiness } from "../../integrations/meta/whatsapp-business.client.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import type { MetaPagesPort } from "../meta-pages/index.js";
import type { IntegrationsConfig } from "./config/integrations.config.js";
import { IntegrationsController } from "./controllers/integrations.controller.js";
import { IntegrationRecordsRepository } from "./repositories/integration-records.repository.js";
import { IntegrationsRoutes, MetaRoutes } from "./routes/integrations.routes.js";
import { ExotelKeyCipher } from "./services/exotel-key-cipher.js";
import { IntegrationDisconnectService } from "./services/integration-disconnect.service.js";
import { IntegrationStatusService } from "./services/integration-status.service.js";
import { IntegrationsService, type PropertiesOf } from "./services/integrations.service.js";
import { MetaConnectService } from "./services/meta-connect.service.js";
import { MetaWebhookService, type Forward } from "./services/meta-webhook.service.js";
import type { IntegrationRecordsStore, IntegrationsPort } from "./types/integrations.types.js";

export interface IntegrationsModuleDeps {
  config: IntegrationsConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  metaPages: MetaPagesPort;
  /** Meta's sign-in calls (MetaOAuthClient), null when META_APP_ID / META_APP_SECRET are empty */
  metaLogin: MetaLogin | null;
  /** this API's public URL: Meta's redirect comes back to <this>/api/v1/meta/oauth/callback */
  publicUrl: string;
  properties: PropertiesOf;
  /** Tests replace the collections, Meta and gian with fakes. */
  overrides?: {
    records?: IntegrationRecordsStore;
    /** null: WhatsApp disconnect off */
    whatsApp?: WhatsAppBusiness | null;
    forward?: Forward;
  };
}

/**
 * The Integrations page: which apps each property has connected, read from the apps' own records,
 * and disconnects that really stop the app. Also Meta's sign-in and webhook, ready for when Meta is
 * moved off gian (both off until their env is set). See README.md in this folder.
 *
 * Owns no collection: reads and writes gian's and nexon's (integrations, hotelwhatsappaccounts,
 * exotels, gmailconnections, google_analytics ...) the same way their own code does.
 * Staff reach it through the admin module (`port`).
 */
export class IntegrationsModule implements AppModule {
  readonly name = "integrations";
  readonly router: Router;
  readonly port: IntegrationsPort;

  constructor(deps: IntegrationsModuleDeps) {
    const { config, logger, overrides = {} } = deps;
    const records = overrides.records ?? new IntegrationRecordsRepository();

    const whatsApp =
      overrides.whatsApp !== undefined
        ? overrides.whatsApp
        : config.META_SYSTEM_USER_TOKEN
          ? new WhatsAppBusinessClient(config.META_SYSTEM_USER_TOKEN, config.META_GRAPH_VERSION)
          : null;
    const metaConnect =
      config.META_LOGIN_HERE && deps.metaLogin && config.META_OAUTH_STATE_SECRET
        ? new MetaConnectService(
            deps.metaLogin,
            deps.metaPages,
            records,
            {
              redirectUri: `${deps.publicUrl.replace(/\/+$/, "")}/api/v1/meta/oauth/callback`,
              dashboardUrl: config.META_DASHBOARD_URL,
              stateSecret: config.META_OAUTH_STATE_SECRET,
              reviewNdids: config.META_REVIEW_NDIDS,
            },
            logger,
          )
        : null;
    if (config.META_LOGIN_HERE && !metaConnect) {
      logger.warn("META_LOGIN_HERE is on but META_APP_ID, META_APP_SECRET or META_OAUTH_STATE_SECRET is empty: sign-in stays off");
    }
    const metaWebhook =
      config.META_APP_SECRET && config.META_WEBHOOK_VERIFY_TOKEN && config.META_WEBHOOK_FORWARD_URL
        ? new MetaWebhookService(
            {
              appSecret: config.META_APP_SECRET,
              verifyToken: config.META_WEBHOOK_VERIFY_TOKEN,
              forwardUrl: config.META_WEBHOOK_FORWARD_URL,
            },
            logger,
            overrides.forward,
          )
        : null;

    const service = new IntegrationsService(
      new IntegrationStatusService(records, deps.metaPages),
      new IntegrationDisconnectService(records, deps.metaPages, whatsApp, logger),
      records,
      deps.properties,
      metaConnect,
      config.EXOTEL_ENCRYPTION_SECRET ? new ExotelKeyCipher(config.EXOTEL_ENCRYPTION_SECRET) : null,
      {
        whatsappDisconnect: whatsApp !== null,
        exotelKeys: Boolean(config.EXOTEL_ENCRYPTION_SECRET),
        metaSignIn: metaConnect !== null,
        metaUnsubscribe: deps.metaLogin !== null,
      },
    );
    this.port = service;

    const controller = new IntegrationsController(service, metaConnect, metaWebhook);
    // disconnects and sign-ins: a few a minute per person is plenty
    const limit = RateLimiter.create({ windowMs: 60_000, limit: 20 });
    this.router = Router();
    this.router.use(new IntegrationsRoutes(controller, deps.auth, limit).router);
    this.router.use(new MetaRoutes(controller).router);
  }
}
