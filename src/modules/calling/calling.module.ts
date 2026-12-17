import type { Router } from "express";

import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { CallingController } from "./controllers/calling.controller.js";
import { CallingRepository } from "./repositories/calling.repository.js";
import { CallingRoutes } from "./routes/calling.routes.js";
import { BalanceAlertService } from "./services/balance-alert.service.js";
import type { CallingStore } from "./types/calling.types.js";

export interface CallingModuleDeps {
  auth: AuthenticateMiddleware;
  /** tests replace the Mongo store and the clock */
  overrides?: { store?: CallingStore; now?: () => Date };
}

/** Exotel calling for the dashboard. Reads gian's Exotel data; owns nothing. See README.md. */
export class CallingModule implements AppModule {
  readonly name = "calling";
  readonly router: Router;

  constructor({ auth, overrides = {} }: CallingModuleDeps) {
    const alerts = new BalanceAlertService(overrides.store ?? new CallingRepository(), overrides.now);
    this.router = new CallingRoutes(new CallingController(alerts), auth).router;
  }
}
