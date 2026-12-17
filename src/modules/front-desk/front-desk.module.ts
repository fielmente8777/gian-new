import type { Router } from "express";

import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { FrontDeskController } from "./controllers/front-desk.controller.js";
import { FrontDeskRepository } from "./repositories/front-desk.repository.js";
import { FrontDeskRoutes } from "./routes/front-desk.routes.js";
import { FrontDeskService } from "./services/front-desk.service.js";
import type { FrontDeskStore, StayPricing } from "./types/front-desk.types.js";

export interface FrontDeskModuleDeps {
  auth: AuthenticateMiddleware;
  /** the booking engine's prices, to re-price a stay whose nights change */
  pricing?: StayPricing;
  overrides?: { store?: FrontDeskStore; now?: () => Date };
}

/** The Front Desk room calendar over nexon's Rooms and Bookings. See README.md. */
export class FrontDeskModule implements AppModule {
  readonly name = "front-desk";
  readonly router: Router;

  constructor({ auth, pricing, overrides = {} }: FrontDeskModuleDeps) {
    const service = new FrontDeskService(overrides.store ?? new FrontDeskRepository(), pricing ?? null, overrides.now);
    this.router = new FrontDeskRoutes(new FrontDeskController(service), auth).router;
  }
}
