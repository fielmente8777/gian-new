import mongoose from "mongoose";

import type { HotelLogosPort } from "../types/profiles.types.js";

interface LogoRow {
  hid?: unknown;
  logo?: unknown;
}

/**
 * The logo of each property, as the hotel's website shows it (the CMS footer logo).
 * Read-only, from nexon's collections, newest copy first, the same order the booking engine
 * uses (booking-engine/repositories/hotel.repository.ts):
 *   1. WebsiteData.hotels.<hid>.Footer.Logo        (the CMS saves here)
 *   2. BookingEngineData.hotels.<hid>.Footer.Logo  (its mirror)
 *   3. BookingEngineData.Details.Footer.Logo of the property's own document (hId)
 * Only the logo strings leave the database (an aggregation), not the website documents.
 */
export class HotelLogosRepository implements HotelLogosPort {
  private get db() {
    return mongoose.connection;
  }

  async findByNdid(ndid: string): Promise<Record<string, string>> {
    const perProperty = (collection: string) =>
      this.db
        .collection(collection)
        .aggregate<LogoRow>([
          { $match: { ndid } },
          { $project: { rows: { $objectToArray: { $ifNull: ["$hotels", {}] } } } },
          { $unwind: "$rows" },
          { $project: { _id: 0, hid: "$rows.k", logo: "$rows.v.Footer.Logo" } },
          { $limit: 200 },
        ])
        .toArray();
    const own = this.db
      .collection("BookingEngineData")
      .find({ ndid, hId: { $exists: true } }, { projection: { _id: 0, hid: "$hId", logo: "$Details.Footer.Logo" } })
      .limit(200)
      .toArray() as Promise<LogoRow[]>;

    const [site, engine, details] = await Promise.all([perProperty("WebsiteData"), perProperty("BookingEngineData"), own]);
    const logos: Record<string, string> = {};
    // lowest priority first, so the newer copies overwrite
    for (const row of [...details, ...engine, ...site]) {
      const logo = HotelLogosRepository.url(row.logo);
      if (row.hid != null && logo) logos[String(row.hid)] = logo;
    }
    return logos;
  }

  /** an http(s) image link, or null ("None", blanks, the stock placeholders and other junk are not logos) */
  static url(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const text = value.trim();
    // the stock logo new websites start with is not the hotel's: show its initial instead
    if (/pngtree|nicepng/i.test(text)) return null;
    return /^https?:\/\/\S+$/i.test(text) ? text : null;
  }
}
