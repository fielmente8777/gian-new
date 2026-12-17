import express, { type RequestHandler } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { MediaController } from "../controllers/media.controller.js";
import { ImageUploadQueryDto, uploadedImageSchema } from "../dtos/media.dto.js";

/** /api/v1/media/* */
export class MediaRoutes extends BaseRoutes {
  constructor(c: MediaController, auth: AuthenticateMiddleware, maxBytes: number, limit: RequestHandler) {
    super("/media", { tag: "Media" });
    // the photo is the raw body (Content-Type image/jpeg | image/png | image/webp)
    const rawImage = express.raw({ type: ["image/*", "application/octet-stream"], limit: maxBytes + 1024 });

    this.post(
      "/images",
      {
        summary: "Upload one photo (room photos, …)",
        description:
          "Send the file as the body with its Content-Type. JPEG, PNG or WebP only (checked from the file itself), " +
          "up to MEDIA_MAX_IMAGE_MB. Stored as <folder>/<ndid>/<hid>/<random>.<ext>. Answers its public link.",
        query: ImageUploadQueryDto,
        response: { schema: uploadedImageSchema },
        errors: {
          400: "IMAGE_MISSING | IMAGE_TOO_LARGE | IMAGE_TYPE_NOT_ALLOWED",
          403: "PROPERTY_ACCESS_DENIED",
          503: "MEDIA_UPLOAD_DISABLED",
        },
      },
      limit,
      auth.require(),
      rawImage,
      c.uploadImage,
    );
  }
}
