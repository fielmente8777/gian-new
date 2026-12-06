import type { Router } from "express";

import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import type { UsersPort } from "../users/index.js";
import type { ViewersConfig } from "./config/viewers.config.js";
import { ViewersController } from "./controllers/viewers.controller.js";
import { ViewerAccountRepository } from "./repositories/viewer-account.repository.js";
import { ViewersRoutes } from "./routes/viewers.routes.js";
import { ViewerAccessPolicy } from "./services/viewer-access.policy.js";
import { ViewerActivity } from "./services/viewer-activity.service.js";
import { ViewerAccountsService, type PasswordHasher } from "./services/viewer-accounts.service.js";
import { ViewerGateway } from "./services/viewer-gateway.service.js";
import { ViewerSessionService, type PasswordChecker } from "./services/viewer-session.service.js";
import type {
  ActivityRecorder,
  BackendTokens,
  HotelLookup,
  ViewerAccountStore,
  ViewersPort,
  ViewerTokenSigner,
} from "./types/viewers.types.js";

export interface ViewersModuleDeps {
  config: ViewersConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  /** signs the view-only tokens (auth module's TokenService) */
  tokens: ViewerTokenSigner;
  /** nexon/gian tokens for the gateway's own calls (auth module's ClientAccountTokens) */
  backendTokens: BackendTokens;
  passwords: PasswordHasher & PasswordChecker;
  users: Pick<UsersPort, "createViewer" | "removeTeamMember" | "emailsInUse" | "updateTeamMember">;
  hotels: HotelLookup;
  /** the hotel activity log (team module) */
  activity: ActivityRecorder;
  /** this API's own URL: the gateway reads gian-new's Google Ads here (VIEWER_APP_URL wins) */
  publicUrl?: string;
  /** Tests replace the Mongo store and the network. */
  overrides?: { store?: ViewerAccountStore; fetch?: typeof fetch; now?: () => Date };
}

/**
 * View-only logins: a client's read-only sign-in for an outside party (an agency, an
 * auditor), managed from the admin console and by the hotel's owner / admins. See README.md.
 * Owns: viewer_accounts. Writes the login's row into Zucks_users (role "viewer").
 */
export class ViewersModule implements AppModule {
  readonly name = "viewers";
  readonly router?: Router;
  readonly port: ViewersPort;

  private readonly store: ViewerAccountStore;

  constructor(deps: ViewersModuleDeps) {
    const { config, logger, overrides = {} } = deps;
    const now = overrides.now ?? (() => new Date());
    this.store = overrides.store ?? new ViewerAccountRepository();

    const activity = new ViewerActivity(deps.activity);
    const gateway = new ViewerGateway(
      new ViewerAccessPolicy(),
      deps.backendTokens,
      { upstreams: { core: config.VIEWER_CORE_URL, node: config.VIEWER_NODE_URL, app: config.VIEWER_APP_URL ?? deps.publicUrl ?? "http://127.0.0.1" }, timeoutMs: config.VIEWER_UPSTREAM_TIMEOUT_MS },
      logger,
      overrides.fetch,
      activity,
    );
    const sessions = new ViewerSessionService(
      this.store,
      deps.users,
      deps.hotels,
      deps.passwords,
      deps.tokens,
      deps.activity,
      config.VIEWER_SESSION_TTL,
      now,
      (email) => gateway.isVisible(email),
    );
    const accounts = new ViewerAccountsService(
      this.store,
      deps.users,
      deps.hotels,
      deps.passwords,
      deps.activity,
      (id) => sessions.forget(id),
      now,
    );
    this.port = accounts;

    if (!config.VIEWERS_ENABLED) {
      logger.warn("VIEWERS_ENABLED=false: view-only logins are off");
      return;
    }

    this.router = new ViewersRoutes(new ViewersController(accounts, sessions, gateway, activity), deps.auth, {
      // the dashboard sends pages in batches; far above normal browsing
      report: RateLimiter.create({ windowMs: 60_000, limit: 60, key: (req) => (ViewersController.tokenOf(req) ?? "").slice(-24) }),
      // per login ID and address: guessing passwords stops after a few tries
      login: RateLimiter.create({
        windowMs: 15 * 60_000,
        limit: 10,
        skipSuccessfulRequests: true,
        key: (req) => String(req.body?.loginId ?? "").trim().toLowerCase(),
      }),
      manage: RateLimiter.create({ windowMs: 60_000, limit: 30 }),
      // a dashboard page makes many reads; keyed by the token so one login can't starve others
      gateway: RateLimiter.create({
        windowMs: 60_000,
        limit: config.VIEWER_REQUESTS_PER_MINUTE,
        key: (req) => (ViewersController.tokenOf(req) ?? "").slice(-24),
      }),
    }).router;
  }

  async init(): Promise<void> {
    if (this.store instanceof ViewerAccountRepository) await this.store.ensureIndexes();
  }
}
