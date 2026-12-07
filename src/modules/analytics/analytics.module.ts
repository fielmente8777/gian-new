import type { Router } from "express";

import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { AnalyticsController } from "./controllers/analytics.controller.js";
import { CallStatsRepository } from "./repositories/call-stats.repository.js";
import { LeadStatsRepository } from "./repositories/lead-stats.repository.js";
import { AnalyticsRoutes } from "./routes/analytics.routes.js";
import { AnalyticsService } from "./services/analytics.service.js";
import type { CallStatsStore, LeadStatsStore } from "./types/analytics.types.js";

export interface AnalyticsModuleDeps {
  auth: AuthenticateMiddleware;
  /** Tests replace the Mongo stores and the clock. */
  overrides?: { leads?: LeadStatsStore; calls?: CallStatsStore; now?: () => Date };
}

/**
 * The dashboard's numbers: lead counts (home page) and call analytics. Owns nothing: reads
 * gian's ContactUs, whatsapp-conversations and calls. See README.md.
 */
export class AnalyticsModule implements AppModule {
  readonly name = "analytics";
  readonly router: Router;

  constructor({ auth, overrides = {} }: AnalyticsModuleDeps) {
    const service = new AnalyticsService(
      overrides.leads ?? new LeadStatsRepository(),
      overrides.calls ?? new CallStatsRepository(),
      overrides.now,
    );
    this.router = new AnalyticsRoutes(new AnalyticsController(service), auth).router;
  }
}
