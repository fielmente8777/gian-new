import { Router } from "express";

import { GoogleOAuthClient } from "../../integrations/google-ads/google-oauth.client.js";
import type { GoogleAnalyticsConfig } from "../../integrations/google-analytics/google-analytics.config.js";
import { GoogleReportsClient } from "../../integrations/google-analytics/google-reports.client.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware, ServiceTokenMiddleware } from "../auth/index.js";
import { GoogleAnalyticsController } from "./controllers/google-analytics.controller.js";
import { ConnectSessionRepository } from "./repositories/connect-session.repository.js";
import { ConnectionRepository } from "./repositories/connection.repository.js";
import { GoogleAccountRepository } from "./repositories/google-account.repository.js";
import { SearchSiteRepository } from "./repositories/search-site.repository.js";
import { GoogleAnalyticsRoutes, GoogleAnalyticsServiceRoutes } from "./routes/google-analytics.routes.js";
import { AnalyticsService } from "./services/analytics.service.js";
import { ConnectService } from "./services/connect.service.js";
import { GoogleAccess, type GoogleKit } from "./services/google-access.js";
import { PropertyAccess } from "./services/property-access.js";
import { ReportCache } from "./services/report-cache.js";
import { SearchConsoleService } from "./services/search-console.service.js";
import { StaffAnalyticsReportsService } from "./services/staff-reports.service.js";
import type {
  ConnectionStore,
  ConnectSessionStore,
  GoogleAccountStore,
  HotelInfo,
  SearchSiteStore,
} from "./types/google-analytics.types.js";

const CALLBACK_PATH = "/api/v1/google/oauth/callback";
// the same permissions nexon asked for, so its saved sign-ins keep working here
const SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/analytics.readonly",
  "https://www.googleapis.com/auth/webmasters.readonly",
].join(" ");

export interface GoogleAnalyticsModuleDeps {
  config: GoogleAnalyticsConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  /** our own servers' shared-secret login (gian's monthly report); left out: no /internal/google routes */
  service?: ServiceTokenMiddleware;
  /** this API's public URL: Google's redirect comes back here when GOOGLE_ANALYTICS_REDIRECT_URI is empty */
  publicUrl: string;
  /** pages allowed to call this API: the sign-in window may also report back to these */
  corsOrigins: readonly string[];
  /** an account's properties and website; null when it doesn't exist */
  hotel: (ndid: string) => Promise<HotelInfo | null>;
  /** Tests replace the stores and Google with fakes. */
  overrides?: {
    connections?: ConnectionStore;
    accounts?: GoogleAccountStore;
    sites?: SearchSiteStore;
    sessions?: ConnectSessionStore;
    /** null: Google not configured */
    kit?: GoogleKit | null;
  };
}

/** A property's Google Analytics and Search Console (was nexon's /google/*). See README.md. */
export class GoogleAnalyticsModule implements AppModule {
  readonly name = "google-analytics";
  readonly router: Router;
  /** the same reports for the admin console, which checks who may see what itself */
  readonly staff: StaffAnalyticsReportsService;
  private readonly sessions: ConnectSessionStore;

  constructor({ config, logger, auth, service, publicUrl, corsOrigins, hotel, overrides = {} }: GoogleAnalyticsModuleDeps) {
    const connections = overrides.connections ?? new ConnectionRepository();
    const accounts = overrides.accounts ?? new GoogleAccountRepository();
    const sites = overrides.sites ?? new SearchSiteRepository();
    this.sessions = overrides.sessions ?? new ConnectSessionRepository();

    const kit = overrides.kit !== undefined ? overrides.kit : GoogleAnalyticsModule.kit(config, publicUrl);
    const google = new GoogleAccess(kit, accounts);
    const access = new PropertyAccess(hotel);
    const cache = new ReportCache();
    const dashboard = {
      origin: new URL(config.GOOGLE_ANALYTICS_DASHBOARD_URL).origin,
      allowed: corsOrigins.filter((origin) => origin !== "*"),
    };
    const connect = new ConnectService(google, access, connections, accounts, this.sessions, dashboard, logger);
    const analytics = new AnalyticsService(google, access, connections, cache);
    const search = new SearchConsoleService(google, access, connections, sites, cache);
    this.staff = new StaffAnalyticsReportsService(analytics, search);
    const controller = new GoogleAnalyticsController(connect, analytics, search);
    this.router = Router();
    this.router.use(new GoogleAnalyticsRoutes(controller, auth, RateLimiter.create({ windowMs: 60_000, limit: 30 })).router);
    if (service) this.router.use(new GoogleAnalyticsServiceRoutes(controller, service).router);
  }

  async init(): Promise<void> {
    if (this.sessions instanceof ConnectSessionRepository) await this.sessions.ensureIndexes();
  }

  private static kit(config: GoogleAnalyticsConfig, publicUrl: string): GoogleKit | null {
    const { GOOGLE_ANALYTICS_CLIENT_ID: id, GOOGLE_ANALYTICS_CLIENT_SECRET: secret } = config;
    if (!id || !secret) return null;
    const redirect = config.GOOGLE_ANALYTICS_REDIRECT_URI ?? `${publicUrl.replace(/\/+$/, "")}${CALLBACK_PATH}`;
    return { oauth: new GoogleOAuthClient(id, secret, redirect, SCOPES), api: new GoogleReportsClient() };
  }
}
