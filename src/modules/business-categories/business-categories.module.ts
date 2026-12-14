import { Router } from "express";

import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import type { ProfilesPort } from "../profiles/index.js";
import { BusinessCategoriesController } from "./controllers/business-categories.controller.js";
import { BusinessCategoriesRepository } from "./repositories/business-categories.repository.js";
import { BusinessCategoriesRoutes, PublicBusinessCategoriesRoutes } from "./routes/business-categories.routes.js";
import { BusinessCategoriesService } from "./services/business-categories.service.js";
import { ClientCategoryService } from "./services/client-category.service.js";
import type { BusinessCategoriesPort, BusinessCategoryStore } from "./types/business-categories.types.js";

export interface BusinessCategoriesModuleDeps {
  logger: Logger;
  auth: AuthenticateMiddleware;
  profiles: Pick<ProfilesPort, "findByNdid" | "setBusinessCategory">;
  /** Tests replace the collection. */
  store?: BusinessCategoryStore;
}

/**
 * What kind of business each client is (hotel, resort, travel company ...). Owns
 * business_categories; the client's choice is Zucks_profile.businessCategory (a code).
 * Staff manage the list through the admin module (`port`). See README.md in this folder.
 */
export class BusinessCategoriesModule implements AppModule {
  readonly name = "business-categories";
  readonly router: Router;
  readonly port: BusinessCategoriesPort;
  private readonly service: BusinessCategoriesService;
  private readonly store: BusinessCategoryStore;

  constructor(private readonly deps: BusinessCategoriesModuleDeps) {
    const store = deps.store ?? new BusinessCategoriesRepository();
    this.service = new BusinessCategoriesService(store);
    this.port = this.service;
    const controller = new BusinessCategoriesController(this.service, new ClientCategoryService(this.service, deps.profiles));
    const limit = RateLimiter.create({ windowMs: 60_000, limit: 20 });
    this.router = Router();
    this.router.use(new BusinessCategoriesRoutes(controller, deps.auth, limit).router);
    this.router.use(new PublicBusinessCategoriesRoutes(controller).router);
    this.store = store;
  }

  async init(): Promise<void> {
    try {
      if (this.store instanceof BusinessCategoriesRepository) await this.store.ensureIndexes();
      await this.service.seedDefaults();
    } catch (err) {
      // a renamed default can clash with a name; never stop the server for the list
      this.deps.logger.warn({ err }, "business categories: defaults not added");
    }
  }
}
