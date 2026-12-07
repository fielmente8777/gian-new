import type { Router } from "express";

import type { MediaUrls } from "../../integrations/aws/media-urls.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { GalleryController } from "./controllers/gallery.controller.js";
import { WebsiteRepository } from "./repositories/website.repository.js";
import { WebsiteRoutes } from "./routes/website.routes.js";
import { GalleryService } from "./services/gallery.service.js";
import type { WebsiteStore } from "./types/website.types.js";

export interface WebsiteModuleDeps {
  auth: AuthenticateMiddleware;
  /** the account's website domain (Zucks_profile.domain), as nexon finds its WebsiteData */
  domainOf: (ndid: string) => Promise<string | null>;
  mediaUrls?: MediaUrls;
  overrides?: { store?: WebsiteStore };
}

/** The hotel's website content over nexon's WebsiteData (and the engine banner). See README.md. */
export class WebsiteModule implements AppModule {
  readonly name = "website";
  readonly router: Router;

  constructor({ auth, domainOf, mediaUrls, overrides = {} }: WebsiteModuleDeps) {
    const store = overrides.store ?? new WebsiteRepository();
    this.router = new WebsiteRoutes(new GalleryController(new GalleryService(store, domainOf, mediaUrls)), auth).router;
  }
}
