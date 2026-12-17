import mongoose from "mongoose";

import type { PropertyKey, SiteRef, WebsiteStore } from "../types/website.types.js";

/**
 * nexon's WebsiteData (read by the live hotel websites through /cms/get/website/<domain>) and
 * BookingEngineData (read by engine.eazotel.com). Read and written in nexon's own shapes:
 * WebsiteData.hotels.<hid>.Gallery = [{ Category, Images: [link], Required }].
 *
 * Some accounts have two WebsiteData records; nexon and the sites always use the first one found
 * by the domain, so this does too, and then writes to that record only (by its _id).
 */
export class WebsiteRepository implements WebsiteStore {
  private get sites() {
    return mongoose.connection.collection("WebsiteData");
  }

  async site({ ndid, hid }: PropertyKey, domain: string | null): Promise<SiteRef | null> {
    const projection = { [`hotels.${hid}`]: 1 };
    const doc = (domain ? await this.sites.findOne({ Domain: domain }, { projection }) : null) ?? (await this.sites.findOne({ ndid }, { projection }));
    if (!doc) return null;
    const hotel = (doc.hotels as Record<string, unknown> | undefined)?.[hid];
    return { id: doc._id, hotel: hotel && typeof hotel === "object" ? (hotel as Record<string, unknown>) : null };
  }

  async addImages(site: SiteRef, hid: string, category: string, images: string[], exists: boolean): Promise<boolean> {
    const gallery = `hotels.${hid}.Gallery`;
    const result = exists
      ? await this.sites.updateOne({ _id: site.id, [`${gallery}.Category`]: category } as never, { $push: { [`${gallery}.$.Images`]: { $each: images } } } as never)
      : await this.sites.updateOne({ _id: site.id } as never, { $push: { [gallery]: { Category: category, Images: images, Required: false } } } as never);
    return result.matchedCount === 1;
  }

  async removeImage(site: SiteRef, hid: string, category: string, image: string): Promise<boolean> {
    const gallery = `hotels.${hid}.Gallery`;
    const result = await this.sites.updateOne({ _id: site.id, [`${gallery}.Category`]: category } as never, { $pull: { [`${gallery}.$.Images`]: image } } as never);
    return result.modifiedCount === 1;
  }

  async setImages(site: SiteRef, hid: string, category: string, images: string[]): Promise<boolean> {
    const gallery = `hotels.${hid}.Gallery`;
    const result = await this.sites.updateOne({ _id: site.id, [`${gallery}.Category`]: category } as never, { $set: { [`${gallery}.$.Images`]: images } } as never);
    return result.matchedCount === 1;
  }

  async engineBanner({ ndid, hid }: PropertyKey): Promise<string | null> {
    const doc = await mongoose.connection.collection("BookingEngineData").findOne({ ndid, hId: hid }, { projection: { "Details.BgImage": 1 } });
    const image = doc?.Details?.BgImage;
    return typeof image === "string" && image.trim() ? image : null;
  }

  async setEngineBanner({ ndid, hid }: PropertyKey, image: string): Promise<boolean> {
    const result = await mongoose.connection.collection("BookingEngineData").updateOne({ ndid, hId: hid }, { $set: { "Details.BgImage": image } });
    return result.matchedCount === 1;
  }

  async replaceList(site: SiteRef, hid: string, stored: string, current: unknown[] | null, next: unknown[]): Promise<boolean> {
    const path = `hotels.${hid}.${stored}`;
    // the whole list in one write, guarded by its old value: no lost edits, no half-done deletes
    const result = await this.sites.updateOne({ _id: site.id, [path]: current ?? null } as never, { $set: { [path]: next } } as never);
    return result.matchedCount === 1;
  }

  async setFields(site: SiteRef, hid: string, fields: Record<string, unknown>): Promise<boolean> {
    const set = Object.fromEntries(Object.entries(fields).map(([k, v]) => [`hotels.${hid}.${k}`, v]));
    const result = await this.sites.updateOne({ _id: site.id } as never, { $set: set } as never);
    return result.matchedCount === 1;
  }

  async mirrorToEngine(ndid: string, hid: string, fields: Record<string, unknown>): Promise<void> {
    const set = Object.fromEntries(Object.entries(fields).map(([k, v]) => [`hotels.${hid}.${k}`, v]));
    await mongoose.connection.collection("BookingEngineData").updateMany({ ndid }, { $set: set });
  }
}
