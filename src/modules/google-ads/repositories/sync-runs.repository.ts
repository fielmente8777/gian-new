import mongoose, { Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import type { NewSyncRun, SyncCounts, SyncRun, SyncRunStore } from "../types/google-ads.types.js";

interface SyncRunDocument extends Omit<SyncRun, "id"> {
  _id: Types.ObjectId;
  /** true while queued or running: the partial unique index allows one such run per account */
  active?: true;
  claimedBy?: string | null;
  dailyKey?: string;
}

/** a run taken this many times without finishing (the server died each time) is given up */
const MAX_ATTEMPTS = 3;
/** finished runs are kept 30 days for the history list */
const KEEP_SECONDS = 30 * 24 * 3600;

/**
 * google_ads_sync_runs (owned by gian-new): the sync queue and its history.
 *
 * Rules held by the database itself, so two clicks, two servers or a restart can't break them:
 *  - one queued-or-running run per account (partial unique index on `active`);
 *  - one daily run per account per day (unique `dailyKey`);
 *  - a run is taken by one worker only (findOneAndUpdate), and a run whose worker stopped sending
 *    heartbeats is taken again, at most 3 times.
 */
export class SyncRunsRepository implements SyncRunStore {
  private get collection() {
    return mongoose.connection.collection<SyncRunDocument>("google_ads_sync_runs");
  }

  async enqueue(run: NewSyncRun): Promise<{ run: SyncRun; created: boolean }> {
    const now = new Date();
    const doc: Omit<SyncRunDocument, "_id"> & { _id: Types.ObjectId } = {
      _id: new Types.ObjectId(),
      customerId: run.customerId,
      ndid: run.ndid,
      trigger: run.trigger,
      requestedBy: run.requestedBy,
      start: run.start,
      end: run.end,
      campaignId: run.campaignId,
      status: "queued",
      attempts: 0,
      counts: null,
      error: null,
      errorCode: null,
      createdAt: now,
      startedAt: null,
      heartbeatAt: null,
      finishedAt: null,
      active: true,
      claimedBy: null,
      ...(run.dailyKey ? { dailyKey: run.dailyKey } : {}),
    };
    try {
      await this.collection.insertOne(doc);
      return { run: SyncRunsRepository.view(doc), created: true };
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      const existing =
        (await this.collection.findOne({ customerId: run.customerId, active: true })) ??
        (run.dailyKey ? await this.collection.findOne({ customerId: run.customerId, dailyKey: run.dailyKey }) : null);
      if (!existing) throw err;
      return { run: SyncRunsRepository.view(existing), created: false };
    }
  }

  async claim(workerId: string, staleBefore: Date): Promise<SyncRun | null> {
    const now = new Date();
    // runs whose worker died too often are given up, so the queue never sticks on them
    await this.collection.updateMany(
      { status: "running", heartbeatAt: { $lt: staleBefore }, attempts: { $gte: MAX_ATTEMPTS } },
      {
        $set: {
          status: "failed",
          error: "The sync stopped several times without finishing.",
          errorCode: "STALLED",
          finishedAt: now,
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
      { $set: { status: "running", claimedBy: workerId, startedAt: now, heartbeatAt: now }, $inc: { attempts: 1 } },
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
  ): Promise<SyncRun | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const doc = await this.collection.findOneAndUpdate(
      { _id },
      {
        $set: { ...outcome, finishedAt: new Date(), expiresAt: new Date(Date.now() + KEEP_SECONDS * 1000) },
        $unset: { active: "" },
      },
      { returnDocument: "after" },
    );
    return doc ? SyncRunsRepository.view(doc) : null;
  }

  async findById(id: string): Promise<SyncRun | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const doc = await this.collection.findOne({ _id });
    return doc ? SyncRunsRepository.view(doc) : null;
  }

  async recent(customerId: string, limit: number): Promise<SyncRun[]> {
    const docs = await this.collection.find({ customerId }).sort({ createdAt: -1 }).limit(limit).toArray();
    return docs.map(SyncRunsRepository.view);
  }

  async countManualSince(customerId: string, since: Date): Promise<number> {
    return this.collection.countDocuments({ customerId, trigger: "manual", createdAt: { $gte: since } });
  }

  async cancelQueued(customerId: string): Promise<void> {
    await this.collection.updateMany(
      { customerId, status: "queued" },
      {
        $set: { status: "failed", error: "The account was unlinked.", errorCode: "UNLINKED", finishedAt: new Date() },
        $unset: { active: "" },
      },
    );
  }

  async ensureIndexes(): Promise<void> {
    await this.collection.createIndex(
      { customerId: 1 },
      { unique: true, partialFilterExpression: { active: true }, name: "one_active_run_per_account" },
    );
    await this.collection.createIndex(
      { customerId: 1, dailyKey: 1 },
      { unique: true, partialFilterExpression: { dailyKey: { $exists: true } }, name: "one_daily_run_per_account" },
    );
    await this.collection.createIndex({ status: 1, createdAt: 1 });
    await this.collection.createIndex({ customerId: 1, createdAt: -1 });
    await this.collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
  }

  private static view(doc: SyncRunDocument): SyncRun {
    return {
      id: doc._id.toHexString(),
      customerId: doc.customerId,
      ndid: doc.ndid,
      trigger: doc.trigger,
      requestedBy: doc.requestedBy,
      start: doc.start,
      end: doc.end,
      campaignId: doc.campaignId ?? null,
      status: doc.status,
      attempts: doc.attempts ?? 0,
      counts: doc.counts ?? null,
      error: doc.error ?? null,
      errorCode: doc.errorCode ?? null,
      createdAt: doc.createdAt,
      startedAt: doc.startedAt ?? null,
      heartbeatAt: doc.heartbeatAt ?? null,
      finishedAt: doc.finishedAt ?? null,
    };
  }
}
