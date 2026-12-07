import type { Router } from "express";

import type { MediaUrls } from "../../integrations/aws/media-urls.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { RoomPhotoGroup } from "./types/website.types.js";
import { ContentController } from "./controllers/content.controller.js";
import { GalleryController } from "./controllers/gallery.controller.js";
import { WebsiteRepository } from "./repositories/website.repository.js";
import { WebsiteRoutes } from "./routes/website.routes.js";
import { ContentService } from "./services/content.service.js";
import { GalleryService } from "./services/gallery.service.js";
import type { WebsiteStore } from "./types/website.types.js";

export interface WebsiteModuleDeps {
  auth: AuthenticateMiddleware;
  /** the account's website domain (Zucks_profile.domain), as nexon finds its WebsiteData */
  domainOf: (ndid: string) => Promise<string | null>;
  mediaUrls?: MediaUrls;
  /** the property's room photos (rooms module) */
  roomPhotos?: (ndid: string, hid: string) => Promise<RoomPhotoGroup[]>;
  overrides?: { store?: WebsiteStore };
}

/** The hotel's website content over nexon's WebsiteData (and the engine banner). See README.md. */
export class WebsiteModule implements AppModule {
  readonly name = "website";
  readonly router: Router;

  constructor({ auth, domainOf, mediaUrls, roomPhotos, overrides = {} }: WebsiteModuleDeps) {
    const store = overrides.store ?? new WebsiteRepository();
    const gallery = new GalleryController(new GalleryService(store, domainOf, mediaUrls, roomPhotos));
    // public: a booking page loads it once per visit; 120 a minute per address is plenty
    const content = new ContentController(new ContentService(store, domainOf, mediaUrls));
    this.router = new WebsiteRoutes(gallery, content, auth, RateLimiter.create({ windowMs: 60_000, limit: 120 })).router;
  }
}
