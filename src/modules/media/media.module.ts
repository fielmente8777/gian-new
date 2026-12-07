import type { Router } from "express";

import type { AwsConfig } from "../../integrations/aws/aws.config.js";
import { S3Client } from "../../integrations/aws/s3.client.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import { MediaController } from "./controllers/media.controller.js";
import { MediaRoutes } from "./routes/media.routes.js";
import { ImageUploadService, type ImageUploader } from "./services/image-upload.service.js";

export interface MediaModuleDeps {
  config: AwsConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  overrides?: { uploader?: ImageUploader | null };
}

/** Photo uploads to the media S3 bucket (served from media.eazotel.com). See README.md. */
export class MediaModule implements AppModule {
  readonly name = "media";
  readonly router: Router;

  constructor({ config, logger, auth, overrides = {} }: MediaModuleDeps) {
    const uploader =
      overrides.uploader !== undefined
        ? overrides.uploader
        : config.MEDIA_S3_BUCKET && config.MEDIA_AWS_ACCESS_KEY_ID && config.MEDIA_AWS_SECRET_ACCESS_KEY
          ? new S3Client(config.MEDIA_S3_BUCKET, config.MEDIA_S3_REGION, {
              accessKeyId: config.MEDIA_AWS_ACCESS_KEY_ID,
              secretAccessKey: config.MEDIA_AWS_SECRET_ACCESS_KEY,
            })
          : null;
    if (!uploader) logger.warn("MEDIA_S3_BUCKET / MEDIA_AWS_* not set: photo uploads answer 503 MEDIA_UPLOAD_DISABLED");
    const maxBytes = config.MEDIA_MAX_IMAGE_MB * 1_048_576;
    const service = new ImageUploadService(uploader, config.MEDIA_PUBLIC_URL, maxBytes);
    // a person uploads a few photos a minute; 60 a minute per address is plenty
    this.router = new MediaRoutes(new MediaController(service), auth, maxBytes, RateLimiter.create({ windowMs: 60_000, limit: 60 })).router;
  }
}
