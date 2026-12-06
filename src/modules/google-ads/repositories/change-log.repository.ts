import mongoose from "mongoose";

import type { ChangeEntry, ChangeLog } from "../types/google-ads.types.js";

type ChangeDocument = ChangeEntry & { at: Date };

/**
 * google_ads_changes: every change made to Google Ads from our screens, ok or refused, with who
 * made it. Shared with gian (its googleAdsManager writes the same shape), so the hotel's
 * "Changes" card shows both.
 */
export class ChangeLogRepository implements ChangeLog {
  private get collection() {
    return mongoose.connection.collection<ChangeDocument>("google_ads_changes");
  }

  async add(entry: ChangeEntry): Promise<void> {
    // the log must never break the change itself
    await this.collection.insertOne({ ...entry, at: new Date() }).catch(() => undefined);
  }

  async countSince(accountId: string, since: Date): Promise<number> {
    return this.collection.countDocuments({ accountId, at: { $gte: since } }, { maxTimeMS: 3_000 });
  }

  async recent(filter: { ndid?: string; accountId?: string }, limit: number): Promise<(ChangeEntry & { at: Date })[]> {
    return this.collection
      .find(
        { ...(filter.ndid ? { ndid: filter.ndid } : {}), ...(filter.accountId ? { accountId: filter.accountId } : {}) },
        { projection: { _id: 0 }, maxTimeMS: 3_000 },
      )
      .sort({ at: -1 })
      .limit(Math.min(Math.max(limit, 1), 100))
      .toArray();
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex({ ndid: 1, accountId: 1, at: -1 });
    await this.collection.createIndex({ accountId: 1, at: -1 });
  }
}
