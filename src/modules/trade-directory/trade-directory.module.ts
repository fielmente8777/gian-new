import type { Router } from "express";

import type { Mailer } from "../../integrations/mail/mailer.js";
import type { WhatsappSender } from "../../integrations/whatsapp/whatsapp-cloud.client.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import type { TradeDirectoryConfig } from "./config/trade-directory.config.js";
import { TradeDirectoryController, type UserNameLookup } from "./controllers/trade-directory.controller.js";
import { AccessRepository } from "./repositories/access.repository.js";
import { ImportJobRepository } from "./repositories/import-job.repository.js";
import { OutreachRepository } from "./repositories/outreach.repository.js";
import { PartnerRepository } from "./repositories/partner.repository.js";
import { TradeDirectoryPublicRoutes } from "./routes/trade-directory-public.routes.js";
import { TradeDirectoryRoutes } from "./routes/trade-directory.routes.js";
import { DirectoryService } from "./services/directory.service.js";
import { ImportService } from "./services/import.service.js";
import { OptOutLinks } from "./services/opt-out-links.js";
import { OutreachRunner } from "./services/outreach-runner.js";
import { OutreachService, type HotelLookup, type OutreachCredits } from "./services/outreach.service.js";
import { PartnerImporter } from "./services/partner-importer.js";
import { WhatsappWallet } from "./services/whatsapp-wallet.js";
import { OpenAiChatClient } from "../../integrations/openai/openai-chat.client.js";
import { CategoryRepository } from "./repositories/category.repository.js";
import { CategoryCatalog } from "./services/category-catalog.js";
import { ImportAnalyzer } from "./services/import-analyzer.js";

export interface TradeDirectoryModuleDeps {
  config: TradeDirectoryConfig;
  logger: Logger;
  mailer: Mailer;
  /** Eazotel's WhatsApp number (null when not configured: the channel stays off) */
  whatsapp: WhatsappSender | null;
  auth: AuthenticateMiddleware;
  /** this API's public URL: opt-out links point here */
  publicUrl: string;
  /** hotel name and email (replies to outreach emails go to the hotel) */
  hotels: HotelLookup;
  /** a hotel user's name, for "edited / hidden by" in the console */
  userName?: UserNameLookup;
  /** the client's credit wallet; null = outreach is free */
  credits: OutreachCredits | null;
  /** run the outreach sender in this process (off in tests) */
  schedule: boolean;
  /** OpenAI key + model for the import AI (category and columns of a sheet); no key = header rules */
  openai?: { OPENAI_API_KEY?: string; OPENAI_CHAT_MODEL: string };
}

/** What the admin module uses. */
export interface TradeDirectoryPort {
  directory: DirectoryService;
  imports: ImportService;
  outreach: OutreachService;
  /** the categories (database), editable by staff */
  categories: CategoryCatalog;
  /** what an imported sheet is: category and columns (AI, or rules) */
  analyzer: ImportAnalyzer;
  /** a client's hotel name (for access granted by staff) */
  hotels: HotelLookup;
}

/**
 * Trade Directory: Eazotel's shared list of travel agents, MICE, wedding planners… plus every
 * client's own contacts, in ONE collection, with who added each row. Imports (file, link, one
 * by one) merge duplicates; clients see the shared list masked and reach partners through
 * Eazotel (email / WhatsApp), paid with credits. See README.md.
 * Owns: trade_partners, trade_imports, trade_directory_access, trade_outreach, trade_outreach_log.
 */
export class TradeDirectoryModule implements AppModule {
  readonly name = "trade-directory";
  readonly router: Router;
  readonly legacyRouter: Router;
  readonly port: TradeDirectoryPort;

  private readonly partners = new PartnerRepository();
  private readonly jobs = new ImportJobRepository();
  private readonly access = new AccessRepository();
  private readonly campaigns = new OutreachRepository();
  private readonly wallet = new WhatsappWallet();
  private readonly catalog: CategoryCatalog;
  private readonly runner: OutreachRunner;

  constructor(private readonly deps: TradeDirectoryModuleDeps) {
    const { config, logger } = deps;
    const secret = config.TRADE_DIRECTORY_OPTOUT_SECRET;
    const optOut = secret ? new OptOutLinks(secret, deps.publicUrl) : null;
    if (!optOut) logger.warn("TRADE_DIRECTORY_OPTOUT_SECRET is not set: Trade Directory email outreach is off");
    if (!deps.whatsapp || !config.TRADE_WHATSAPP_TEMPLATES.trim())
      logger.warn("Trade Directory WhatsApp is off: needs the WhatsApp client settings and TRADE_WHATSAPP_TEMPLATES");

    const importer = new PartnerImporter(this.partners);
    const wallet = this.wallet;
    const directory = new DirectoryService(this.partners, this.access, importer, config.TRADE_DIRECTORY_AUTO_APPROVE);
    this.catalog = new CategoryCatalog(new CategoryRepository(), logger);
    const ai = deps.openai?.OPENAI_API_KEY ? new OpenAiChatClient(deps.openai.OPENAI_API_KEY, deps.openai.OPENAI_CHAT_MODEL) : null;
    if (!ai) logger.info("OPENAI_API_KEY is not set: Trade Directory imports detect category and columns by rules");
    const analyzer = new ImportAnalyzer(ai, () => this.catalog.list(), logger);
    const imports = new ImportService(this.jobs, importer, logger, () => directory.invalidate(), undefined, undefined, analyzer, this.catalog);
    const outreach = new OutreachService(this.partners, this.campaigns, config, {
      mailer: deps.mailer,
      whatsapp: deps.whatsapp,
      optOut,
      credits: deps.credits,
      wallet,
      logger,
    });
    this.runner = new OutreachRunner(this.campaigns, this.partners, config, {
      mailer: deps.mailer,
      whatsapp: deps.whatsapp,
      optOut,
      credits: deps.credits,
      wallet,
      hotels: deps.hotels,
      logger,
    });
    this.port = { directory, imports, outreach, categories: this.catalog, analyzer, hotels: deps.hotels };

    this.router = new TradeDirectoryRoutes(new TradeDirectoryController(directory, imports, outreach, deps.hotels, this.catalog, deps.userName, config.TRADE_DIRECTORY_CLIENT_EDIT), deps.auth).router;
    this.legacyRouter = new TradeDirectoryPublicRoutes(this.partners, optOut, RateLimiter.create({ windowMs: 60_000, limit: 20 })).router;
  }

  async init(): Promise<void> {
    await Promise.all([
      this.partners.ensureIndexes(),
      this.jobs.ensureIndexes(),
      this.wallet.ensureIndexes(),
      this.access.ensureIndexes(),
      this.campaigns.ensureIndexes(),
      this.catalog.start(),
    ]);
    if (this.deps.schedule) this.runner.start();
  }

  async shutdown(): Promise<void> {
    this.runner.stop();
    this.catalog.stop();
  }
}
