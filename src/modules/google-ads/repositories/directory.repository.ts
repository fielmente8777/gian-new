import mongoose from "mongoose";

type AnyBulkWriteOperation<T extends mongoose.mongo.Document> = mongoose.mongo.AnyBulkWriteOperation<T>;

import type { DirectoryEntry, DirectoryQuery, DirectoryStore } from "../types/google-ads.types.js";

type DirectoryDocument = DirectoryEntry;

/** The most accounts one query returns; an agency manager account holds a few dozen. */
const MAX_ROWS = 5_000;

/**
 * google_ads_directory (owned by gian-new): every Google Ads account each sign-in can reach, as
 * Google last listed it. One row per (sign-in, account). "Check accounts" refreshes a sign-in's
 * rows; accounts Google no longer lists are kept and marked `missing`, never deleted silently.
 */
export class DirectoryRepository implements DirectoryStore {
  private get collection() {
    return mongoose.connection.collection<DirectoryDocument>("google_ads_directory");
  }

  async replaceForConnection(
    connectionId: string,
    entries: Omit<DirectoryEntry, "connectionId" | "missing" | "seenAt">[],
  ): Promise<{ added: number; missing: number }> {
    const now = new Date();
    const ops: AnyBulkWriteOperation<DirectoryDocument>[] = entries.map((e) => ({
      updateOne: {
        filter: { connectionId, customerId: e.customerId },
        update: { $set: { ...e, connectionId, missing: false, seenAt: now } },
        upsert: true,
      },
    }));
    let added = 0;
    if (ops.length) {
      const res = await this.collection.bulkWrite(ops, { ordered: false });
      added = res.upsertedCount;
    }
    const gone = await this.collection.updateMany(
      { connectionId, customerId: { $nin: entries.map((e) => e.customerId) }, missing: { $ne: true } },
      { $set: { missing: true } },
    );
    return { added, missing: gone.modifiedCount };
  }

  async find(query: DirectoryQuery): Promise<DirectoryEntry[]> {
    const filter: Record<string, unknown> = {};
    if (query.connectionIds) filter.connectionId = { $in: query.connectionIds };
    if (query.customerIds) filter.customerId = { $in: query.customerIds };
    if (!query.includeManagers) filter.manager = { $ne: true };
    if (!query.includeMissing) filter.missing = { $ne: true };
    const search = query.search?.trim();
    if (search) {
      const digits = search.replace(/[-\s]/g, "");
      const words = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      filter.$or = [{ name: words }, ...(/^\d+$/.test(digits) ? [{ customerId: { $regex: `^${digits}` } }] : [])];
    }
    const docs = await this.collection
      .find(filter, { projection: { _id: 0 } })
      .sort({ name: 1 })
      .limit(MAX_ROWS)
      .toArray();
    return docs.map(DirectoryRepository.view);
  }

  async routesTo(customerId: string): Promise<DirectoryEntry[]> {
    const docs = await this.collection
      .find({ customerId }, { projection: { _id: 0 } })
      .sort({ connectionKind: 1, missing: 1, seenAt: -1 })
      .limit(50)
      .toArray();
    return docs.map(DirectoryRepository.view);
  }

  async removeConnection(connectionId: string): Promise<void> {
    await this.collection.deleteMany({ connectionId });
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex(
      { connectionId: 1, customerId: 1 },
      { unique: true, name: "connection_customer_unique" },
    );
    await this.collection.createIndex({ customerId: 1 });
    await this.collection.createIndex({ name: 1 });
  }

  private static view(doc: DirectoryDocument): DirectoryEntry {
    return {
      connectionId: doc.connectionId,
      connectionKind: doc.connectionKind ?? "hotel",
      customerId: doc.customerId,
      name: doc.name ?? null,
      currency: doc.currency ?? null,
      timeZone: doc.timeZone ?? null,
      manager: Boolean(doc.manager),
      testAccount: Boolean(doc.testAccount),
      status: doc.status ?? null,
      loginCustomerId: doc.loginCustomerId ?? doc.customerId,
      managerPath: doc.managerPath ?? [],
      missing: Boolean(doc.missing),
      seenAt: doc.seenAt,
    };
  }
}
