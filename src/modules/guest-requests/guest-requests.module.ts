import { randomBytes } from "node:crypto";

import type { Router } from "express";

import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import type { GuestRequestsConfig } from "./config/guest-requests.config.js";
import { GuestRequestsController } from "./controllers/guest-requests.controller.js";
import { GuestPass } from "./domain/guest-pass.js";
import { GuestRequestsRepository } from "./repositories/guest-requests.repository.js";
import { GuestRequestsRoutes } from "./routes/guest-requests.routes.js";
import { GrmSetupService } from "./services/grm-setup.service.js";
import { GuestRequestsService } from "./services/guest-requests.service.js";
import type { GuestRequestsPort, GuestRequestsStore } from "./types/guest-requests.types.js";

export interface GuestRequestsModuleDeps {
  config: GuestRequestsConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  overrides?: { store?: GuestRequestsStore; now?: () => Date };
}

/**
 * GRM (guest request management): the room-QR guest site and the dashboard's guest requests
 * and emergency alerts. Replaces HMSBackend over its collections (requests, locationshareds);
 * reads nexon Rooms, Bookings and BookingEngineData to log guests in. See README.md.
 */
export class GuestRequestsModule implements AppModule {
  readonly name = "guest-requests";
  readonly router: Router;
  /** the staff side of GRM, for the admin console */
  readonly port: GuestRequestsPort;
  private readonly store: GuestRequestsStore;

  constructor({ config, logger, auth, overrides = {} }: GuestRequestsModuleDeps) {
    this.store = overrides.store ?? new GuestRequestsRepository();
    let secret = config.GRM_GUEST_SECRET;
    if (!secret) {
      secret = randomBytes(32).toString("base64url");
      logger.warn("GRM_GUEST_SECRET not set: guests of the GRM site log in again after each restart");
    }
    const service = new GuestRequestsService(this.store, new GuestPass(secret), overrides.now);
    this.port = service;
    // per address: a hotel's guests often share its Wi-Fi address, so generous, but stops guessing room numbers
    const loginLimit = RateLimiter.create({ windowMs: 60_000, limit: 30 });
    const guestLimit = RateLimiter.create({ windowMs: 60_000, limit: 120 });
    this.router = new GuestRequestsRoutes(new GuestRequestsController(service, new GrmSetupService(this.store, overrides.now)), auth, loginLimit, guestLimit).router;
  }

  async init(): Promise<void> {
    if (this.store instanceof GuestRequestsRepository) await this.store.ensureIndexes();
  }
}
