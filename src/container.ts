import type { Config } from "./config/index.js";
import { AppUsageClient } from "./integrations/google-analytics/app-usage.client.js";
import { MailerFactory } from "./integrations/mail/mailer.js";
import { AdminModule } from "./modules/admin/index.js";
import { AnalyticsModule } from "./modules/analytics/index.js";
import { HomeLayoutModule } from "./modules/home-layout/index.js";
import { AiAccessModule } from "./modules/ai-access/index.js";
import { CallingModule } from "./modules/calling/index.js";
import { NotificationsModule } from "./modules/notifications/index.js";
import { AiCreditsModule, InsufficientCreditsError } from "./modules/ai-credits/index.js";
import { AuthModule, PasswordService, ServiceTokenMiddleware } from "./modules/auth/index.js";
import { BillingModule } from "./modules/billing/index.js";
import { HealthModule } from "./modules/health/index.js";
import { ClientArchiveModule } from "./modules/client-archive/index.js";
import { ClientServicesModule } from "./modules/client-services/index.js";
import { HotelNotificationsModule } from "./modules/hotel-notifications/index.js";
import { GoogleAdsModule } from "./modules/google-ads/index.js";
import { ChatGptAdsModule } from "./modules/chatgpt-ads/index.js";
import { GoogleAnalyticsModule } from "./modules/google-analytics/index.js";
import { GoogleAccountsModule } from "./modules/google-accounts/index.js";
import { GoogleBusinessModule } from "./modules/google-business/index.js";
import { GianAiClient } from "./integrations/gian/gian-ai.client.js";
import { MetaPagesModule } from "./modules/meta-pages/index.js";
import { IntegrationsModule } from "./modules/integrations/index.js";
import { BusinessCategoriesModule } from "./modules/business-categories/index.js";
import { MetaGraphClient } from "./integrations/meta/meta-graph.client.js";
import { MetaOAuthClient } from "./integrations/meta/meta-oauth.client.js";
import { NewsletterModule } from "./modules/newsletter/index.js";
import { RenewalRemindersModule } from "./modules/renewal-reminders/index.js";
import { SessionModule } from "./modules/session/index.js";
import { NotEnoughCreditsError, TradeDirectoryModule } from "./modules/trade-directory/index.js";
import { GianWhatsappClient } from "./integrations/gian/gian-whatsapp.client.js";
import { WhatsappCloudClient } from "./integrations/whatsapp/whatsapp-cloud.client.js";
import { ProfilesModule } from "./modules/profiles/index.js";
import { RoomsModule } from "./modules/rooms/index.js";
import { BookingEngineModule } from "./modules/booking-engine/index.js";
import { FrontDeskModule } from "./modules/front-desk/index.js";
import { HotelBookingModule } from "./modules/hotel-booking/index.js";
import { WebsiteModule } from "./modules/website/index.js";
import { MediaModule } from "./modules/media/index.js";
import { AppAssetsModule } from "./modules/app-assets/index.js";
import { MediaUrls } from "./integrations/aws/media-urls.js";
import { SubscriptionRule, SubscriptionsModule } from "./modules/subscriptions/index.js";
import { TeamModule, type StaffActivitySink } from "./modules/team/index.js";
import { AccountsModule } from "./modules/accounts/index.js";
import { HotelLogoModule } from "./modules/hotel-logo/index.js";
import { LeadListModule, LeadsModule } from "./modules/leads/index.js";
import { GuestRequestsModule } from "./modules/guest-requests/index.js";
import { UsersModule } from "./modules/users/index.js";
import { ViewersModule } from "./modules/viewers/index.js";
import { Database } from "./shared/database/database.js";
import { EventBus } from "./shared/events/event-bus.js";
import { LoggerFactory, type Logger } from "./shared/logger/logger.js";
import type { AppModule } from "./shared/module/app-module.js";

/**
 * Composition root: builds the shared infrastructure, then each module in dependency
 * order, handing each one only what it needs from the others. Nothing else lives here;
 * every module wires its own classes in its *.module.ts.
 */
export class Container {
  /** Timed jobs run except in tests and where SCHEDULES_ENABLED=false (a laptop on the live database). */
  static schedules(config: Config): boolean {
    return config.app.NODE_ENV !== "test" && config.app.SCHEDULES_ENABLED;
  }

  readonly logger: Logger;
  readonly database: Database;
  readonly events: EventBus;
  readonly modules: readonly AppModule[];

  constructor(readonly config: Config) {
    this.logger = LoggerFactory.create(config.app);
    this.database = new Database(config.database, this.logger);
    this.events = new EventBus(this.logger);

    const health = new HealthModule({ database: this.database });
    const users = new UsersModule();
    const profiles = new ProfilesModule();
    const subscriptions = new SubscriptionsModule();
    const clientArchive = new ClientArchiveModule();
    const hotelNotifications = new HotelNotificationsModule();
    const { META_APP_ID, META_APP_SECRET, META_GRAPH_VERSION } = config.integrations;
    // Meta's sign-in calls; also stops lead webhooks of pages a disconnect leaves with nobody
    const metaLogin =
      META_APP_ID && META_APP_SECRET
        ? new MetaOAuthClient({ appId: META_APP_ID, appSecret: META_APP_SECRET, version: META_GRAPH_VERSION })
        : null;
    const metaPages = new MetaPagesModule({ graph: new MetaGraphClient(META_APP_ID ?? null), unsubscriber: metaLogin });
    const mailer = MailerFactory.create(config.mail, config.app.APP_ENV, this.logger);
    const clientServices = new ClientServicesModule({
      config: config.clientServices,
      subscriptions: subscriptions.port,
      mailer,
      logger: this.logger,
      // the catch-up email goes to the hotel's email, else to whoever holds its account
      recipients: async (ndid) => {
        const profile = await profiles.port.findByNdid(ndid);
        const to = profile?.hotelEmail ?? (await users.port.findOwnerByNdid(ndid))?.email;
        return { to: to ? [to] : [], hotelName: profile?.hotelName ?? null };
      },
    });
    const auth = new AuthModule({
      config: config.auth,
      logger: this.logger,
      events: this.events,
      users: users.port,
      mailer,
    });
    // the hotel dashboard's one start-up call
    const session = new SessionModule({
      auth: auth.authenticate,
      users: users.port,
      profiles: profiles.port,
      links: profiles.links,
      logos: profiles.logos,
      subscriptions: subscriptions.port,
    });
    // the dashboard's numbers: lead counts, call analytics
    const analytics = new AnalyticsModule({ auth: auth.authenticate });
    // which blocks the home page shows, per property (Settings > Home page)
    const homeLayout = new HomeLayoutModule({ logger: this.logger, auth: auth.authenticate });
    // the dashboard's paged lead list (GET /api/v1/leads)
    const leadList = new LeadListModule({ auth: auth.authenticate });
    // the booking engine's room types (phase 1: nexon's Rooms)
    const mediaUrls = new MediaUrls(config.aws.MEDIA_S3_BUCKET, config.aws.MEDIA_S3_REGION, config.aws.MEDIA_PUBLIC_URL);
    const rooms = new RoomsModule({ auth: auth.authenticate, mediaUrls });
    // the hotel's website content (nexon WebsiteData) and the engine banner
    const website = new WebsiteModule({
      auth: auth.authenticate,
      domainOf: async (ndid) => (await profiles.port.findByNdid(ndid))?.domain ?? null,
      mediaUrls,
      roomPhotos: (ndid, hid) => rooms.photos(ndid, hid),
    });
    // the public booking API of the new booking engine (nexon BookingEngineData, Rooms, Bookings)
    const bookingEngine = new BookingEngineModule({
      logger: this.logger,
      mailer,
      supportEmail: config.mail.MAIL_SUPPORT_EMAIL,
      auth: auth.authenticate,
      roomDisplays: (ndid, hid) => rooms.views(ndid, hid),
      publicUrl: (link) => mediaUrls.toPublic(link),
      // the same test accounts the console keeps apart from real clients
      testAccounts: () => users.port.ownerNdidsWithEmailDomains(config.admin.ADMIN_TEST_EMAIL_DOMAINS),
    });
    // the booking engine's AI chat: books through the engine's own services (bookingEngine.port)
    const hotelBooking = new HotelBookingModule({
      config: config.hotelBooking,
      openAiKey: config.openai.OPENAI_API_KEY,
      logger: this.logger,
      engine: bookingEngine.port,
      // staff switch a client's chatbots off from the admin console (client-services)
      chatbotEnabled: async (ndid) => (await clientServices.port.get(ndid)).chatbot.enabled,
    });
    // the front desk's room calendar (nexon Rooms + Bookings)
    // the front desk re-prices a stay whose nights change with the booking engine's own prices
    const frontDesk = new FrontDeskModule({ auth: auth.authenticate, pricing: bookingEngine.stayPrice });
    // photo uploads to S3 (media.eazotel.com)
    const media = new MediaModule({ config: config.aws, logger: this.logger, auth: auth.authenticate });
    // the mobile app's pictures and icons (staff upload them; the app reads the public list)
    const appAssets = new AppAssetsModule({ config: config.aws, logger: this.logger });
    // the alert recipients come from the admin module, built further down; read only when an alert is due
    let superAdmins: () => Promise<string[]> = async () => [];
    // set once the admin module exists; until then (and in a failed boot) staff lines are dropped
    let staffActivity: StaffActivitySink = async () => undefined;
    // Eazotel's own WhatsApp: through gian (every WhatsApp goes out from gian until it is
    // retired); our own number only when gian's internal link is not set up
    const eazotelWhatsapp =
      GianWhatsappClient.from(config.gianInternal.GIAN_INTERNAL_URL, config.gianInternal.GIAN_INTERNAL_TOKEN) ??
      WhatsappCloudClient.fromConfig(config.whatsapp);
    const aiCredits = new AiCreditsModule({
      logger: this.logger,
      mailer,
      openai: config.openai,
      recipients: () => superAdmins(),
      consoleUrl: config.admin.ADMIN_CONSOLE_URL,
      schedule: Container.schedules(config),
      supportEmail: config.mail.MAIL_SUPPORT_EMAIL,
      whatsapp: eazotelWhatsapp,
    });
    const billing = new BillingModule({
      logger: this.logger,
      mailer,
      razorpay: config.razorpay,
      zoho: config.zoho,
      publicUrl: config.app.PUBLIC_URL,
      consoleUrl: config.admin.ADMIN_CONSOLE_URL,
      schedule: Container.schedules(config),
      auth: auth.authenticate,
      subscriptions: subscriptions.billing,
      // a paid period turns the chatbot and lead alerts back on and releases held leads
      afterActivation: async (ndid) => {
        await clientServices.enforcer.apply(ndid);
      },
      recipients: async (ndid) => {
        const profile = await profiles.port.findByNdid(ndid);
        const owner = await users.port.findOwnerByNdid(ndid);
        const to = [...new Set([owner?.email, profile?.hotelEmail].filter((e): e is string => Boolean(e)))];
        return { to, hotelName: profile?.hotelName ?? null };
      },
      // AI credit recharges: gian's packages and wallets, through the ai-credits module
      aiCredits: {
        packages: () => aiCredits.port.catalogue.listPackages(),
        display: async () => {
          const s = await aiCredits.port.catalogue.getSettings();
          // cost + margin: a reply costs what it really cost us × the margin, so the packages
          // show replies and tokens from the last 30 days' real cost (kept 10 minutes)
          if (s.pricingMode === "cost_plus") {
            const real = await aiCredits.port.insights.replyCost(new Date()).catch(() => null);
            if (real) {
              return {
                tokensPerRupee: Math.max(1, Math.round(real.tokensPerCostRupee / s.marginMultiplier)),
                replyPrice: Number((real.costPerReply * s.marginMultiplier).toFixed(2)) || 0.01,
              };
            }
          }
          // ₹0.50 = gian's default WhatsApp reply price (services/aiCredits/pricing.ts)
          return { tokensPerRupee: s.tokensPerRupee, replyPrice: s.servicePrices.whatsapp_ai ?? 0.5 };
        },
        wallet: async (ndid) => {
          const w = await aiCredits.port.wallets.find(ndid);
          return { status: w.status, balance: w.balance, available: w.available };
        },
        purchase: async (input) => {
          const done = await aiCredits.port.wallets.purchase(input);
          return { balanceAfter: done.balanceAfter, replayed: done.replayed };
        },
      },
      // AI wallet payment links staff send on WhatsApp (template ai_credit_payment_link)
      whatsapp: eazotelWhatsapp,
      // name, emails and the first property's address, for checkout and invoices
      hotel: async (ndid) => {
        const [profile, owner] = await Promise.all([profiles.port.findByNdid(ndid), users.port.findOwnerByNdid(ndid)]);
        const property = profile?.properties[0];
        return {
          hotelName: profile?.hotelName ?? null,
          hotelEmail: profile?.hotelEmail ?? null,
          hotelPhone: profile?.hotelPhone ?? null,
          ownerEmail: owner?.email ?? null,
          city: property?.city ?? null,
          state: property?.state ?? null,
          pinCode: property?.pinCode ?? null,
        };
      },
    });
    const whatsapp = WhatsappCloudClient.fromConfig(config.whatsapp);
    if (!whatsapp)
      this.logger.warn("WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_ACCESS_TOKEN not set: reminders go by email only");
    const reminders = new RenewalRemindersModule({
      logger: this.logger,
      mailer,
      whatsapp,
      subscriptions: subscriptions.port,
      schedule: Container.schedules(config),
      // the hotel's email and phone, and the account holder's
      recipients: async (ndid) => {
        const [profile, owner] = await Promise.all([profiles.port.findByNdid(ndid), users.port.findOwnerByNdid(ndid)]);
        return {
          hotelName: profile?.hotelName ?? null,
          emails: [profile?.hotelEmail, owner?.email].filter((e): e is string => Boolean(e)),
          phones: [profile?.hotelPhone, owner?.phone].filter((p): p is string => Boolean(p)),
        };
      },
    });
    const hotelInfo = async (profile: Awaited<ReturnType<typeof profiles.port.findByNdid>>) => {
      if (!profile) return null;
      const owner = await users.port.findOwnerByNdid(profile.ndid);
      const alertEmails = [...new Set([profile.hotelEmail, owner?.email].filter((e): e is string => Boolean(e)))];
      return { ndid: profile.ndid, hotelName: profile.hotelName, alertEmails };
    };
    const newsletter = new NewsletterModule({
      config: config.newsletter,
      logger: this.logger,
      mailer,
      auth: auth.authenticate,
      publicUrl: config.app.PUBLIC_URL,
      hotels: {
        byDomain: async (domain) => hotelInfo(await profiles.port.findByDomain(domain)),
        byNdid: async (ndid) => hotelInfo(await profiles.port.findByNdid(ndid)),
      },
      // same rule as client-services: an ended or paused subscription sends nothing
      serving: async (ndid) =>
        SubscriptionRule.serving(
          await subscriptions.port.findByNdid(ndid),
          config.clientServices.CLIENT_SERVICES_FOLLOW_EXPIRY,
        ),
    });
    // the dashboard bell over gian's notifications (gian still raises and pushes them)
    const notifications = new NotificationsModule({
      auth: auth.authenticate,
      // gian's rule: a paused or ended subscription sees no notifications
      serving: async (ndid) =>
        SubscriptionRule.serving(
          await subscriptions.port.findByNdid(ndid),
          config.clientServices.CLIENT_SERVICES_FOLLOW_EXPIRY,
        ),
    });
    // the calling-balance pop-up, from gian's saved Exotel readings
    const calling = new CallingModule({ auth: auth.authenticate });
    // is AI on for the signed-in account (gian's wallets)
    const aiAccess = new AiAccessModule({
      auth: auth.authenticate,
      wallets: aiCredits.port.wallets,
      catalogue: aiCredits.port.catalogue,
    });
    // Trade Directory outreach is paid from the same credit wallet as AI (ai-credits)
    const creditActor = { email: "trade-directory@system", ip: null };
    const tradeDirectory = new TradeDirectoryModule({
      config: config.tradeDirectory,
      openai: config.openai,
      logger: this.logger,
      mailer,
      whatsapp,
      auth: auth.authenticate,
      publicUrl: config.app.PUBLIC_URL,
      schedule: Container.schedules(config),
      hotels: async (ndid) => {
        const profile = await profiles.port.findByNdid(ndid);
        const email = profile?.hotelEmail ?? (await users.port.findOwnerByNdid(ndid))?.email ?? null;
        return { hotelName: profile?.hotelName ?? null, email };
      },
      userName: async (userId) => {
        const user = await users.port.findById(userId);
        return user?.displayName ?? user?.userName ?? null;
      },
      credits: {
        deduct: async (ndid, amount, key, reason) => {
          try {
            await aiCredits.port.wallets.adjust({ ndid, direction: "deduct", amount, reason, idempotencyKey: key }, creditActor);
          } catch (err) {
            if (err instanceof InsufficientCreditsError) throw new NotEnoughCreditsError(amount);
            throw err;
          }
        },
        refund: async (ndid, amount, key, reason) => {
          await aiCredits.port.wallets.adjust({ ndid, direction: "add", amount, reason, idempotencyKey: key }, creditActor);
        },
      },
    });
    // a new account's logo, taken from the website on its Google listing
    const hotelLogo = new HotelLogoModule({ config: config.aws, logger: this.logger });
    const accounts = new AccountsModule({ config: config.accounts, logger: this.logger, auth: auth.authenticate, logos: hotelLogo.port });
    const leads = new LeadsModule({ config: config.leads, logger: this.logger, auth: auth.authenticate, mailer });
    const guestRequests = new GuestRequestsModule({ config: config.guestRequests, logger: this.logger, auth: auth.authenticate });
    const team = new TeamModule({
      config: config.team,
      logger: this.logger,
      mailer,
      auth: auth.authenticate,
      users: users.port,
      hotels: async (ndid) => {
        const profile = await profiles.port.findByNdid(ndid);
        return profile
          ? { hotelName: profile.hotelName, properties: profile.properties.map((p) => ({ hid: p.hid, name: p.name })) }
          : null;
      },
      endSessions: auth.endAllSessions,
      // the dashboard may add only as many users as the plan pays for
      seats: (ndid) => billing.port.seats.forNdid(ndid),
      // staff working inside a client's dashboard: to the admin audit log (admin is built below)
      staffActivity: (staff, account, lines) => staffActivity(staff, account, lines),
    });
    const viewers = new ViewersModule({
      config: config.viewers,
      logger: this.logger,
      auth: auth.authenticate,
      tokens: auth.tokens,
      backendTokens: auth.clientAccountTokens,
      passwords: new PasswordService(config.auth.AUTH_BCRYPT_ROUNDS),
      users: users.port,
      hotels: async (ndid) => {
        const profile = await profiles.port.findByNdid(ndid);
        return profile
          ? { hotelName: profile.hotelName, properties: profile.properties.map((p) => ({ hid: p.hid, name: p.name })) }
          : null;
      },
      activity: (entries) => team.port.activity.record(entries),
      publicUrl: config.app.PUBLIC_URL,
    });
    const googleAds = new GoogleAdsModule({
      config: config.googleAds,
      logger: this.logger,
      auth: auth.authenticate,
      publicUrl: config.app.PUBLIC_URL,
      adminConsoleUrl: config.admin.ADMIN_CONSOLE_URL,
      properties: async (ndid) => (await profiles.port.findByNdid(ndid))?.properties.map((p) => p.hid) ?? [],
      schedule: Container.schedules(config),
    });
    const chatgptAds = new ChatGptAdsModule({
      config: config.chatgptAds,
      logger: this.logger,
      auth: auth.authenticate,
      properties: async (ndid) => (await profiles.port.findByNdid(ndid))?.properties.map((p) => p.hid) ?? [],
      schedule: Container.schedules(config),
    });
    const integrations = new IntegrationsModule({
      config: config.integrations,
      logger: this.logger,
      auth: auth.authenticate,
      metaPages: metaPages.port,
      metaLogin,
      publicUrl: config.app.PUBLIC_URL,
      properties: async (ndid) => (await profiles.port.findByNdid(ndid))?.properties.map((p) => p.hid) ?? [],
    });
    const businessCategories = new BusinessCategoriesModule({
      logger: this.logger,
      auth: auth.authenticate,
      profiles: profiles.port,
    });
    // the dashboard's Google Analytics and Search Console pages (was nexon's /google/*)
    const googleAnalytics = new GoogleAnalyticsModule({
      config: config.googleAnalytics,
      logger: this.logger,
      auth: auth.authenticate,
      service: new ServiceTokenMiddleware(config.gianInternal.GIAN_INTERNAL_TOKEN),
      publicUrl: config.app.PUBLIC_URL,
      corsOrigins: config.app.CORS_ORIGINS,
      hotel: async (ndid) => {
        const profile = await profiles.port.findByNdid(ndid);
        return profile ? { hids: profile.properties.map((p) => p.hid), domain: profile.domain } : null;
      },
    });
    // Google reviews of the Business Profile listings (was gian's /api/v1/seo/*); AI replies via gian
    const googleBusiness = new GoogleBusinessModule({
      config: config.googleBusiness,
      logger: this.logger,
      auth: auth.authenticate,
      ai: new GianAiClient(config.gianInternal.GIAN_INTERNAL_URL, config.gianInternal.GIAN_INTERNAL_TOKEN),
      publicUrl: config.app.PUBLIC_URL,
      corsOrigins: config.app.CORS_ORIGINS,
    });
    // connecting Gmail and Google Drive (was gian's gmail-leads and knowledgebase/media/google)
    const googleAccounts = new GoogleAccountsModule({
      config: config.googleAccounts,
      logger: this.logger,
      auth: auth.authenticate,
      properties: async (ndid) => (await profiles.port.findByNdid(ndid))?.properties.map((p) => p.hid) ?? [],
      publicUrl: config.app.PUBLIC_URL,
      corsOrigins: config.app.CORS_ORIGINS,
    });
    const { APP_USAGE_GA_PROPERTY_ID, APP_USAGE_SERVICE_ACCOUNT } = config.appUsage;
    const admin = new AdminModule({
      config: config.admin,
      authConfig: config.auth,
      logger: this.logger,
      events: this.events,
      mailer,
      profiles: profiles.port,
      users: users.port,
      clientAccounts: auth.clientAccountTokens,
      hotelAuth: auth.authenticate,
      serviceControl: { store: clientServices.port, enforcer: clientServices.enforcer },
      subscriptions: subscriptions.port,
      clientArchive: clientArchive.port,
      clientTrash: clientArchive.trash,
      hotelNotifications: hotelNotifications.port,
      reportSettings: hotelNotifications.reports,
      billing: billing.port,
      metaPages: metaPages.port,
      googleAds: googleAds.staff,
      analyticsReports: googleAnalytics.staff,
      integrations: integrations.port,
      businessCategories: businessCategories.port,
      appAssets: appAssets.port,
      appUsage:
        APP_USAGE_GA_PROPERTY_ID && APP_USAGE_SERVICE_ACCOUNT
          ? new AppUsageClient(APP_USAGE_GA_PROPERTY_ID, APP_USAGE_SERVICE_ACCOUNT)
          : null,
      reminders: reminders.port,
      aiCredits: aiCredits.port,
      tradeDirectory: tradeDirectory.port,
      team: team.port,
      viewers: viewers.port,
      bookingEngine: bookingEngine.settings,
      engineListing: bookingEngine.listing,
      guestRequests: guestRequests.port,
    });
    superAdmins = () => admin.superAdminEmails();
    staffActivity = admin.dashboardActivity;

    this.modules = [
      health,
      users,
      profiles,
      subscriptions,
      clientServices,
      clientArchive,
      hotelNotifications,
      metaPages,
      auth,
      session,
      analytics,
      homeLayout,
      leadList,
      rooms,
      bookingEngine,
      hotelBooking,
      frontDesk,
      website,
      media,
      appAssets,
      billing,
      reminders,
      aiCredits,
      aiAccess,
      notifications,
      calling,
      newsletter,
      tradeDirectory,
      team,
      accounts,
      leads,
      guestRequests,
      viewers,
      googleAds,
      chatgptAds,
      integrations,
      businessCategories,
      googleAnalytics,
      googleBusiness,
      googleAccounts,
      admin,
    ];
  }
}
