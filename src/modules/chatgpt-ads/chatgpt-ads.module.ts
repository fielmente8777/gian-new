import type { Router } from "express";

import { OpenAiAdsApiClient, type OpenAiAdsApi } from "../../integrations/openai-ads/openai-ads-api.client.js";
import type { OpenAiAdsConfig } from "../../integrations/openai-ads/openai-ads.config.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import { SecretBox } from "../../shared/utils/secret-box.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { ChatGptAdsController } from "./controllers/chatgpt-ads.controller.js";
import { AdsDataRepository } from "./repositories/ads-data.repository.js";
import { LinksRepository } from "./repositories/links.repository.js";
import { SyncRunsRepository } from "./repositories/sync-runs.repository.js";
import { ChatGptAdsRoutes } from "./routes/chatgpt-ads.routes.js";
import { HotelChatGptAdsService, type PropertiesOf } from "./services/hotel-chatgpt-ads.service.js";
import { ReportsService } from "./services/reports.service.js";
import { SyncQueueService } from "./services/sync-queue.service.js";
import { SyncService } from "./services/sync.service.js";
import { SyncWorker } from "./services/sync-worker.js";

export interface ChatGptAdsModuleDeps {
  config: OpenAiAdsConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  /** a client's properties (hids), first one first */
  properties: PropertiesOf;
  /** run the background sync (off in tests and on a laptop) */
  schedule: boolean;
  /** Tests replace OpenAI. */
  api?: OpenAiAdsApi;
}

/**
 * ChatGPT Ads (OpenAI Ads) for hotels: each property connects its own ad account with an API key, and
 * the dashboard shows its numbers. Read only. See README.md in this folder.
 *
 * Owns: chatgpt_ads_links, chatgpt_ads_items, chatgpt_ads_daily, chatgpt_ads_sync_runs.
 */
export class ChatGptAdsModule implements AppModule {
  readonly name = "chatgpt-ads";
  readonly router: Router;
  private readonly links = new LinksRepository();
  private readonly runs = new SyncRunsRepository();
  private readonly data = new AdsDataRepository();
  /** null: not configured, or background syncs are off in this process */
  private readonly worker: SyncWorker | null;

  constructor({ config, logger, auth, properties, schedule, api }: ChatGptAdsModuleDeps) {
    const { links, runs, data } = this;
    const box = config.CHATGPT_ADS_KEY_SECRET ? new SecretBox(config.CHATGPT_ADS_KEY_SECRET) : null;
    if (!box) logger.warn("ChatGPT Ads is off: CHATGPT_ADS_KEY_SECRET not set");

    const queue = new SyncQueueService(
      runs,
      links,
      {
        syncDays: config.CHATGPT_ADS_SYNC_DAYS,
        dailySyncDays: config.CHATGPT_ADS_DAILY_SYNC_DAYS,
        manualPerDay: config.CHATGPT_ADS_MANUAL_SYNCS_PER_DAY,
      },
      () => this.worker?.kick(),
    );
    this.worker =
      box && schedule && config.CHATGPT_ADS_SYNC_ENABLED
        ? new SyncWorker(
            runs,
            links,
            data,
            new SyncService(api ?? new OpenAiAdsApiClient(), box, links, data),
            queue,
            logger,
            config.CHATGPT_ADS_SYNC_CONCURRENCY,
          )
        : null;

    const hotel = new HotelChatGptAdsService(
      box,
      api ?? new OpenAiAdsApiClient({ timeoutMs: 15_000, retryWaitsMs: [] }),
      links,
      runs,
      data,
      queue,
      new ReportsService(data),
      properties,
    );
    // each try is a call to OpenAI with someone's key
    const connectLimit = RateLimiter.create({ windowMs: 60_000, limit: 10 });
    this.router = new ChatGptAdsRoutes(new ChatGptAdsController(hotel), auth, connectLimit).router;
  }

  async init(): Promise<void> {
    await Promise.all([this.links.ensureIndexes(), this.runs.ensureIndexes(), this.data.ensureIndexes()]);
    this.worker?.start();
  }

  async shutdown(): Promise<void> {
    this.worker?.stop();
  }
}
