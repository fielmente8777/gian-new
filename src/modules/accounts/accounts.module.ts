import type { Router } from "express";

import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import type { HotelLogoPort } from "../hotel-logo/index.js";
import type { AccountsConfig } from "./config/accounts.config.js";
import { AccountsController } from "./controllers/accounts.controller.js";
import { AccountRepository } from "./repositories/account.repository.js";
import { AccountsRoutes } from "./routes/accounts.routes.js";
import { AccountProvisioningService } from "./services/account-provisioning.service.js";
import { PropertiesService } from "./services/properties.service.js";
import type { AccountStore } from "./types/accounts.types.js";

export interface AccountsModuleDeps {
  config: AccountsConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  /** takes a new account's logo from its website (optional: without it the stock logo stays) */
  logos?: HotelLogoPort;
  overrides?: { store?: AccountStore; now?: () => Date };
}

/**
 * Setting up an account (onboarding) and adding locations. See README.md.
 * Owns: account_provisioning. Writes nexon's and gian's account records in their shapes.
 */
export class AccountsModule implements AppModule {
  readonly name = "accounts";
  readonly router: Router;

  constructor({ config, logger, auth, logos, overrides = {} }: AccountsModuleDeps) {
    const store = overrides.store ?? new AccountRepository();
    const controller = new AccountsController(
      new AccountProvisioningService(store, config, logger, overrides.now, logos ?? null),
      new PropertiesService(store, config, logger),
    );
    const limit = RateLimiter.create({ windowMs: 60_000, limit: 10 });
    this.router = new AccountsRoutes(controller, auth, limit).router;
  }
}
