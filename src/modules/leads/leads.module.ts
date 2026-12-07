import type { Router } from "express";

import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { LeadsController } from "./controllers/leads.controller.js";
import { LeadRepository } from "./repositories/lead.repository.js";
import { LeadsRoutes } from "./routes/leads.routes.js";
import { LeadsService } from "./services/leads.service.js";
import type { LeadStore } from "./types/leads.types.js";

export interface LeadsModuleDeps {
  auth: AuthenticateMiddleware;
  overrides?: { store?: LeadStore };
}

/**
 * The hotel's leads (gian's ContactUs). For now the read side the dashboard v3 needs (the list);
 * creating and changing leads moves here next. See README.md.
 */
export class LeadsModule implements AppModule {
  readonly name = "leads";
  readonly router: Router;

  constructor({ auth, overrides = {} }: LeadsModuleDeps) {
    const service = new LeadsService(overrides.store ?? new LeadRepository());
    this.router = new LeadsRoutes(new LeadsController(service), auth).router;
  }
}
