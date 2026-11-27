import mongoose from "mongoose";

import { BUILT_IN_CATEGORIES, type CategoryDef } from "../types/trade-directory.types.js";

interface CategoryDoc extends CategoryDef {
  /** who added it: "system" for the built-ins, a staff email, or "ai:<staff email>" */
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

/** `trade_categories`: one row per category, key unique. */
export class CategoryRepository {
  private get collection() {
    return mongoose.connection.collection<CategoryDoc>("trade_categories");
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ key: 1 }, { unique: true });
  }

  /** Adds the built-in categories that are missing; never changes one staff have edited. */
  async seed(now: Date): Promise<void> {
    await this.collection.bulkWrite(
      BUILT_IN_CATEGORIES.map((c) => ({
        updateOne: {
          filter: { key: c.key },
          update: { $setOnInsert: { ...c, createdBy: "system", createdAt: now, updatedAt: now } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  async list(): Promise<CategoryDef[]> {
    const docs = await this.collection.find({}, { projection: { _id: 0, createdAt: 0, updatedAt: 0, createdBy: 0 } }).sort({ sortOrder: 1, label: 1 }).limit(200).toArray();
    return docs.map((d) => ({
      key: d.key,
      label: d.label,
      keywords: d.keywords ?? [],
      nameKeywords: d.nameKeywords ?? [],
      color: d.color ?? "#64748b",
      icon: d.icon ?? "tag",
      sortOrder: d.sortOrder ?? 85,
      builtIn: Boolean(d.builtIn),
    }));
  }

  /** false when the key is taken */
  async create(category: CategoryDef, by: string, now: Date): Promise<boolean> {
    try {
      await this.collection.insertOne({ ...category, createdBy: by, createdAt: now, updatedAt: now });
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return false;
      throw err;
    }
  }

  async update(key: string, change: Partial<Omit<CategoryDef, "key" | "builtIn">>, now: Date): Promise<boolean> {
    const res = await this.collection.updateOne({ key }, { $set: { ...change, updatedAt: now } });
    return res.matchedCount === 1;
  }
}
