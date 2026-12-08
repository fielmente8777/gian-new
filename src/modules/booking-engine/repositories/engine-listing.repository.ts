import mongoose from "mongoose";

import type { ListingChoice, ListingMode } from "../types/engine-listing.types.js";

export const ENGINE_LISTING_COLLECTION = "booking_engine_listing";

/** Staff choices for the Eazotel-wide hotel search. Tests use a memory copy. */
export interface ListingStore {
  all(): Promise<ListingChoice[]>;
  /** "auto" removes the choice: the property follows the default rule again */
  set(ndid: string, hid: string, mode: ListingMode, by: string, at: Date): Promise<void>;
}

/**
 * `booking_engine_listing` ({ ndid, hid, mode: "show" | "hide", updatedAt, updatedBy }), owned by
 * gian-new. Only properties staff have decided about have a row; the rest follow the default
 * (Eazotel's own test accounts hidden, everyone else shown).
 */
export class EngineListingRepository implements ListingStore {
  private get col() {
    return mongoose.connection.collection(ENGINE_LISTING_COLLECTION);
  }

  async ensureIndexes(): Promise<void> {
    await this.col.createIndex({ ndid: 1, hid: 1 }, { unique: true });
  }

  async all(): Promise<ListingChoice[]> {
    const docs = await this.col.find({}, { projection: { _id: 0 } }).limit(5000).toArray();
    return docs
      .filter((d) => d.mode === "show" || d.mode === "hide")
      .map((d) => ({
        ndid: String(d.ndid),
        hid: String(d.hid),
        mode: d.mode as "show" | "hide",
        updatedAt: (d.updatedAt as Date | undefined) ?? null,
        updatedBy: typeof d.updatedBy === "string" ? d.updatedBy : null,
      }));
  }

  async set(ndid: string, hid: string, mode: ListingMode, by: string, at: Date): Promise<void> {
    if (mode === "auto") {
      await this.col.deleteOne({ ndid, hid });
      return;
    }
    await this.col.updateOne({ ndid, hid }, { $set: { mode, updatedAt: at, updatedBy: by } }, { upsert: true });
  }
}
