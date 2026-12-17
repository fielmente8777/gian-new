import type { Router } from "express";

import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { NotificationsController } from "./controllers/notifications.controller.js";
import { NotificationRepository } from "./repositories/notification.repository.js";
import { NotificationsRoutes } from "./routes/notifications.routes.js";
import { NotificationsService } from "./services/notifications.service.js";
import type { NotificationStore, ServingCheck } from "./types/notifications.types.js";

export interface NotificationsModuleDeps {
  auth: AuthenticateMiddleware;
  /** false while the account's subscription is paused or has ended */
  serving: ServingCheck;
  /** tests replace the Mongo store */
  overrides?: { store?: NotificationStore };
}

/**
 * The dashboard bell over gian's in-app notifications. gian still creates them and pushes them
 * live (websocket, browser push); this module lists them and records read / removed / muted.
 * Owns nothing. See README.md.
 */
export class NotificationsModule implements AppModule {
  readonly name = "notifications";
  readonly router: Router;

  constructor({ auth, serving, overrides = {} }: NotificationsModuleDeps) {
    const service = new NotificationsService(overrides.store ?? new NotificationRepository(), serving);
    this.router = new NotificationsRoutes(new NotificationsController(service), auth).router;
  }
}
