import type { Router } from "express";

import { MediaUrls } from "../../integrations/aws/media-urls.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { RoomsController } from "./controllers/rooms.controller.js";
import { RoomRepository } from "./repositories/room.repository.js";
import { RoomsRoutes } from "./routes/rooms.routes.js";
import { RoomsService } from "./services/rooms.service.js";
import type { RoomStore } from "./types/rooms.types.js";

export interface RoomsModuleDeps {
  auth: AuthenticateMiddleware;
  /** turns old S3 photo links into CloudFront ones (media.eazotel.com) */
  mediaUrls?: MediaUrls;
  overrides?: { store?: RoomStore; now?: () => Date };
}

/** The booking engine's room types (phase 1: nexon's Rooms collection). See README.md. */
export class RoomsModule implements AppModule {
  readonly name = "rooms";
  readonly router: Router;

  constructor({ auth, mediaUrls, overrides = {} }: RoomsModuleDeps) {
    const service = new RoomsService(overrides.store ?? new RoomRepository(), overrides.now, mediaUrls);
    this.router = new RoomsRoutes(new RoomsController(service), auth).router;
  }
}
