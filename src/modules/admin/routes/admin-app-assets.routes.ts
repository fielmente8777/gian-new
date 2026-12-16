import express from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import { RateLimiter } from "../../../shared/middlewares/rate-limit.middleware.js";
import type { AdminAppAssetsController } from "../controllers/admin-app-assets.controller.js";
import {
  AddAppAssetQueryDto,
  adminAppAssetSchema,
  adminAppAssetsSchema,
  AppAssetParamsDto,
  UpdateAppAssetDto,
} from "../dtos/admin-app-assets.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/app-assets: the mobile app's pictures and icons. Needs `app_assets.manage`
 * (advanced; super admins have it), because every phone shows a change at once.
 */
export class AdminAppAssetsRoutes extends BaseRoutes {
  constructor(c: AdminAppAssetsController, auth: AdminAuthenticateMiddleware, maxBytes: number) {
    super("/admin/app-assets", { tag: "Admin app assets" });
    const manage = auth.require("app_assets.manage");
    const uploads = RateLimiter.create({ windowMs: 60_000, limit: 60 });
    // the file is the raw body
    const file = express.raw({ type: ["image/*", "application/octet-stream"], limit: maxBytes + 1024 });
    const fileErrors = {
      400: "ASSET_MISSING | ASSET_TOO_LARGE | ASSET_TYPE_NOT_ALLOWED | ASSET_SVG_UNSAFE",
      413: "BODY_TOO_LARGE",
      503: "MEDIA_UPLOAD_DISABLED",
    };
    const missing = { 404: "APP_ASSET_NOT_FOUND" };

    this.get(
      "/",
      { summary: "Every app asset, newest first", response: { schema: adminAppAssetsSchema } },
      manage,
      c.page,
    );
    this.post(
      "/",
      {
        summary: "Upload a new app asset",
        description:
          "Send the file as the body with its Content-Type: PNG, JPEG, WebP, GIF or SVG (checked from the file itself), " +
          "up to MEDIA_MAX_IMAGE_MB. The key the app uses is made from the name and never changes.",
        query: AddAppAssetQueryDto,
        response: { status: 201, schema: adminAppAssetSchema },
        errors: { ...fileErrors, 409: "APP_ASSET_KEY_TAKEN | APP_ASSET_LIMIT" },
      },
      manage,
      uploads,
      file,
      c.add,
    );
    this.put(
      "/:key/file",
      {
        summary: "Replace an asset's file",
        description: "Same key, new link. Send the file as the body.",
        params: AppAssetParamsDto,
        response: { schema: adminAppAssetSchema },
        errors: { ...fileErrors, ...missing },
      },
      manage,
      uploads,
      file,
      c.replaceFile,
    );
    this.patch(
      "/:key",
      {
        summary: "Rename an asset or change its kind",
        description: "The key stays the same.",
        params: AppAssetParamsDto,
        body: UpdateAppAssetDto,
        response: { schema: adminAppAssetSchema },
        errors: missing,
      },
      manage,
      c.update,
    );
    this.delete(
      "/:key",
      {
        summary: "Take an asset off the list",
        description: "The file itself stays, so phones holding an older list keep working.",
        params: AppAssetParamsDto,
        response: { status: 204 },
        errors: missing,
      },
      manage,
      c.remove,
    );
  }
}
