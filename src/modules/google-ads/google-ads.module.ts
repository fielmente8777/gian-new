import type { Router } from "express";

import type { GoogleAdsConfig } from "../../integrations/google-ads/google-ads.config.js";
import { GoogleAdsApiClient } from "../../integrations/google-ads/google-ads-api.client.js";
import { GoogleOAuthClient } from "../../integrations/google-ads/google-oauth.client.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import { SecretBox } from "../../shared/utils/secret-box.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { GoogleAdsController } from "./controllers/google-ads.controller.js";
import { AdsDataRepository } from "./repositories/ads-data.repository.js";
import { ChangeLogRepository } from "./repositories/change-log.repository.js";
import { ConnectionsRepository } from "./repositories/connections.repository.js";
import { DirectoryRepository } from "./repositories/directory.repository.js";
import { LegacyRepository, type LegacyStore } from "./repositories/legacy.repository.js";
import { LinksRepository } from "./repositories/links.repository.js";
import { OAuthStatesRepository } from "./repositories/oauth-states.repository.js";
import { InsightsRepository } from "./repositories/insights.repository.js";
import { SyncRunsRepository } from "./repositories/sync-runs.repository.js";
import { GoogleAdsRoutes } from "./routes/google-ads.routes.js";
import { ConnectService } from "./services/connect.service.js";
import { DiscoveryService } from "./services/discovery.service.js";
import { GoogleAccess, type GoogleKit } from "./services/google-access.js";
import { HotelGoogleAdsService, type PropertiesOf } from "./services/hotel-google-ads.service.js";
import { InsightsService } from "./services/insights.service.js";
import { InsightsSync } from "./services/insights-sync.js";
import { LeadFormsService } from "./services/lead-forms.service.js";
import { LinkService } from "./services/link.service.js";
import { ManageService } from "./services/manage.service.js";
import { ReportsService } from "./services/reports.service.js";
import { StaffGoogleAdsService } from "./services/staff-google-ads.service.js";
import { SyncQueueService } from "./services/sync-queue.service.js";
import { SyncService } from "./services/sync.service.js";
import { SyncWorker } from "./services/sync-worker.js";
import type { AdsDataStore } from "./types/ads-data.types.js";
import type { InsightsStore } from "./types/insights.types.js";
import type {
  ChangeLog,
  ConnectionStore,
  DirectoryStore,
  LinkStore,
  OAuthStateStore,
  SyncRunStore,
} from "./types/google-ads.types.js";

export interface GoogleAdsModuleDeps {
  config: GoogleAdsConfig;
  logger: Logger;
  /** the auth module's guard: dashboard routes take the dashboard's token */
  auth: AuthenticateMiddleware;
  /** this API's public URL: Google's redirect comes back here when GOOGLE_ADS_REDIRECT_URI is empty */
  publicUrl: string;
  /** the admin console: staff come back here after connecting Eazotel's Google login */
  adminConsoleUrl: string;
  /** a client's properties (hids), first one first */
  properties: PropertiesOf;
  /** run the background sync worker and the daily sync (off in tests and on a laptop) */
  schedule: boolean;
  /** Tests replace the stores and Google with fakes. */
  overrides?: {
    connections?: ConnectionStore;
    directory?: DirectoryStore;
    links?: LinkStore;
    runs?: SyncRunStore;
    states?: OAuthStateStore;
    changes?: ChangeLog;
    data?: AdsDataStore;
    insights?: InsightsStore;
    legacy?: LegacyStore;
    /** null: Google not configured */
    kit?: GoogleKit | null;
  };
}

/**
 * Google Ads for hotels and for Eazotel staff. See README.md in this folder for the whole journey.
 *
 * Owns: google_ads_connections, google_ads_directory, google_ads_links, google_ads_sync_runs,
 * google_ads_oauth_states, google_ads_insights (the extra reports). Writes gian's googleads* collections (the data the screens and gian's
 * monthly report read), google_ads_changes (shared log) and integrations.googleAdsInsight.
 * Staff reach it through the admin module (`staff`).
 */
export class GoogleAdsModule implements AppModule {
  readonly name = "google-ads";
  readonly router: Router;
  /** the admin console's side (the admin module adds its own permission and audit) */
  readonly staff: StaffGoogleAdsService;
  readonly worker: SyncWorker;

  private readonly stores: {
    connections: ConnectionStore;
    directory: DirectoryStore;
    links: LinkStore;
    runs: SyncRunStore;
    states: OAuthStateStore;
    changes: ChangeLog;
    data: AdsDataStore;
    insights: InsightsStore;
  };

  constructor(private readonly deps: GoogleAdsModuleDeps) {
    const { config, logger, overrides = {} } = deps;
    this.stores = {
      connections: overrides.connections ?? new ConnectionsRepository(),
      directory: overrides.directory ?? new DirectoryRepository(),
      links: overrides.links ?? new LinksRepository(),
      runs: overrides.runs ?? new SyncRunsRepository(),
      states: overrides.states ?? new OAuthStatesRepository(),
      changes: overrides.changes ?? new ChangeLogRepository(),
      data: overrides.data ?? new AdsDataRepository(),
      insights: overrides.insights ?? new InsightsRepository(),
    };
    const { connections, directory, links, runs, states, changes, data, insights } = this.stores;
    const legacy = overrides.legacy ?? new LegacyRepository();

    const { kit, missing } =
      overrides.kit !== undefined
        ? { kit: overrides.kit, missing: "test" }
        : GoogleAdsModule.kit(config, deps.publicUrl);
    if (!kit) logger.warn(`Google Ads is off: ${missing} not set`);
    const google = new GoogleAccess(kit, connections, missing);

    // the worker is built first so the queue can wake it; it starts only when scheduled
    let kick: () => void = () => undefined;
    const queue = new SyncQueueService(
      runs,
      links,
      {
        syncDays: config.GOOGLE_ADS_SYNC_DAYS,
        dailySyncDays: config.GOOGLE_ADS_DAILY_SYNC_DAYS,
        manualPerDay: config.GOOGLE_ADS_MANUAL_SYNCS_PER_DAY,
      },
      () => kick(),
    );
    const discovery = new DiscoveryService(google, directory, (id, n) => connections.markChecked(id, n), logger);
    const linkService = new LinkService(links, directory, connections, runs, data, legacy, queue, logger);
    const connect = new ConnectService(
      google,
      connections,
      directory,
      states,
      discovery,
      linkService,
      legacy,
      {
        hotel: `${config.GOOGLE_ADS_DASHBOARD_URL.replace(/\/+$/, "")}/integrations`,
        admin: `${deps.adminConsoleUrl.replace(/\/+$/, "")}/google-ads`,
      },
      logger,
    );
    const reports = new ReportsService(links, data);
    const manage = new ManageService(google, connections, data, changes);
    const leadForms = new LeadFormsService(manage, links, changes, config.GOOGLE_ADS_LEAD_WEBHOOK_URL ?? null);
    const sync = new SyncService(google, links, connections, directory, data, new InsightsSync(insights));
    this.worker = new SyncWorker(runs, links, sync, queue, legacy, logger, config.GOOGLE_ADS_SYNC_CONCURRENCY);
    if (deps.schedule && config.GOOGLE_ADS_SYNC_ENABLED && kit) kick = () => this.worker.kick();

    this.staff = new StaffGoogleAdsService(
      google,
      connect,
      linkService,
      directory,
      connections,
      reports,
      queue,
      manage,
      leadForms,
      legacy,
      data,
    );
    const hotel = new HotelGoogleAdsService(
      google,
      connect,
      linkService,
      reports,
      queue,
      manage,
      deps.properties,
      new InsightsService(insights),
      { normal: config.GOOGLE_ADS_DAILY_SYNC_DAYS, first: config.GOOGLE_ADS_SYNC_DAYS },
    );
    // 10 sign-ins / account checks a minute per person is plenty and keeps Google's limits safe
    const connectLimit = RateLimiter.create({ windowMs: 60_000, limit: 10 });
    this.router = new GoogleAdsRoutes(new GoogleAdsController(hotel, connect), deps.auth, connectLimit).router;
  }

  async init(): Promise<void> {
    const s = this.stores;
    if (s.connections instanceof ConnectionsRepository) await s.connections.ensureIndexes();
    if (s.directory instanceof DirectoryRepository) await s.directory.ensureIndexes();
    if (s.links instanceof LinksRepository) await s.links.ensureIndexes();
    if (s.runs instanceof SyncRunsRepository) await s.runs.ensureIndexes();
    if (s.states instanceof OAuthStatesRepository) await s.states.ensureIndexes();
    if (s.changes instanceof ChangeLogRepository) await s.changes.ensureIndexes();
    if (s.data instanceof AdsDataRepository) {
      // gian's collections may hold rows that block an index: never stop the server for that
      await s.data.ensureIndexes().catch((err) => this.deps.logger.warn({ err }, "google ads: data indexes not built"));
    }
    if (s.insights instanceof InsightsRepository) {
      await s.insights
        .ensureIndexes()
        .catch((err) => this.deps.logger.warn({ err }, "google ads: insights indexes not built"));
    }
    const { config, schedule } = this.deps;
    if (schedule && config.GOOGLE_ADS_SYNC_ENABLED && this.staff.configured) this.worker.start();
  }

  async shutdown(): Promise<void> {
    this.worker.stop();
  }

  /** Google's clients, or what is missing in the env. */
  private static kit(config: GoogleAdsConfig, publicUrl: string): { kit: GoogleKit | null; missing: string } {
    const missing = [
      !config.GOOGLE_ADS_CLIENT_ID && "GOOGLE_ADS_CLIENT_ID",
      !config.GOOGLE_ADS_CLIENT_SECRET && "GOOGLE_ADS_CLIENT_SECRET",
      !config.GOOGLE_ADS_TOKEN_SECRET && "GOOGLE_ADS_TOKEN_SECRET",
    ].filter(Boolean);
    if (
      missing.length ||
      !config.GOOGLE_ADS_CLIENT_ID ||
      !config.GOOGLE_ADS_CLIENT_SECRET ||
      !config.GOOGLE_ADS_TOKEN_SECRET
    ) {
      return { kit: null, missing: missing.join(", ") };
    }
    const redirect =
      config.GOOGLE_ADS_REDIRECT_URI ?? `${publicUrl.replace(/\/+$/, "")}/api/v1/google-ads/oauth/callback`;
    return {
      kit: {
        oauth: new GoogleOAuthClient(config.GOOGLE_ADS_CLIENT_ID, config.GOOGLE_ADS_CLIENT_SECRET, redirect),
        api: new GoogleAdsApiClient(config.GOOGLE_ADS_API_VERSION, config.GOOGLE_ADS_DEVELOPER_TOKEN ?? null),
        box: new SecretBox(config.GOOGLE_ADS_TOKEN_SECRET),
      },
      missing: "",
    };
  }
}
