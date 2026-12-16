import mongoose from "mongoose";

import type { AppAsset, AppAssetChanges, AppAssetFile, AppAssetStore, NewAppAsset } from "../types/app-assets.types.js";

const DUPLICATE_KEY = 11000;

/** app_assets: gian-new's own collection, one row per asset. */
export class AppAssetsRepository implements AppAssetStore {
  private get collection() {
    return mongoose.connection.collection<AppAsset>("app_assets");
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ key: 1 }, { unique: true });
  }

  all(limit: number): Promise<AppAsset[]> {
    return this.collection
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
  }

  count(): Promise<number> {
    return this.collection.countDocuments();
  }

  findByKey(key: string): Promise<AppAsset | null> {
    return this.collection.findOne({ key }, { projection: { _id: 0 } });
  }

  async insert(asset: NewAppAsset): Promise<AppAsset | null> {
    const now = new Date();
    const row: AppAsset = { ...asset, createdAt: now, updatedAt: now };
    try {
      // a copy: insertOne adds _id to the object it is given
      await this.collection.insertOne({ ...row });
      return row;
    } catch (err) {
      if ((err as { code?: number }).code === DUPLICATE_KEY) return null;
      throw err;
    }
  }

  update(key: string, changes: AppAssetChanges | AppAssetFile): Promise<AppAsset | null> {
    return this.collection.findOneAndUpdate(
      { key },
      { $set: { ...changes, updatedAt: new Date() } },
      { returnDocument: "after", projection: { _id: 0 } },
    );
  }

  remove(key: string): Promise<AppAsset | null> {
    return this.collection.findOneAndDelete({ key }, { projection: { _id: 0 } });
  }
}
