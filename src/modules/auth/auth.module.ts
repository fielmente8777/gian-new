import type { Router } from "express";

import { GoogleIdTokenVerifier } from "../../integrations/google/google-id-token.verifier.js";
import type { Mailer } from "../../integrations/mail/mailer.js";
import type { EventBus } from "../../shared/events/event-bus.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import { Duration } from "../../shared/utils/duration.js";
import type { UsersPort } from "../users/index.js";
import type { AuthConfig } from "./config/auth.config.js";
import { LOGIN_ATTEMPT_WINDOW_MS } from "./constants/auth.constants.js";
import { AuthController } from "./controllers/auth.controller.js";
import { AuthLegacyController } from "./controllers/auth.legacy.controller.js";
import { JwksController } from "./controllers/jwks.controller.js";
import { RefreshCookie } from "./controllers/refresh-cookie.js";
import { AuthLegacyMapper } from "./mappers/auth.legacy.mapper.js";
import { AuthenticateMiddleware } from "./middlewares/authenticate.middleware.js";
import { CredentialRepository } from "./repositories/credential.repository.js";
import { LoginChallengeRepository } from "./repositories/login-challenge.repository.js";
import { RefreshTokenRepository } from "./repositories/refresh-token.repository.js";
import { AuthLegacyRoutes } from "./routes/auth.legacy.routes.js";
import { AuthRoutes } from "./routes/auth.routes.js";
import { JwksRoutes } from "./routes/jwks.routes.js";
import { AuthService } from "./services/auth.service.js";
import { CredentialService } from "./services/credential.service.js";
import { LoginCodeMailer } from "./services/login-code.mailer.js";
import { LoginCodeService } from "./services/login-code.service.js";
import { LoginFlowService } from "./services/login-flow.service.js";
import { LegacyTokenService } from "./services/legacy-token.service.js";
import { PasswordService } from "./services/password.service.js";
import { RefreshTokenService } from "./services/refresh-token.service.js";
import { SessionService } from "./services/session.service.js";
import { ClientAccountTokens } from "./services/client-account-tokens.js";
import { StaffPolicy } from "./services/staff.policy.js";
import { TokenService } from "./services/token.service.js";
import { AccessTokenStrategy } from "./strategies/access-token.strategy.js";
import { GoogleStrategy } from "./strategies/google.strategy.js";
import { LegacyTokenStrategy } from "./strategies/legacy-token.strategy.js";
import { PasswordStrategy } from "./strategies/password.strategy.js";
import type { TokenStrategy } from "./strategies/token.strategy.js";
import type {
  CredentialStore,
  GoogleIdentityVerifier,
  LoginChallengeStore,
  RefreshTokenStore,
} from "./types/auth.types.js";

export interface AuthModuleDeps {
  config: AuthConfig;
  logger: Logger;
  events: EventBus;
  users: UsersPort;
  /** sends the login, sign-up and password-reset codes */
  mailer: Mailer;
  /** an active admin console user? (asked at sign-in: the admin module is built after this one) */
  isAdminTeam?: (email: string) => Promise<boolean>;
  /** Tests replace the Mongo stores and Google with fakes. */
  overrides?: {
    credentials?: CredentialStore;
    refreshTokens?: RefreshTokenStore;
    challenges?: LoginChallengeStore;
    google?: GoogleIdentityVerifier | null;
  };
}

/**
 * Builds every class of the auth module (its own small container) and exposes:
 * - `authenticate`: the middleware other modules protect their routes with;
 * - `tokens`: to verify access tokens elsewhere (e.g. websockets);
 * - the routers: /api/v1/auth/*, /.well-known/jwks.json and the old nexon login paths.
 */
export class AuthModule implements AppModule {
  readonly name = "auth";
  readonly router: Router;
  /** for the admin console: a short token to open a hotel's dashboard as that hotel */
  readonly clientAccountTokens: ClientAccountTokens;
  readonly rootRouter: Router;
  readonly legacyRouter?: Router;
  readonly authenticate: AuthenticateMiddleware;
  readonly tokens: TokenService;
  /**
   * Signs a person out of every device (their refresh tokens stop working at once). The team
   * module calls it when an owner changes a member's password or removes them.
   */
  readonly endAllSessions: (userId: string) => Promise<void>;

  private readonly stores: {
    credentials: CredentialStore;
    refreshTokens: RefreshTokenStore;
    challenges: LoginChallengeStore;
  };

  constructor(private readonly deps: AuthModuleDeps) {
    const { config, logger, events, users, mailer, overrides = {} } = deps;

    // storage
    this.stores = {
      credentials: overrides.credentials ?? new CredentialRepository(),
      refreshTokens: overrides.refreshTokens ?? new RefreshTokenRepository(),
      challenges: overrides.challenges ?? new LoginChallengeRepository(),
    };
    const google =
      overrides.google !== undefined
        ? overrides.google
        : config.AUTH_GOOGLE_CLIENT_IDS.length > 0
          ? new GoogleIdTokenVerifier(config.AUTH_GOOGLE_CLIENT_IDS)
          : null;
    if (!google) logger.warn("AUTH_GOOGLE_CLIENT_IDS is empty: Google sign-in (and so staff login) is off");

    // services
    this.tokens = new TokenService(config);
    const legacyTokens = new LegacyTokenService(config);
    const staffPolicy = new StaffPolicy(config.AUTH_STAFF_EMAIL_DOMAINS);
    const passwords = new PasswordService(config.AUTH_BCRYPT_ROUNDS);
    const credentials = new CredentialService(
      this.stores.credentials,
      users,
      passwords,
      config.AUTH_LEGACY_PASSWORD_SYNC,
    );
    const refreshTokens = new RefreshTokenService(
      this.stores.refreshTokens,
      config.AUTH_REFRESH_TTL_DAYS,
      config.AUTH_JWT_AUDIENCE,
    );
    const sessions = new SessionService(this.tokens, refreshTokens, users, staffPolicy);
    this.endAllSessions = (userId) => sessions.endAll(userId, "team_change");
    this.clientAccountTokens = new ClientAccountTokens(legacyTokens, Duration.toSeconds(config.AUTH_IMPERSONATION_TTL));
    const passwordLogin = new PasswordStrategy(users, credentials, passwords);
    const googleLogin = new GoogleStrategy(users, google, staffPolicy);
    // the old nexon login paths: one step, no code (old clients cannot show a code screen)
    const auth = new AuthService(users, passwordLogin, googleLogin, credentials, sessions, events);
    // the new API: every login, sign-up and password reset ends with an emailed code
    const codes = new LoginCodeService(
      this.stores.challenges,
      new LoginCodeMailer(mailer),
      {
        ttlSeconds: config.AUTH_OTP_TTL_SECONDS,
        maxAttempts: config.AUTH_OTP_MAX_ATTEMPTS,
        resendSeconds: config.AUTH_OTP_RESEND_SECONDS,
        maxSends: config.AUTH_OTP_MAX_SENDS,
        maxPerHour: config.AUTH_OTP_MAX_PER_HOUR,
      },
      logger,
    );
    const flow = new LoginFlowService(users, passwordLogin, googleLogin, credentials, codes, sessions, events, staffPolicy);

    // request authentication: our tokens always, old nexon tokens while the secret is set
    const strategies: TokenStrategy[] = [new AccessTokenStrategy(this.tokens)];
    if (legacyTokens.enabled) strategies.push(new LegacyTokenStrategy(legacyTokens, users));
    this.authenticate = new AuthenticateMiddleware(strategies);

    // HTTP
    const loginLimit = (onLimit?: Parameters<typeof RateLimiter.create>[0]["onLimit"]) =>
      RateLimiter.create({
        windowMs: LOGIN_ATTEMPT_WINDOW_MS,
        limit: config.AUTH_LOGIN_MAX_ATTEMPTS,
        skipSuccessfulRequests: true,
        key: (req) =>
          String(req.body?.email ?? req.body?.emailId ?? "")
            .trim()
            .toLowerCase(),
        onLimit,
      });

    const emailOrChallenge = (req: { body?: Record<string, unknown> }) =>
      String(req.body?.email ?? req.body?.challengeId ?? "")
        .trim()
        .toLowerCase();
    const opensClients = async (email: string) =>
      staffPolicy.isStaffEmail(email) && ((await deps.isAdminTeam?.(email.trim().toLowerCase())) ?? false);
    this.router = new AuthRoutes(
      new AuthController(
        auth,
        flow,
        sessions,
        new RefreshCookie(config),
        new Set(config.AUTH_LOGIN_CODE_METHODS),
        opensClients,
      ),
      this.authenticate,
      {
        login: loginLimit(),
        codes: RateLimiter.create({
          windowMs: LOGIN_ATTEMPT_WINDOW_MS,
          limit: config.AUTH_OTP_REQUEST_LIMIT,
          key: emailOrChallenge,
        }),
        verify: RateLimiter.create({
          windowMs: LOGIN_ATTEMPT_WINDOW_MS,
          limit: config.AUTH_OTP_VERIFY_FAILURE_LIMIT,
          skipSuccessfulRequests: true,
        }),
      },
    ).router;
    this.rootRouter = new JwksRoutes(new JwksController(this.tokens)).router;

    if (legacyTokens.enabled) {
      const legacyLimit = loginLimit((_req, res) => {
        res.status(429).json({ ...AuthLegacyMapper.failure(), Message: "Too many attempts, try again in 15 minutes" });
      });
      const legacyController = new AuthLegacyController(auth, legacyTokens, users, logger);
      this.legacyRouter = new AuthLegacyRoutes(legacyController, this.authenticate, legacyLimit).router;
    } else {
      logger.warn(
        "AUTH_LEGACY_JWT_SECRET is not set: old nexon tokens are rejected and the legacy login paths are off",
      );
    }
  }

  /** Builds the indexes of the module's own collections (new, small: safe to run on every start). */
  async init(): Promise<void> {
    const { credentials, refreshTokens, challenges } = this.stores;
    if (credentials instanceof CredentialRepository) await credentials.ensureIndexes();
    if (refreshTokens instanceof RefreshTokenRepository) await refreshTokens.ensureIndexes();
    if (challenges instanceof LoginChallengeRepository) await challenges.ensureIndexes();
    this.deps.logger.debug("auth indexes ready");
  }
}
