import mongoose, { Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import { ImportBusyError } from "../errors/trade-directory.errors.js";
import type { PoolQuery } from "./partner.repository.js";
import {
  emptyCounts,
  type Creator,
  type ImportCounts,
  type ImportJob,
  type ImportKind,
  type ImportStatus,
  type Pool,
  type Segment,
} from "../types/trade-directory.types.js";

interface ImportDoc {
  _id: Types.ObjectId;
  scope: Pool["scope"];
  ownerNdid: string | null;
  /** "shared" or "private:<ndid>" while running; unique, so one import per list at a time */
  lock?: string;
  kind: ImportKind;
  createdBy: Creator;
  fileName: string | null;
  url: string | null;
  defaultSegment: Segment;
  columns?: string[] | null;
  status: ImportStatus;
  counts: ImportCounts;
  expectedRows: number | null;
  error: string | null;
  startedAt: Date;
  heartbeatAt: Date;
  finishedAt: Date | null;
}

/** An import that has not been touched for this long is treated as dead and its lock freed. */
export const IMPORT_STALE_MS = 10 * 60_000;
/** your own import with no progress for this long is replaced when you start again */
export const OWN_STALE_MS = 60_000;

/** `trade_imports`: one row per file / link import, with its live counts. */
export class ImportJobRepository {
  private get collection() {
    return mongoose.connection.collection<ImportDoc>("trade_imports");
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.collection.createIndex({ lock: 1 }, { unique: true, partialFilterExpression: { lock: { $type: "string" } } }),
      this.collection.createIndex({ scope: 1, ownerNdid: 1, startedAt: -1 }),
    ]);
  }

  static lockOf(pool: Pool): string {
    return pool.scope === "shared" ? "shared" : `private:${pool.ownerNdid}`;
  }

  /** Starts an import; ImportBusyError while another import into the same list is alive. */
  async start(
    input: {
      pool: Pool;
      kind: ImportKind;
      createdBy: Creator;
      fileName: string | null;
      url: string | null;
      expectedRows: number | null;
      defaultSegment: Segment;
      columns?: string[] | null;
    },
    now: Date,
  ): Promise<ImportJob> {
    const lock = ImportJobRepository.lockOf(input.pool);
    // a crashed import (no heartbeat for 10 minutes) gives its lock back
    await this.collection.updateMany(
      { lock, heartbeatAt: { $lt: new Date(now.getTime() - IMPORT_STALE_MS) } },
      { $set: { status: "failed", error: "Stopped: no progress for 10 minutes.", finishedAt: now }, $unset: { lock: "" } },
    );
    // the same person starting again (a Retry / Resume after a lost connection): their own import
    // that has had no progress for a minute is replaced. Someone else's import is never taken over.
    await this.collection.updateMany(
      {
        lock,
        "createdBy.kind": input.createdBy.kind,
        "createdBy.id": input.createdBy.id,
        heartbeatAt: { $lt: new Date(now.getTime() - OWN_STALE_MS) },
      },
      { $set: { status: "failed", error: "Stopped: started again by the same person.", finishedAt: now }, $unset: { lock: "" } },
    );
    const doc: ImportDoc = {
      _id: new Types.ObjectId(),
      scope: input.pool.scope,
      ownerNdid: input.pool.ownerNdid,
      lock,
      kind: input.kind,
      createdBy: input.createdBy,
      fileName: input.fileName,
      url: input.url,
      defaultSegment: input.defaultSegment,
      columns: input.columns ?? null,
      status: "running",
      counts: emptyCounts(),
      expectedRows: input.expectedRows,
      error: null,
      startedAt: now,
      heartbeatAt: now,
      finishedAt: null,
    };
    try {
      await this.collection.insertOne(doc);
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw new ImportBusyError();
      throw err;
    }
    return ImportJobRepository.job(doc);
  }

  async get(id: string): Promise<ImportJob | null> {
    const _id = ObjectIds.parse(id);
    const doc = _id ? await this.collection.findOne({ _id }) : null;
    return doc ? ImportJobRepository.job(doc) : null;
  }

  async list(pool: Omit<PoolQuery, "includeHidden">, limit: number): Promise<ImportJob[]> {
    const q: mongoose.mongo.Filter<ImportDoc> = {};
    if (pool.scope !== "any") q.scope = pool.scope;
    if (pool.ownerNdid !== undefined) q.ownerNdid = pool.ownerNdid;
    const docs = await this.collection.find(q).sort({ startedAt: -1 }).limit(limit).toArray();
    return docs.map(ImportJobRepository.job);
  }

  /** Adds a batch's counts; null when the import is no longer running. */
  async add(id: string, delta: ImportCounts, now: Date): Promise<ImportJob | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const inc = Object.fromEntries(Object.entries(delta).map(([k, v]) => [`counts.${k}`, v]));
    const doc = await this.collection.findOneAndUpdate(
      { _id, status: "running" },
      { $inc: inc, $set: { heartbeatAt: now } },
      { returnDocument: "after" },
    );
    return doc ? ImportJobRepository.job(doc) : null;
  }

  /** a link import learns its plan after downloading (the import AI) */
  async setPlan(id: string, plan: { defaultSegment: Segment; columns: string[] | null }): Promise<void> {
    await this.collection.updateOne({ _id: new Types.ObjectId(id) }, { $set: plan });
  }

  async heartbeat(id: string, now: Date): Promise<void> {
    const _id = ObjectIds.parse(id);
    if (_id) await this.collection.updateOne({ _id, status: "running" }, { $set: { heartbeatAt: now } });
  }

  async finish(id: string, status: Exclude<ImportStatus, "running">, error: string | null, now: Date): Promise<ImportJob | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const doc = await this.collection.findOneAndUpdate(
      { _id, status: "running" },
      { $set: { status, error, finishedAt: now, heartbeatAt: now }, $unset: { lock: "" } },
      { returnDocument: "after" },
    );
    return doc ? ImportJobRepository.job(doc) : this.get(id);
  }

  private static job(d: ImportDoc): ImportJob {
    return {
      id: d._id.toHexString(),
      pool: { scope: d.scope, ownerNdid: d.ownerNdid },
      kind: d.kind,
      createdBy: d.createdBy,
      fileName: d.fileName,
      url: d.url,
      defaultSegment: d.defaultSegment,
      columns: d.columns ?? null,
      status: d.status,
      counts: { ...emptyCounts(), ...d.counts },
      expectedRows: d.expectedRows,
      error: d.error,
      startedAt: d.startedAt,
      heartbeatAt: d.heartbeatAt,
      finishedAt: d.finishedAt,
    };
  }
}
