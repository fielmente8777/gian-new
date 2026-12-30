import mongoose, { Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import type { NewSyncRun, SyncCounts, SyncRun, SyncRunStore } from "../types/chatgpt-ads.types.js";

interface SyncRunDocument extends Omit<SyncRun, "id"> {
  _id: Types.ObjectId;
  /** true while queued or running: the partial unique index allows one such run per account */
  active?: true;
  onceKey?: string;
  claimedBy?: string | null;
  heartbeatAt?: Date | null;
  expiresAt?: Date;
}

/** a run taken this many times without finishing (the server died each time) is given up */
const MAX_ATTEMPTS = 3;
const KEEP_MS = 30 * 24 * 3_600_000;

/**
 * chatgpt_ads_sync_runs (owned by gian-new): the sync queue and 30 days of history. The same rules
 * as google_ads_sync_runs, held by the database: one queued-or-running run per account, one run per
 * `onceKey` (the day, or the 6-hour block a page was opened in), a run taken by one worker only.
 */
export class SyncRunsRepository implements SyncRunStore {
  private get collection() {
    return mongoose.connection.collection<SyncRunDocument>("chatgpt_ads_sync_runs");
  }

  async enqueue(run: NewSyncRun): Promise<{ run: SyncRun; created: boolean }> {
    const doc: SyncRunDocument = {
      _id: new Types.ObjectId(),
      ...run,
      status: "queued",
      attempts: 0,
      counts: null,
      error: null,
      errorCode: null,
      createdAt: new Date(),
      finishedAt: null,
      active: true,
    };
    if (!run.onceKey) delete doc.onceKey;
    try {
      await this.collection.insertOne(doc);
      return { run: SyncRunsRepository.view(doc), created: true };
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      const existing =
        (await this.collection.findOne({ accountId: run.accountId, active: true })) ??
        (run.onceKey ? await this.collection.findOne({ accountId: run.accountId, onceKey: run.onceKey }) : null);
      if (!existing) throw err;
      return { run: SyncRunsRepository.view(existing), created: false };
    }
  }

  async claim(workerId: string, staleBefore: Date): Promise<SyncRun | null> {
    const now = new Date();
    await this.collection.updateMany(
      { status: "running", heartbeatAt: { $lt: staleBefore }, attempts: { $gte: MAX_ATTEMPTS } },
      {
        $set: {
          status: "failed",
          error: "The sync stopped several times without finishing.",
          errorCode: "STALLED",
          finishedAt: now,
          expiresAt: new Date(now.getTime() + KEEP_MS),
        },
        $unset: { active: "" },
      },
    );
    const doc = await this.collection.findOneAndUpdate(
      {
        $or: [
          { status: "queued" },
          { status: "running", heartbeatAt: { $lt: staleBefore }, attempts: { $lt: MAX_ATTEMPTS } },
        ],
      },
      { $set: { status: "running", claimedBy: workerId, heartbeatAt: now }, $inc: { attempts: 1 } },
      { sort: { createdAt: 1 }, returnDocument: "after" },
    );
    return doc ? SyncRunsRepository.view(doc) : null;
  }

  async heartbeat(id: string): Promise<void> {
    const _id = ObjectIds.parse(id);
    if (_id) await this.collection.updateOne({ _id, status: "running" }, { $set: { heartbeatAt: new Date() } });
  }

  async finish(
    id: string,
    outcome: { status: "done" | "failed"; counts: SyncCounts | null; error: string | null; errorCode: string | null },
  ): Promise<void> {
    const _id = ObjectIds.parse(id);
    if (!_id) return;
    await this.collection.updateOne(
      { _id },
      {
        $set: { ...outcome, finishedAt: new Date(), expiresAt: new Date(Date.now() + KEEP_MS) },
        $unset: { active: "" },
      },
    );
  }

  async countManualSince(accountId: string, since: Date): Promise<number> {
    return this.collection.countDocuments({ accountId, trigger: "manual", createdAt: { $gte: since } });
  }

  async cancelQueued(accountId: string): Promise<void> {
    await this.collection.updateMany(
      { accountId, status: "queued" },
      {
        $set: {
          status: "failed",
          error: "The account was disconnected.",
          errorCode: "DISCONNECTED",
          finishedAt: new Date(),
          expiresAt: new Date(Date.now() + KEEP_MS),
        },
        $unset: { active: "" },
      },
    );
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex(
      { accountId: 1 },
      { unique: true, partialFilterExpression: { active: true }, name: "one_active_run_per_account" },
    );
    await this.collection.createIndex(
      { accountId: 1, onceKey: 1 },
      { unique: true, partialFilterExpression: { onceKey: { $exists: true } }, name: "one_run_per_key" },
    );
    await this.collection.createIndex({ status: 1, createdAt: 1 });
    await this.collection.createIndex({ accountId: 1, createdAt: -1 });
    await this.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }

  private static view(doc: SyncRunDocument): SyncRun {
    return {
      id: doc._id.toHexString(),
      accountId: doc.accountId,
      ndid: doc.ndid,
      connectionId: doc.connectionId,
      trigger: doc.trigger,
      requestedBy: doc.requestedBy,
      days: doc.days,
      status: doc.status,
      attempts: doc.attempts,
      counts: doc.counts,
      error: doc.error,
      errorCode: doc.errorCode,
      createdAt: doc.createdAt,
      finishedAt: doc.finishedAt,
    };
  }
}
