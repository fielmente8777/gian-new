import type { Router } from "express";

import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { LeadListController } from "./controllers/lead-list.controller.js";
import { LeadListRepository } from "./repositories/lead-list.repository.js";
import { LeadListRoutes } from "./routes/lead-list.routes.js";
import { LeadListService } from "./services/lead-list.service.js";
import type { LeadStore } from "./types/lead-list.types.js";

export interface LeadListModuleDeps {
  auth: AuthenticateMiddleware;
  overrides?: { store?: LeadStore };
}

/**
 * The hotel's leads (gian's ContactUs). For now the read side the dashboard v3 needs (the list);
 * creating and changing leads moves here next. See README.md.
 */
export class LeadListModule implements AppModule {
  readonly name = "lead-list";
  readonly router: Router;

  constructor({ auth, overrides = {} }: LeadListModuleDeps) {
    const service = new LeadListService(overrides.store ?? new LeadListRepository());
    this.router = new LeadListRoutes(new LeadListController(service), auth).router;
  }
}
