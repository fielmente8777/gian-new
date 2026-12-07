import type { Router } from "express";

import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { SessionController } from "./controllers/session.controller.js";
import { SessionRoutes } from "./routes/session.routes.js";
import { SessionViewService } from "./services/session-view.service.js";
import type { SessionSources } from "./types/session.types.js";

export interface SessionModuleDeps extends SessionSources {
  auth: AuthenticateMiddleware;
  /** tests fix the clock */
  now?: () => Date;
}

/**
 * The hotel dashboard's start-up call, GET /api/v1/session. Stores nothing: it reads the
 * users, profiles and subscriptions modules. See README.md.
 */
export class SessionModule implements AppModule {
  readonly name = "session";
  readonly router: Router;
  readonly view: SessionViewService;

  constructor({ auth, now, ...sources }: SessionModuleDeps) {
    this.view = new SessionViewService(sources, now);
    this.router = new SessionRoutes(new SessionController(this.view), auth).router;
  }
}
