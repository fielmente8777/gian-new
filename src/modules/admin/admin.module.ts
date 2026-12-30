import type { Router } from "express";

import { GoogleIdTokenVerifier } from "../../integrations/google/google-id-token.verifier.js";
import type { Mailer } from "../../integrations/mail/mailer.js";
import type { EventBus } from "../../shared/events/event-bus.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import {
  RefreshTokenRepository,
  RefreshTokenService,
  type AuthConfig,
  type GoogleIdentityVerifier,
  type RefreshTokenStore,
} from "../auth/index.js";
import type { AiCreditsPort } from "../ai-credits/index.js";
import type { BillingPort } from "../billing/index.js";
import type { ClientArchivePort, ClientTrashPort } from "../client-archive/index.js";
import { MemoryReportSettings, type HotelNotificationsPort, type ReportSettingsPort } from "../hotel-notifications/index.js";
import type { StaffGoogleAdsService } from "../google-ads/index.js";
import type { StaffAnalyticsReportsService } from "../google-analytics/index.js";
import type { AppUsageReports } from "../../integrations/google-analytics/app-usage.client.js";
import type { AppAssetsPort } from "../app-assets/index.js";
import type { BusinessCategoriesPort } from "../business-categories/index.js";
import { ReportCache } from "../google-analytics/index.js";
import type { IntegrationsPort } from "../integrations/index.js";
import type { MetaPagesPort } from "../meta-pages/index.js";
import type { TeamPort } from "../team/index.js";
import type { ViewersPort } from "../viewers/index.js";
import type { TradeDirectoryPort } from "../trade-directory/index.js";
import { AdminClientTeamController } from "./controllers/admin-client-team.controller.js";
import { AdminClientViewersController } from "./controllers/admin-client-viewers.controller.js";
import { AdminClientTeamRoutes } from "./routes/admin-client-team.routes.js";
import { AdminBookingEngineRoutes } from "./routes/admin-booking-engine.routes.js";
import { AdminGuestRequestsRoutes } from "./routes/admin-guest-requests.routes.js";
import { AdminGuestRequestsController } from "./controllers/admin-guest-requests.controller.js";
import { AdminGuestRequestsService } from "./services/admin-guest-requests.service.js";
import { AdminBookingEngineController } from "./controllers/admin-booking-engine.controller.js";
import { AdminBookingEngineService } from "./services/admin-booking-engine.service.js";
import type { EngineListingService, EngineSettingsService } from "../booking-engine/index.js";
import type { GuestRequestsPort } from "../guest-requests/index.js";
import { AdminRecordsController } from "./controllers/admin-records.controller.js";
import { ClientProductsRepository, type ClientProductsStore } from "./repositories/client-products.repository.js";
import { AdminClientProductsRoutes, AdminEngineListingRoutes } from "./routes/admin-records.routes.js";
import { AdminClientProductsService } from "./services/admin-client-products.service.js";
import { AdminEngineListingService } from "./services/admin-engine-listing.service.js";
import { AdminClientViewersRoutes } from "./routes/admin-client-viewers.routes.js";
import { AdminClientTeamService } from "./services/admin-client-team.service.js";
import { AdminClientViewersService } from "./services/admin-client-viewers.service.js";
import { AdminTradeDirectoryController } from "./controllers/admin-trade-directory.controller.js";
import { AdminTradeDirectoryRoutes } from "./routes/admin-trade-directory.routes.js";
import { AdminTradeDirectoryService } from "./services/admin-trade-directory.service.js";
import type { RenewalReminderService } from "../renewal-reminders/index.js";
import type { SubscriptionsPort } from "../subscriptions/index.js";
import type { ProfilesPort } from "../profiles/index.js";
import type { UsersPort } from "../users/index.js";
import type { AdminConfig } from "./config/admin.config.js";
import { AdminAiCreditsController } from "./controllers/admin-ai-credits.controller.js";
import { AdminAuditController } from "./controllers/admin-audit.controller.js";
import { AdminClientDeletionsController } from "./controllers/admin-client-deletions.controller.js";
import { AdminBillingController } from "./controllers/admin-billing.controller.js";
import { AdminAuthController } from "./controllers/admin-auth.controller.js";
import { AdminClientsController } from "./controllers/admin-clients.controller.js";
import { AdminAppAssetsController } from "./controllers/admin-app-assets.controller.js";
import { AdminAppUsageController } from "./controllers/admin-app-usage.controller.js";
import { AdminBusinessCategoriesController } from "./controllers/admin-business-categories.controller.js";
import { AdminClientIntegrationsController } from "./controllers/admin-client-integrations.controller.js";
import { AdminCampaignSenderController } from "./controllers/admin-campaign-sender.controller.js";
import { AdminGoogleAdsController } from "./controllers/admin-google-ads.controller.js";
import { AdminMetaPagesController } from "./controllers/admin-meta-pages.controller.js";
import { AdminRemindersController } from "./controllers/admin-reminders.controller.js";
import { AdminZohoBooksExtrasController } from "./controllers/admin-zoho-books-extras.controller.js";
import { AdminZohoBooksController } from "./controllers/admin-zoho-books.controller.js";
import { AdminZohoController } from "./controllers/admin-zoho.controller.js";
import { AdminSubscriptionsController } from "./controllers/admin-subscriptions.controller.js";
import { AdminRefreshCookie } from "./controllers/admin-refresh-cookie.js";
import { AdminTeamController } from "./controllers/admin-team.controller.js";
import { AdminTeamPhonesController } from "./controllers/admin-team-phones.controller.js";
import { AdminEmailChecksController } from "./controllers/admin-email-checks.controller.js";
import { AdminAuthenticateMiddleware } from "./middlewares/admin-authenticate.middleware.js";
import { AdminAuditLogRepository } from "./repositories/admin-audit-log.repository.js";
import { EmailCheckSettingsRepository } from "./repositories/email-check-settings.repository.js";
import { AdminLoginChallengeRepository } from "./repositories/admin-login-challenge.repository.js";
import { AdminUserRepository } from "./repositories/admin-user.repository.js";
import { AdminAiCreditsRoutes } from "./routes/admin-ai-credits.routes.js";
import { AdminDashboardWalletRoutes, AdminWhatsappWalletRoutes } from "./routes/admin-whatsapp-wallet.routes.js";
import { AdminWhatsappWalletController } from "./controllers/admin-whatsapp-wallet.controller.js";
import { AdminWhatsappWalletService } from "./services/admin-whatsapp-wallet.service.js";
import { WhatsappWalletRepository } from "./repositories/whatsapp-wallet.repository.js";
import { AdminWhatsappPricesRoutes } from "./routes/admin-whatsapp-prices.routes.js";
import { AdminWhatsappPricesController } from "./controllers/admin-whatsapp-prices.controller.js";
import { AdminWhatsappPricesService } from "./services/admin-whatsapp-prices.service.js";
import { WhatsappPricesRepository } from "./repositories/whatsapp-prices.repository.js";
import type { WhatsappPricesStore } from "./types/whatsapp-prices.types.js";
import type { WhatsappWalletStore } from "./types/whatsapp-wallet.types.js";
import { AdminAuditRoutes } from "./routes/admin-audit.routes.js";
import { AdminClientDeletionsRoutes } from "./routes/admin-client-deletions.routes.js";
import { AdminBillingRoutes } from "./routes/admin-billing.routes.js";
import { AdminAuthRoutes } from "./routes/admin-auth.routes.js";
import { AdminClientsRoutes } from "./routes/admin-clients.routes.js";
import { AdminDashboardSwitchRoutes } from "./routes/admin-dashboard-switch.routes.js";
import { AdminDashboardSwitchController } from "./controllers/admin-dashboard-switch.controller.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { AdminAppAssetsRoutes } from "./routes/admin-app-assets.routes.js";
import { AdminAppUsageRoutes } from "./routes/admin-app-usage.routes.js";
import { AdminBusinessCategoriesRoutes } from "./routes/admin-business-categories.routes.js";
import { AdminClientIntegrationsRoutes } from "./routes/admin-client-integrations.routes.js";
import { AdminCampaignSenderRoutes } from "./routes/admin-campaign-sender.routes.js";
import { AdminGoogleAdsRoutes } from "./routes/admin-google-ads.routes.js";
import { AdminMetaPagesRoutes } from "./routes/admin-meta-pages.routes.js";
import { AdminRemindersRoutes } from "./routes/admin-reminders.routes.js";
import { AdminZohoBooksExtrasRoutes } from "./routes/admin-zoho-books-extras.routes.js";
import { AdminZohoBooksRoutes } from "./routes/admin-zoho-books.routes.js";
import { AdminZohoRoutes } from "./routes/admin-zoho.routes.js";
import { AdminSubscriptionsRoutes } from "./routes/admin-subscriptions.routes.js";
import { AdminTeamRoutes } from "./routes/admin-team.routes.js";
import { AdminTeamPhonesRoutes } from "./routes/admin-team-phones.routes.js";
import { AdminEmailChecksRoutes } from "./routes/admin-email-checks.routes.js";
import { AdminRoutes } from "./routes/admin.routes.js";
import { AdminAiCreditsService } from "./services/admin-ai-credits.service.js";
import { AdminAiPaymentLinksService } from "./services/admin-ai-payment-links.service.js";
import { AdminAuditDetailService } from "./services/admin-audit-detail.service.js";
import { AdminClientDeletionsService } from "./services/admin-client-deletions.service.js";
import { AdminSubscriptionHistoryService } from "./services/admin-subscription-history.service.js";
import { AdminAuditService } from "./services/admin-audit.service.js";
import { AdminDashboardActivityService } from "./services/admin-dashboard-activity.service.js";
import type { StaffActivitySink } from "../team/index.js";
import { AdminAuthService } from "./services/admin-auth.service.js";
import { AdminBillingService } from "./services/admin-billing.service.js";
import { AdminClientContactsService } from "./services/admin-client-contacts.service.js";
import {
  AdminClientsService,
  type ClientAccountIssuer,
  type ServiceControl,
} from "./services/admin-clients.service.js";
import { AdminAppAssetsService } from "./services/admin-app-assets.service.js";
import { AdminAppUsageService } from "./services/admin-app-usage.service.js";
import { AdminBusinessCategoriesService } from "./services/admin-business-categories.service.js";
import { AdminClientIntegrationsService } from "./services/admin-client-integrations.service.js";
import { AdminCampaignSenderService } from "./services/admin-campaign-sender.service.js";
import { CampaignSenderRepository } from "./repositories/campaign-sender.repository.js";
import { AdminGoogleAdsService } from "./services/admin-google-ads.service.js";
import { AdminMetaPagesService } from "./services/admin-meta-pages.service.js";
import { AdminRemindersService } from "./services/admin-reminders.service.js";
import { AdminZohoBooksExtrasService } from "./services/admin-zoho-books-extras.service.js";
import { AdminZohoBooksService } from "./services/admin-zoho-books.service.js";
import { AdminZohoService } from "./services/admin-zoho.service.js";
import { AdminSubscriptionsService } from "./services/admin-subscriptions.service.js";
import { AdminClientStates } from "./services/admin-client-states.service.js";
import { AdminOtpService } from "./services/admin-otp.service.js";
import { AdminSessionService } from "./services/admin-session.service.js";
import { AdminBulkClientsService } from "./services/admin-bulk-clients.service.js";
import { AdminInviteMailer } from "./services/admin-invite.mailer.js";
import { AdminTeamService } from "./services/admin-team.service.js";
import { AdminTeamPhonesService } from "./services/admin-team-phones.service.js";
import { AdminEmailChecksService } from "./services/admin-email-checks.service.js";
import { AdminTestAccounts } from "./services/admin-test-accounts.js";
import { AdminTokenService } from "./services/admin-token.service.js";
import type { AdminAuditStore, AdminUserStore, OtpChallengeStore } from "./types/admin.types.js";

const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60_000;

export interface AdminModuleDeps {
  config: AdminConfig;
  authConfig: AuthConfig;
  logger: Logger;
  events: EventBus;
  mailer: Mailer;
  /** hotel client profiles and accounts, owned by other modules */
  profiles: ProfilesPort;
  users: Pick<
    UsersPort,
    "findOwnerByNdid" | "ownerNdidsWithEmailDomains" | "ndidsByEmail" | "listByNdid" | "setPhone" | "ownersWithoutPhone"
  >;
  /** signs the hotel-dashboard token when staff open a client account (auth module) */
  clientAccounts: ClientAccountIssuer;
  /** the hotel login's middleware, for the dashboard account switcher; its routes are left out when absent (tests) */
  hotelAuth?: AuthenticateMiddleware;
  /** the switches and the enforcer (client-services module) */
  serviceControl: ServiceControl;
  subscriptions: SubscriptionsPort;
  /** deletes a client, archiving every record first (client-archive module) */
  clientArchive: ClientArchivePort;
  /** the temporary delete: hidden clients (client-archive module) */
  clientTrash: ClientTrashPort;
  /** each property's own lead alerts (hotel-notifications module) */
  hotelNotifications: HotelNotificationsPort;
  /** each property's monthly dashboard report email (hotel-notifications module); in memory when left out (tests) */
  reportSettings?: ReportSettingsPort;
  /** plans, prices, offers and payments (billing module) */
  billing: BillingPort;
  /** Facebook pages from the Meta sign-ins and the client each one's leads go to (meta-pages module) */
  metaPages: MetaPagesPort;
  /** Google Ads accounts, their clients, syncs and changes (google-ads module); its routes are left out when absent (tests) */
  googleAds?: StaffGoogleAdsService;
  /** a property's Google Analytics reports (google-analytics module); null: that page says "not set up" */
  analyticsReports?: Pick<StaffAnalyticsReportsService, "all"> | null;
  /** each property's apps: status, disconnects, Exotel keys, Meta sign-in links (integrations module); its routes are left out when absent (tests) */
  integrations?: IntegrationsPort;
  /** what kind of business each client is (business-categories module); its routes are left out when absent (tests) */
  businessCategories?: BusinessCategoriesPort;
  /** the mobile app's pictures and icons (app-assets module); its routes are left out when absent (tests) */
  appAssets?: AppAssetsPort;
  /** Google Analytics of Eazotel's own mobile app; left out or null: the page says "not set up" */
  appUsage?: AppUsageReports | null;
  /** renewal reminders by email and WhatsApp (renewal-reminders module) */
  reminders: RenewalReminderService;
  /** client AI wallets, prices and the OpenAI pool (ai-credits module) */
  aiCredits: AiCreditsPort;
  /** travel agent / partner directory (trade-directory module); its routes are left out when absent (tests) */
  tradeDirectory?: TradeDirectoryPort;
  /** hotel dashboard teams, welcome emails and the hotel activity log (team module); its routes are left out when absent (tests) */
  team?: TeamPort;
  /** a client's view-only logins (viewers module); its routes are left out when absent (tests) */
  viewers?: ViewersPort;
  /** each property's booking engine settings (booking-engine module); its routes are left out when absent (tests) */
  bookingEngine?: Pick<EngineSettingsService, "view" | "update">;
  /** guest requests and emergency alerts (guest-requests module); its routes are left out when absent (tests) */
  guestRequests?: GuestRequestsPort;
  /** who the booking engine's hotel search offers (booking-engine module); its routes are left out when absent (tests) */
  engineListing?: Pick<EngineListingService, "overview" | "setMode">;
  /** Tests replace the Mongo stores and Google with fakes. */
  overrides?: {
    admins?: AdminUserStore;
    challenges?: OtpChallengeStore;
    auditLog?: AdminAuditStore;
    refreshTokens?: RefreshTokenStore;
    google?: GoogleIdentityVerifier | null;
    clientProducts?: ClientProductsStore;
    /** gian's WhatsApp wallets and the record of staff changes */
    whatsappWallet?: WhatsappWalletStore;
    whatsappPrices?: WhatsappPricesStore;
    /** 0 in tests: re-read the test accounts and subscription states on every list */
    testAccountsCacheMs?: number;
  };
}

/**
 * The Eazotel staff console's backend. Staff live in admin_users, never in Zucks_users, and
 * get their own token audience and refresh cookie. See the README in this folder.
 */
export class AdminModule implements AppModule {
  readonly name = "admin";
  readonly router: Router;
  readonly authenticate: AdminAuthenticateMiddleware;
  /** what staff do inside a client's dashboard (team module reports it): written to the audit log */
  readonly dashboardActivity: StaffActivitySink;

  private readonly stores: {
    admins: AdminUserStore;
    challenges: OtpChallengeStore;
    auditLog: AdminAuditStore;
    clientProducts: ClientProductsStore;
    whatsappWallet: WhatsappWalletStore;
    whatsappPrices: WhatsappPricesStore;
  };

  constructor(deps: AdminModuleDeps) {
    const {
      config,
      authConfig,
      logger,
      events,
      mailer,
      profiles,
      users,
      clientAccounts,
      hotelAuth,
      serviceControl,
      subscriptions,
      clientArchive,
      clientTrash,
      hotelNotifications,
      reportSettings = new MemoryReportSettings(),
      billing,
      metaPages,
      googleAds,
      analyticsReports = null,
      integrations,
      businessCategories,
      appAssets,
      appUsage = null,
      reminders,
      aiCredits,
      tradeDirectory,
      team: hotelTeam,
      viewers,
      bookingEngine,
      engineListing,
      guestRequests,
      overrides = {},
    } = deps;

    this.stores = {
      admins: overrides.admins ?? new AdminUserRepository(),
      challenges: overrides.challenges ?? new AdminLoginChallengeRepository(),
      auditLog: overrides.auditLog ?? new AdminAuditLogRepository(),
      clientProducts: overrides.clientProducts ?? new ClientProductsRepository(),
      whatsappWallet: overrides.whatsappWallet ?? new WhatsappWalletRepository(),
      whatsappPrices: overrides.whatsappPrices ?? new WhatsappPricesRepository(),
    };
    const google =
      overrides.google !== undefined
        ? overrides.google
        : authConfig.AUTH_GOOGLE_CLIENT_IDS.length > 0
          ? new GoogleIdTokenVerifier(authConfig.AUTH_GOOGLE_CLIENT_IDS)
          : null;

    const tokens = new AdminTokenService(authConfig, config);
    // same rotation and theft detection as hotel logins; the audience keeps the two apart
    const refreshTokens = new RefreshTokenService(
      overrides.refreshTokens ?? new RefreshTokenRepository(),
      config.ADMIN_REFRESH_TTL_DAYS,
      config.ADMIN_JWT_AUDIENCE,
    );
    const sessions = new AdminSessionService(tokens, refreshTokens, this.stores.admins);
    const otp = new AdminOtpService(this.stores.challenges, mailer, config);
    const auth = new AdminAuthService(this.stores.admins, google, otp, events);
    this.authenticate = new AdminAuthenticateMiddleware(tokens, this.stores.admins);

    const audit = new AdminAuditService(this.stores.auditLog, logger);
    const dashboardActivity = new AdminDashboardActivityService(audit, profiles);
    this.dashboardActivity = (staff, account, lines) => dashboardActivity.record(staff, account, lines);
    const whatsappWallet = new AdminWhatsappWalletService(this.stores.whatsappWallet, profiles, audit);
    const whatsappPrices = new AdminWhatsappPricesService(this.stores.whatsappPrices, profiles, audit);
    const invites = new AdminInviteMailer(mailer, config.ADMIN_CONSOLE_URL, logger);
    const zohoBooks = new AdminZohoBooksService(billing, profiles, audit);
    const team = new AdminTeamService(this.stores.admins, audit, refreshTokens, invites);

    events.on("admin.login_denied", ({ email, reason, ip }) =>
      audit.record({ action: "login.denied", actorEmail: email, details: { reason }, ip }),
    );
    events.on("admin.login_code_sent", ({ adminId, email, ip }) =>
      audit.record({ action: "login.code_sent", actorId: adminId, actorEmail: email, ip }),
    );
    events.on("admin.logged_in", ({ adminId, email, ip }) =>
      audit.record({ action: "login.success", actorId: adminId, actorEmail: email, ip }),
    );

    const loginLimit = RateLimiter.create({
      windowMs: LOGIN_ATTEMPT_WINDOW_MS,
      limit: authConfig.AUTH_LOGIN_MAX_ATTEMPTS,
      skipSuccessfulRequests: true,
    });
    const testAccounts = new AdminTestAccounts(users, config.ADMIN_TEST_EMAIL_DOMAINS, overrides.testAccountsCacheMs);
    const clientStates = new AdminClientStates(subscriptions, profiles, overrides.testAccountsCacheMs);
    const clients = new AdminClientsService(
      profiles,
      users,
      audit,
      clientAccounts,
      serviceControl,
      clientArchive,
      hotelNotifications,
      clientTrash,
      testAccounts,
      clientStates,
    );
    const subscriptionsAdmin = new AdminSubscriptionsService(
      subscriptions,
      serviceControl,
      audit,
      () => clientTrash.ndids(),
      testAccounts,
    );
    const bulkClients = new AdminBulkClientsService(clients, subscriptionsAdmin, clientTrash, audit);

    const clientsController = new AdminClientsController(
      clients,
      bulkClients,
      new AdminClientContactsService(clients, users, hotelNotifications, reportSettings, audit, subscriptions),
    );

    this.router = new AdminRoutes(
      new AdminAuthRoutes(
        new AdminAuthController(auth, sessions, new AdminRefreshCookie(authConfig, config)),
        this.authenticate,
        loginLimit,
      ),
      new AdminTeamRoutes(new AdminTeamController(team), this.authenticate),
      new AdminClientsRoutes(clientsController, this.authenticate),
      ...(hotelAuth ? [new AdminDashboardSwitchRoutes(clientsController, new AdminDashboardSwitchController(clients, subscriptions), hotelAuth, this.authenticate)] : []),
      ...(hotelTeam
        ? [
            new AdminClientTeamRoutes(
              new AdminClientTeamController(new AdminClientTeamService(profiles, hotelTeam, this.stores.auditLog, audit)),
              this.authenticate,
            ),
          ]
        : []),
      ...(viewers
        ? [
            new AdminClientViewersRoutes(
              new AdminClientViewersController(new AdminClientViewersService(profiles, viewers, audit)),
              this.authenticate,
            ),
          ]
        : []),
      ...(guestRequests
        ? [
            new AdminGuestRequestsRoutes(
              new AdminGuestRequestsController(new AdminGuestRequestsService(profiles, guestRequests, audit)),
              this.authenticate,
            ),
          ]
        : []),
      ...(bookingEngine
        ? [
            new AdminBookingEngineRoutes(
              new AdminBookingEngineController(new AdminBookingEngineService(profiles, bookingEngine, audit)),
              this.authenticate,
            ),
          ]
        : []),
      ...[
        new AdminRecordsController(
          new AdminClientProductsService(clients, subscriptions, this.stores.clientProducts, audit),
          engineListing ? new AdminEngineListingService(engineListing, audit) : null,
        ),
      ].flatMap((records) => [
        new AdminClientProductsRoutes(records, this.authenticate),
        ...(engineListing ? [new AdminEngineListingRoutes(records, this.authenticate)] : []),
      ]),
      new AdminTeamPhonesRoutes(
        new AdminTeamPhonesController(
          new AdminTeamPhonesService(profiles, users, hotelNotifications, clientTrash, audit),
        ),
        this.authenticate,
      ),
      new AdminSubscriptionsRoutes(
        new AdminSubscriptionsController(
          subscriptionsAdmin,
          new AdminSubscriptionHistoryService(this.stores.auditLog, billing),
        ),
        this.authenticate,
      ),
      new AdminBillingRoutes(new AdminBillingController(new AdminBillingService(billing, audit, testAccounts, clientStates)), this.authenticate),
      new AdminMetaPagesRoutes(
        new AdminMetaPagesController(new AdminMetaPagesService(metaPages, profiles, audit)),
        this.authenticate,
      ),
      ...(googleAds
        ? [
            new AdminGoogleAdsRoutes(
              new AdminGoogleAdsController(new AdminGoogleAdsService(googleAds, profiles, audit, clientStates, undefined, analyticsReports)),
              this.authenticate,
            ),
          ]
        : []),
      ...(businessCategories
        ? [
            new AdminBusinessCategoriesRoutes(
              new AdminBusinessCategoriesController(new AdminBusinessCategoriesService(businessCategories, profiles, audit)),
              this.authenticate,
            ),
          ]
        : []),
      new AdminAppUsageRoutes(
        new AdminAppUsageController(new AdminAppUsageService(appUsage, new ReportCache(), new ReportCache(60_000))),
        this.authenticate,
      ),
      ...(appAssets
        ? [
            new AdminAppAssetsRoutes(
              new AdminAppAssetsController(new AdminAppAssetsService(appAssets, audit)),
              this.authenticate,
              appAssets.maxBytes,
            ),
          ]
        : []),
      ...(integrations
        ? [
            new AdminClientIntegrationsRoutes(
              new AdminClientIntegrationsController(new AdminClientIntegrationsService(integrations, profiles, audit)),
              this.authenticate,
            ),
          ]
        : []),
      new AdminCampaignSenderRoutes(
        new AdminCampaignSenderController(new AdminCampaignSenderService(new CampaignSenderRepository(), profiles, audit)),
        this.authenticate,
      ),
      // before AdminZohoRoutes: /admin/zoho/books/* must not fall into its /admin/zoho/* routes
      new AdminZohoBooksRoutes(new AdminZohoBooksController(zohoBooks), this.authenticate),
      new AdminZohoBooksExtrasRoutes(
        new AdminZohoBooksExtrasController(new AdminZohoBooksExtrasService(billing, zohoBooks)),
        this.authenticate,
      ),
      new AdminZohoRoutes(new AdminZohoController(new AdminZohoService(billing, profiles, audit)), this.authenticate),
      new AdminRemindersRoutes(
        new AdminRemindersController(new AdminRemindersService(reminders, audit, mailer.delivers)),
        this.authenticate,
      ),
      new AdminAiCreditsRoutes(
        new AdminAiCreditsController(
          new AdminAiCreditsService(aiCredits, profiles, audit, () => clientTrash.ndids(), clientStates),
          new AdminAiPaymentLinksService(billing.paymentLinks, profiles, audit),
        ),
        this.authenticate,
      ),
      new AdminWhatsappWalletRoutes(new AdminWhatsappWalletController(whatsappWallet, "console"), this.authenticate),
      new AdminWhatsappPricesRoutes(new AdminWhatsappPricesController(whatsappPrices), this.authenticate),
      ...(hotelAuth
        ? [new AdminDashboardWalletRoutes(new AdminWhatsappWalletController(whatsappWallet, "dashboard"), hotelAuth, this.authenticate)]
        : []),
      new AdminEmailChecksRoutes(
        new AdminEmailChecksController(new AdminEmailChecksService(new EmailCheckSettingsRepository(), profiles, audit)),
        this.authenticate,
      ),
      ...(tradeDirectory
        ? [
            new AdminTradeDirectoryRoutes(
              new AdminTradeDirectoryController(new AdminTradeDirectoryService(tradeDirectory, audit)),
              this.authenticate,
            ),
          ]
        : []),
      new AdminAuditRoutes(
        new AdminAuditController(
          audit,
          new AdminAuditDetailService(this.stores.auditLog, profiles, clientArchive),
          team,
        ),
        this.authenticate,
      ),
      new AdminClientDeletionsRoutes(
        new AdminClientDeletionsController(new AdminClientDeletionsService(clientArchive, audit)),
        this.authenticate,
      ),
    ).router;
  }

  /** Emails of the active super admins (who gets company-wide alerts, such as a low OpenAI pool). */
  async superAdminEmails(): Promise<string[]> {
    const team = await this.stores.admins.list();
    return team.filter((a) => a.role === "super_admin" && a.status === "active").map((a) => a.email);
  }

  async init(): Promise<void> {
    const { admins, challenges, auditLog, clientProducts, whatsappWallet } = this.stores;
    if (admins instanceof AdminUserRepository) await admins.ensureIndexes();
    if (challenges instanceof AdminLoginChallengeRepository) await challenges.ensureIndexes();
    if (auditLog instanceof AdminAuditLogRepository) await auditLog.ensureIndexes();
    if (clientProducts instanceof ClientProductsRepository) await clientProducts.ensureIndexes();
    if (whatsappWallet instanceof WhatsappWalletRepository) await whatsappWallet.ensureIndexes();
  }
}
