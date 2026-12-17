import type { Router } from "express";

import type { AwsConfig } from "../../integrations/aws/aws.config.js";
import { S3Client } from "../../integrations/aws/s3.client.js";
import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import { AppAssetsController } from "./controllers/app-assets.controller.js";
import { AppAssetsRepository } from "./repositories/app-assets.repository.js";
import { PublicAppAssetsRoutes } from "./routes/app-assets.routes.js";
import { AppAssetsService } from "./services/app-assets.service.js";
import type { AppAssetsPort, AppAssetStore, AppAssetUploader } from "./types/app-assets.types.js";

const UPLOAD_TIMEOUT_MS = 30_000;

export interface AppAssetsModuleDeps {
  config: AwsConfig;
  logger: Logger;
  /** Tests replace the collection and S3. */
  overrides?: { store?: AppAssetStore; uploader?: AppAssetUploader | null };
}

/**
 * The mobile app's pictures and icons. Staff upload them in the admin console (admin module,
 * `port`); the app reads the list from /api/v1/public/app-assets. Owns app_assets. See README.md.
 */
export class AppAssetsModule implements AppModule {
  readonly name = "app-assets";
  readonly router: Router;
  readonly port: AppAssetsPort;
  private readonly store: AppAssetStore;

  constructor({ config, logger, overrides = {} }: AppAssetsModuleDeps) {
    this.store = overrides.store ?? new AppAssetsRepository();
    const uploader = overrides.uploader !== undefined ? overrides.uploader : AppAssetsModule.s3(config);
    if (!uploader)
      logger.warn("MEDIA_S3_BUCKET / MEDIA_AWS_* not set: app asset uploads answer 503 MEDIA_UPLOAD_DISABLED");
    const service = new AppAssetsService(
      this.store,
      uploader,
      config.MEDIA_PUBLIC_URL,
      config.MEDIA_MAX_IMAGE_MB * 1_048_576,
    );
    this.port = service;
    this.router = new PublicAppAssetsRoutes(new AppAssetsController(service)).router;
  }

  async init(): Promise<void> {
    if (this.store instanceof AppAssetsRepository) await this.store.ensureIndexes();
  }

  private static s3(config: AwsConfig): S3Client | null {
    const { MEDIA_S3_BUCKET, MEDIA_S3_REGION, MEDIA_AWS_ACCESS_KEY_ID, MEDIA_AWS_SECRET_ACCESS_KEY } = config;
    if (!MEDIA_S3_BUCKET || !MEDIA_AWS_ACCESS_KEY_ID || !MEDIA_AWS_SECRET_ACCESS_KEY) return null;
    return new S3Client(
      MEDIA_S3_BUCKET,
      MEDIA_S3_REGION,
      { accessKeyId: MEDIA_AWS_ACCESS_KEY_ID, secretAccessKey: MEDIA_AWS_SECRET_ACCESS_KEY },
      (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(UPLOAD_TIMEOUT_MS) }),
    );
  }
}
