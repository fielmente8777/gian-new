import mongoose from "mongoose";

import { LogoPlaceholder } from "../services/logo-placeholder.js";
import type { HotelLogoStore, LogoWriteResult } from "../types/hotel-logo.types.js";

/**
 * A property's logo in nexon's collections, the same three copies HotelLogosRepository
 * (profiles) reads, so the dashboard, the website and the booking engine all show it:
 *   1. WebsiteData.hotels.<hid>.Footer.Logo        (the CMS saves here)
 *   2. BookingEngineData.hotels.<hid>.Footer.Logo  (its mirror)
 *   3. BookingEngineData.Details.Footer.Logo of the property's own document (hId)
 * Every write only replaces a stock placeholder or an empty value: the condition is part of the
 * update itself, so a logo the hotel chose is never overwritten, even if it was saved a moment ago.
 */
export class HotelLogoRepository implements HotelLogoStore {
  private get db() {
    return mongoose.connection;
  }

  /** the website's logo of the property (copy 1), undefined when the property has no website entry */
  async current(ndid: string, hid: string): Promise<string | null | undefined> {
    const path = `hotels.${HotelLogoRepository.key(hid)}`;
    const doc = await this.db.collection("WebsiteData").findOne({ ndid, [path]: { $exists: true } }, { projection: { _id: 0, [`${path}.Footer.Logo`]: 1 } });
    if (!doc) return undefined;
    const logo = (doc.hotels as Record<string, { Footer?: { Logo?: unknown } }> | undefined)?.[hid]?.Footer?.Logo;
    return typeof logo === "string" ? logo : null;
  }

  async replacePlaceholder(ndid: string, hid: string, url: string): Promise<LogoWriteResult> {
    const key = HotelLogoRepository.key(hid);
    const field = `hotels.${key}.Footer.Logo`;
    const replaceable = (path: string) => ({
      $or: [{ [path]: { $exists: false } }, { [path]: { $in: LogoPlaceholder.REPLACEABLE } }, { [path]: { $regex: /pngtree|nicepng/i } }],
    });
    const perProperty = { ndid, [`hotels.${key}`]: { $type: "object" }, ...replaceable(field) };
    const [website, engine, details] = await Promise.all([
      this.db.collection("WebsiteData").updateOne(perProperty, { $set: { [field]: url } }),
      this.db.collection("BookingEngineData").updateOne(perProperty, { $set: { [field]: url } }),
      this.db.collection("BookingEngineData").updateOne(
        { ndid, hId: { $in: [hid, Number(hid)] }, ...replaceable("Details.Footer.Logo") },
        { $set: { "Details.Footer.Logo": url } },
      ),
    ]);
    return { website: website.modifiedCount, engine: engine.modifiedCount + details.modifiedCount };
  }

  /** a property id as a field name: digits and simple letters only, so it can't reach other fields */
  private static key(hid: string): string {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(hid)) throw new Error(`not a property id: ${hid}`);
    return hid;
  }
}
