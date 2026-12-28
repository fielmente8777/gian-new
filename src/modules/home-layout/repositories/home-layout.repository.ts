import mongoose from "mongoose";

import type { HomeLayoutRecord, HomeLayoutStore } from "../types/home-layout.types.js";

/** home_layouts: gian-new's own collection, one row per property. */
export class HomeLayoutRepository implements HomeLayoutStore {
  private get collection() {
    return mongoose.connection.collection<HomeLayoutRecord>("home_layouts");
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ ndid: 1, hid: 1 }, { unique: true });
  }

  async find(ndid: string, hid: string): Promise<HomeLayoutRecord | null> {
    const doc = await this.collection.findOne({ ndid, hid }, { projection: { _id: 0 } });
    return doc ? HomeLayoutRepository.toRecord(doc) : null;
  }

  async save(record: HomeLayoutRecord): Promise<HomeLayoutRecord> {
    const { ndid, hid, ...rest } = record;
    await this.collection.updateOne({ ndid, hid }, { $set: rest, $setOnInsert: { ndid, hid } }, { upsert: true });
    return record;
  }

  async remove(ndid: string, hid: string): Promise<void> {
    await this.collection.deleteOne({ ndid, hid });
  }

  private static toRecord(doc: HomeLayoutRecord): HomeLayoutRecord {
    return {
      ndid: doc.ndid,
      hid: doc.hid,
      headline: doc.headline ?? null,
      sections: Array.isArray(doc.sections) ? doc.sections : [],
      updatedAt: doc.updatedAt,
      updatedBy: doc.updatedBy ?? { email: "", staffEmail: null },
    };
  }
}
