import type { Router } from "express";

import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { HomeLayoutController } from "./controllers/home-layout.controller.js";
import { HomeLayoutRepository } from "./repositories/home-layout.repository.js";
import { HomeLayoutRoutes } from "./routes/home-layout.routes.js";
import { HomeLayoutService } from "./services/home-layout.service.js";
import type { HomeLayoutStore } from "./types/home-layout.types.js";

export interface HomeLayoutModuleDeps {
  logger: Logger;
  auth: AuthenticateMiddleware;
  /** Tests replace the collection. */
  store?: HomeLayoutStore;
}

/**
 * Which blocks the dashboard's home page shows for each property (Google Ads first for a hotel
 * that only runs ads, and so on). Owns home_layouts. See README.md in this folder.
 */
export class HomeLayoutModule implements AppModule {
  readonly name = "home-layout";
  readonly router: Router;
  private readonly store: HomeLayoutStore;

  constructor(private readonly deps: HomeLayoutModuleDeps) {
    this.store = deps.store ?? new HomeLayoutRepository();
    this.router = new HomeLayoutRoutes(new HomeLayoutController(new HomeLayoutService(this.store)), deps.auth).router;
  }

  async init(): Promise<void> {
    try {
      if (this.store instanceof HomeLayoutRepository) await this.store.ensureIndexes();
    } catch (err) {
      this.deps.logger.warn({ err }, "home layouts: index not made");
    }
  }
}
