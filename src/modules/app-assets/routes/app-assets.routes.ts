import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AppAssetsController } from "../controllers/app-assets.controller.js";
import { publicAppAssetsSchema } from "../dtos/app-assets.dto.js";

/** /api/v1/public/app-assets: no sign-in, because the app needs its pictures before login too. */
export class PublicAppAssetsRoutes extends BaseRoutes {
  constructor(c: AppAssetsController) {
    super("/public", { tag: "App assets" });
    this.get(
      "/app-assets",
      {
        summary: "The mobile app's images and icons, with their links",
        description:
          "Find an asset by its `key`, which never changes. A replaced file gets a new `url`, so links can be cached.",
        response: { schema: publicAppAssetsSchema },
      },
      c.publicList,
    );
  }
}
