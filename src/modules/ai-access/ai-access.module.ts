import type { Router } from "express";

import type { AppModule } from "../../shared/module/app-module.js";
import type { CreditCatalogueStore, WalletStore } from "../ai-credits/index.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { AiAccessController } from "./controllers/ai-access.controller.js";
import { AiAccessRoutes } from "./routes/ai-access.routes.js";
import { AiAccessService } from "./services/ai-access.service.js";

export interface AiAccessModuleDeps {
  auth: AuthenticateMiddleware;
  /** from the ai-credits module: gian's wallets and credit settings */
  wallets: Pick<WalletStore, "find">;
  catalogue: Pick<CreditCatalogueStore, "getSettings">;
}

/**
 * The hotel side of AI credits: whether AI is on for the signed-in account. The wallet, its
 * charges and the settings stay in gian's collections (ai-credits module).
 */
export class AiAccessModule implements AppModule {
  readonly name = "ai-access";
  readonly router: Router;

  constructor({ auth, wallets, catalogue }: AiAccessModuleDeps) {
    this.router = new AiAccessRoutes(new AiAccessController(new AiAccessService(wallets, catalogue)), auth).router;
  }
}
