import { OpenAiUsageService } from "./services/openai-usage.service.js";
import type { WhatsappSender } from "../../integrations/whatsapp/whatsapp-cloud.client.js";
import { PoolAlertScheduler } from "./services/pool-alert.scheduler.js";
import type { Mailer } from "../../integrations/mail/mailer.js";
import { OpenAiAdminClient } from "../../integrations/openai/openai-admin.client.js";
import type { OpenAiAdminConfig } from "../../integrations/openai/openai-admin.config.js";
import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import { ChatUsageRepository } from "./repositories/chat-usage.repository.js";
import { CreditCatalogueRepository } from "./repositories/credit-catalogue.repository.js";
import { GianAuditRepository, TrackedCostRepository } from "./repositories/gian-usage.repositories.js";
import {
  PoolStateRepository,
  ProviderCostRepository,
  TopUpRepository,
} from "./repositories/openai-pool.repositories.js";
import { WalletLedgerRepository } from "./repositories/wallet-ledger.repository.js";
import { AiInsightsRepository } from "./repositories/ai-insights.repository.js";
import { AiInsightsService } from "./services/ai-insights.service.js";
import type { AiInsightsStore } from "./types/ai-insights.types.js";
import { AiPoolService } from "./services/ai-pool.service.js";
import { CostSyncScheduler } from "./services/cost-sync.scheduler.js";
import { CostSyncService } from "./services/cost-sync.service.js";
import { PoolAlertService } from "./services/pool-alert.service.js";
import type {
  AlertRecipients,
  ChatUsageStore,
  CreditCatalogueStore,
  GianAuditStore,
  OpenAiCosts,
  OpenAiUsageApi,
  PoolStateStore,
  ProviderCostStore,
  TopUpStore,
  TrackedCostStore,
  WalletStore,
} from "./types/ai-credits.types.js";

/** How long gian keeps active prices cached (getActivePricesCached in gian's pricing.ts). */
export const GIAN_PRICING_CACHE_SECONDS = 30;

/** What the admin module uses. Every part is a class or a store, so tests swap in fakes. */
export interface AiCreditsPort {
  wallets: WalletStore;
  /** AI use per guest chat, with its lead */
  chats: ChatUsageStore;
  catalogue: CreditCatalogueStore;
  gianAudit: GianAuditStore;
  topUps: TopUpStore;
  poolState: PoolStateStore;
  pool: AiPoolService;
  sync: CostSyncService;
  /** the OpenAI usage screen (OpenAI's usage, keys and projects + gian's calls per feature) */
  usage: OpenAiUsageService;
  /** sends the OpenAI alerts that are due now (also runs every 15 minutes) */
  alerts: Pick<PoolAlertService, "check" | "sendTest">;
  /** profit, adoption and real model prices over every client */
  insights: AiInsightsService;
  /** a price change reaches gian's AI requests within this many seconds */
  pricingCacheSeconds: number;
}

export interface AiCreditsModuleDeps {
  logger: Logger;
  mailer: Mailer;
  openai: OpenAiAdminConfig;
  /** active super admins' emails: who gets the low-pool alert */
  recipients: AlertRecipients;
  /** the admin console, for the link in the alert email */
  consoleUrl: string | null;
  /** false in tests and scripts: nothing runs on a timer */
  schedule: boolean;
  /** Eazotel support: always emailed when OpenAI needs money */
  supportEmail?: string;
  /** Eazotel's own WhatsApp number, for the alert numbers set in the console; null = email only */
  whatsapp?: WhatsappSender | null;
  overrides?: {
    wallets?: WalletStore;
    chats?: ChatUsageStore;
    catalogue?: CreditCatalogueStore;
    gianAudit?: GianAuditStore;
    costs?: ProviderCostStore;
    tracked?: TrackedCostStore;
    topUps?: TopUpStore;
    state?: PoolStateStore;
    /** null = OpenAI not configured */
    client?: OpenAiCosts | null;
    /** null = OpenAI's usage and keys not read */
    usageApi?: OpenAiUsageApi | null;
    insights?: AiInsightsStore;
  };
}

/**
 * AI credits for the admin console. Client wallets, the ledger, prices, packages and settings
 * live in gian's collections (gian charges every AI call); this module reads them and makes
 * staff changes with gian's own rules. It also owns the company OpenAI account view: costs
 * synced from OpenAI's Costs API, top-ups recorded by staff, the pool and its alerts.
 * No routes of its own: staff reach it through the admin module. See the README in this folder.
 */
export class AiCreditsModule implements AppModule {
  readonly name = "ai-credits";
  readonly port: AiCreditsPort;
  private readonly owned: { costs: ProviderCostStore; topUps: TopUpStore };
  private readonly scheduler: CostSyncScheduler | null;
  private readonly alertScheduler: PoolAlertScheduler | null;
  /** the OpenAI alerts, for a check on demand (console button, tests) */
  readonly alerts: PoolAlertService;

  constructor(deps: AiCreditsModuleDeps) {
    const { overrides = {} } = deps;
    const wallets = overrides.wallets ?? new WalletLedgerRepository();
    const catalogue = overrides.catalogue ?? new CreditCatalogueRepository();
    const state = overrides.state ?? new PoolStateRepository();
    this.owned = {
      costs: overrides.costs ?? new ProviderCostRepository(),
      topUps: overrides.topUps ?? new TopUpRepository(),
    };
    const client =
      overrides.client !== undefined
        ? overrides.client
        : deps.openai.OPENAI_ADMIN_KEY
          ? new OpenAiAdminClient(deps.openai.OPENAI_ADMIN_KEY)
          : null;

    const tracked = overrides.tracked ?? new TrackedCostRepository();
    const pool = new AiPoolService(
      this.owned.costs,
      tracked,
      this.owned.topUps,
      wallets,
      catalogue,
      state,
      client !== null,
    );
    const alerts = new PoolAlertService(pool, state, this.owned.topUps, tracked, deps.recipients, deps.mailer, deps.logger, deps.consoleUrl, {
      alwaysEmail: deps.supportEmail ? [deps.supportEmail] : [],
      whatsapp: deps.whatsapp ?? null,
    });
    const sync = new CostSyncService(client, this.owned.costs, state, alerts, deps.logger);

    if (!client) deps.logger.warn("OPENAI_ADMIN_KEY not set: the OpenAI pool and cost sync are off");
    this.scheduler = deps.schedule && client ? new CostSyncScheduler(sync, deps.logger) : null;
    this.alertScheduler = deps.schedule ? new PoolAlertScheduler(alerts, deps.logger) : null;
    this.alerts = alerts;

    this.port = {
      wallets,
      chats: overrides.chats ?? new ChatUsageRepository(),
      catalogue,
      gianAudit: overrides.gianAudit ?? new GianAuditRepository(),
      topUps: this.owned.topUps,
      poolState: state,
      pool,
      sync,
      usage: new OpenAiUsageService(
        overrides.usageApi !== undefined ? overrides.usageApi : client instanceof OpenAiAdminClient ? client : null,
        this.owned.costs,
        tracked,
        deps.logger,
      ),
      alerts,
      insights: new AiInsightsService(overrides.insights ?? new AiInsightsRepository(), catalogue, state),
      pricingCacheSeconds: GIAN_PRICING_CACHE_SECONDS,
    };
  }

  async init(): Promise<void> {
    // only our own collections; gian builds the indexes of its collections
    const { costs, topUps } = this.owned;
    if (costs instanceof ProviderCostRepository) await costs.ensureIndexes();
    if (topUps instanceof TopUpRepository) await topUps.ensureIndexes();
    this.scheduler?.start();
    this.alertScheduler?.start();
  }

  async shutdown(): Promise<void> {
    this.scheduler?.stop();
    this.alertScheduler?.stop();
  }
}
