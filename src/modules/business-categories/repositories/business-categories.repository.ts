import mongoose from "mongoose";

import type {
  BusinessCategory,
  BusinessCategoryStore,
  NewBusinessCategory,
} from "../types/business-categories.types.js";

interface CategoryDoc {
  code: string;
  name: string;
  /** lower-case, single spaces: the name's unique key */
  nameKey: string;
  isActive: boolean;
  sortOrder: number;
  addedBy: BusinessCategory["addedBy"];
  createdAt: Date;
  updatedAt: Date;
}

/** business_categories: gian-new's own collection. */
export class BusinessCategoriesRepository implements BusinessCategoryStore {
  private get collection() {
    return mongoose.connection.collection<CategoryDoc>("business_categories");
  }

  static nameKey(name: string): string {
    return name.trim().replace(/\s+/g, " ").toLowerCase();
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ code: 1 }, { unique: true });
    await this.collection.createIndex({ nameKey: 1 }, { unique: true });
  }

  async all(): Promise<BusinessCategory[]> {
    const docs = await this.collection.find({}).sort({ sortOrder: 1, nameKey: 1 }).toArray();
    return docs.map(BusinessCategoriesRepository.toRecord);
  }

  async findByCode(code: string): Promise<BusinessCategory | null> {
    const doc = await this.collection.findOne({ code });
    return doc ? BusinessCategoriesRepository.toRecord(doc) : null;
  }

  async findByName(name: string): Promise<BusinessCategory | null> {
    const doc = await this.collection.findOne({ nameKey: BusinessCategoriesRepository.nameKey(name) });
    return doc ? BusinessCategoriesRepository.toRecord(doc) : null;
  }

  async insert(category: NewBusinessCategory): Promise<BusinessCategory> {
    const now = new Date();
    const doc = await this.collection.findOneAndUpdate(
      { code: category.code },
      {
        $setOnInsert: {
          ...category,
          name: category.name.trim().replace(/\s+/g, " "),
          nameKey: BusinessCategoriesRepository.nameKey(category.name),
          isActive: true,
          createdAt: now,
          updatedAt: now,
        },
      },
      { upsert: true, returnDocument: "after" },
    );
    return BusinessCategoriesRepository.toRecord(doc!);
  }

  async update(
    code: string,
    changes: Partial<Pick<BusinessCategory, "name" | "isActive" | "sortOrder">>,
  ): Promise<BusinessCategory | null> {
    const set: Partial<CategoryDoc> = { updatedAt: new Date() };
    if (changes.name !== undefined) {
      set.name = changes.name.trim().replace(/\s+/g, " ");
      set.nameKey = BusinessCategoriesRepository.nameKey(changes.name);
    }
    if (changes.isActive !== undefined) set.isActive = changes.isActive;
    if (changes.sortOrder !== undefined) set.sortOrder = changes.sortOrder;
    const doc = await this.collection.findOneAndUpdate({ code }, { $set: set }, { returnDocument: "after" });
    return doc ? BusinessCategoriesRepository.toRecord(doc) : null;
  }

  async seed(defaults: NewBusinessCategory[]): Promise<void> {
    if (!defaults.length) return;
    const now = new Date();
    await this.collection.bulkWrite(
      defaults.map((d) => ({
        updateOne: {
          filter: { code: d.code },
          update: {
            $setOnInsert: {
              ...d,
              nameKey: BusinessCategoriesRepository.nameKey(d.name),
              isActive: true,
              createdAt: now,
              updatedAt: now,
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  private static toRecord(doc: CategoryDoc): BusinessCategory {
    return {
      code: doc.code,
      name: doc.name,
      isActive: doc.isActive !== false,
      sortOrder: typeof doc.sortOrder === "number" ? doc.sortOrder : 1000,
      addedBy: doc.addedBy ?? { kind: "seed", email: null, ndid: null },
      createdAt: doc.createdAt instanceof Date ? doc.createdAt : null,
    };
  }
}
