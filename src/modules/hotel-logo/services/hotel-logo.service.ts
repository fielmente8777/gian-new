import { randomUUID } from "node:crypto";

import type { Logger } from "../../../shared/logger/logger.js";
import type { ImageUploader } from "../../media/services/image-upload.service.js";
import type { HotelLogoPort, HotelLogoStore, LogoFillResult } from "../types/hotel-logo.types.js";
import { LogoPlaceholder } from "./logo-placeholder.js";
import { PngLightness } from "./png-lightness.js";
import type { WebsiteLogoFinder } from "./website-logo-finder.js";

/**
 * Gives a property the logo of its own website when it still shows a stock placeholder.
 * The picture is copied to the media bucket (media.eazotel.com) so it keeps working if the
 * hotel's site changes; without the MEDIA_* settings the hotel's own picture address is saved.
 *
 * Server safety: at most MAX_RUNNING look-ups at once in this process (more are skipped, the
 * hotel can upload a logo by hand), each download has a time and size limit (WebsiteLogoFinder),
 * and the background run catches everything.
 */
export class HotelLogoService implements HotelLogoPort {
  static readonly MAX_RUNNING = 2;
  private running = 0;

  constructor(
    private readonly finder: Pick<WebsiteLogoFinder, "find">,
    private readonly store: HotelLogoStore,
    private readonly uploader: ImageUploader | null,
    private readonly publicUrl: string | null,
    private readonly logger: Logger,
  ) {}

  /** the property's website logo now; undefined: no website entry */
  currentLogo(ndid: string, hid: string): Promise<string | null | undefined> {
    return this.store.current(ndid, hid);
  }

  async fillFromWebsite(ndid: string, hid: string, website: string, { dryRun = false } = {}): Promise<LogoFillResult> {
    const current = await this.store.current(ndid, hid);
    if (current === undefined) return { outcome: "no_property" };
    if (!LogoPlaceholder.is(current)) return { outcome: "has_logo", ...(current ? { url: current } : {}) };
    if (this.running >= HotelLogoService.MAX_RUNNING) return { outcome: "busy" };

    this.running++;
    try {
      const logo = await this.finder.find(website);
      if (!logo) return { outcome: "not_found" };
      const found = { sourceUrl: logo.sourceUrl, width: logo.width, height: logo.height };
      if (dryRun) return { outcome: "found", url: logo.sourceUrl, ...found };

      let url = logo.sourceUrl;
      if (this.uploader) {
        // a white logo for dark sites is named so: the dashboard shows it on a dark tile
        const name = logo.ext === "png" && PngLightness.isLightOnClear(logo.body) ? "logo-on-dark" : "logo";
        const key = `website/${ndid}/${hid}/${name}-${randomUUID()}.${logo.ext}`;
        await this.uploader.putObject(key, logo.body, logo.type);
        url = this.publicUrl ? `${this.publicUrl.replace(/\/+$/, "")}/${key}` : this.uploader.objectUrl(key);
      }
      const written = await this.store.replacePlaceholder(ndid, hid, url);
      // the hotel saved its own logo while this ran: theirs stays
      if (written.website + written.engine === 0) return { outcome: "has_logo" };
      this.logger.info({ ndid, hid, source: logo.sourceUrl, url, written }, "hotel logo taken from its website");
      return { outcome: "saved", url, ...found };
    } finally {
      this.running--;
    }
  }

  fillInBackground(ndid: string, hid: string, website: string): void {
    void this.fillFromWebsite(ndid, hid, website)
      .then((result) => {
        if (result.outcome !== "saved") this.logger.info({ ndid, hid, website, outcome: result.outcome }, "no logo taken from the website");
      })
      .catch((error: unknown) => this.logger.warn({ err: error, ndid, hid, website }, "looking for the hotel's logo failed"));
  }
}
