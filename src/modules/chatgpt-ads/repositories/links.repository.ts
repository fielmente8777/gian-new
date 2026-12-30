import mongoose from "mongoose";

import type { AccountLink, LinkStore, NewLink, SyncState } from "../types/chatgpt-ads.types.js";

/**
 * chatgpt_ads_links (owned by gian-new): the ad account of a property and its sealed key. The
 * unique index on accountId is the rule "one ad account, one property": nothing can put the same
 * account in two hotels' dashboards.
 */
export class LinksRepository implements LinkStore {
  private get collection() {
    return mongoose.connection.collection<AccountLink>("chatgpt_ads_links");
  }

  async find(accountId: string): Promise<AccountLink | null> {
    return this.collection.findOne({ accountId }, { projection: { _id: 0 } });
  }

  async forProperties(ndid: string, hids: string[]): Promise<AccountLink[]> {
    return this.collection
      .find({ ndid, hid: { $in: hids } }, { projection: { _id: 0 } })
      .sort({ name: 1, accountId: 1 })
      .limit(200)
      .toArray();
  }

  async save({ connectionId, ...link }: NewLink): Promise<AccountLink | null> {
    try {
      return await this.collection.findOneAndUpdate(
        // someone else's account doesn't match, so the upsert hits the unique index instead
        { accountId: link.accountId, ndid: link.ndid, hid: link.hid },
        {
          $set: { ...link, status: "active", problem: null },
          $setOnInsert: { connectionId, lastSync: null, lastSyncedAt: null },
        },
        { upsert: true, returnDocument: "after", projection: { _id: 0 } },
      );
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return null;
      throw err;
    }
  }

  async setInfo(accountId: string, info: Pick<AccountLink, "name" | "currency" | "timezone">): Promise<void> {
    await this.collection.updateOne({ accountId }, { $set: info });
  }

  async setSync(accountId: string, connectionId: string, state: SyncState, succeeded: boolean): Promise<void> {
    await this.collection.updateOne(
      { accountId, connectionId },
      { $set: { lastSync: state, ...(succeeded ? { lastSyncedAt: state.at } : {}) } },
    );
  }

  async setBroken(accountId: string, keySealed: string, problem: string): Promise<void> {
    await this.collection.updateOne({ accountId, keySealed }, { $set: { status: "broken", problem } });
  }

  async remove(accountId: string, ndid: string): Promise<boolean> {
    return (await this.collection.deleteOne({ accountId, ndid })).deletedCount > 0;
  }

  async page(after: string | null, limit: number): Promise<AccountLink[]> {
    return this.collection
      .find({ status: "active", ...(after ? { accountId: { $gt: after } } : {}) }, { projection: { _id: 0 } })
      .sort({ accountId: 1 })
      .limit(limit)
      .toArray();
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ accountId: 1 }, { unique: true });
    await this.collection.createIndex({ ndid: 1, hid: 1 });
  }
}
