import type { AwsConfig } from "../../integrations/aws/aws.config.js";
import { S3Client } from "../../integrations/aws/s3.client.js";
import type { Logger } from "../../shared/logger/logger.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { ImageUploader } from "../media/index.js";
import { HotelLogoRepository } from "./repositories/hotel-logo.repository.js";
import { HotelLogoService } from "./services/hotel-logo.service.js";
import { SafeFetch } from "./services/safe-fetch.js";
import { WebsiteLogoFinder } from "./services/website-logo-finder.js";
import type { HotelLogoStore } from "./types/hotel-logo.types.js";

export interface HotelLogoModuleDeps {
  config: AwsConfig;
  logger: Logger;
  overrides?: { store?: HotelLogoStore; uploader?: ImageUploader | null; finder?: Pick<WebsiteLogoFinder, "find"> };
}

/**
 * A property's logo taken from its own website, over the stock placeholder only. No routes:
 * accounts calls it after sign-up, scripts/backfill-logos-from-google.ts for older clients.
 * See README.md.
 */
export class HotelLogoModule implements AppModule {
  readonly name = "hotel-logo";
  readonly service: HotelLogoService;

  constructor({ config, logger, overrides = {} }: HotelLogoModuleDeps) {
    const uploader =
      overrides.uploader !== undefined
        ? overrides.uploader
        : config.MEDIA_S3_BUCKET && config.MEDIA_AWS_ACCESS_KEY_ID && config.MEDIA_AWS_SECRET_ACCESS_KEY
          ? new S3Client(config.MEDIA_S3_BUCKET, config.MEDIA_S3_REGION, {
              accessKeyId: config.MEDIA_AWS_ACCESS_KEY_ID,
              secretAccessKey: config.MEDIA_AWS_SECRET_ACCESS_KEY,
            })
          : null;
    this.service = new HotelLogoService(
      overrides.finder ?? new WebsiteLogoFinder(new SafeFetch()),
      overrides.store ?? new HotelLogoRepository(),
      uploader,
      config.MEDIA_PUBLIC_URL,
      logger,
    );
  }

  get port() {
    return this.service;
  }
}
