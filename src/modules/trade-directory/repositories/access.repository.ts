import mongoose, { Types } from "mongoose";

import type { AccessRecord, AccessStatus } from "../types/trade-directory.types.js";

interface AccessDoc {
  _id: Types.ObjectId;
  ndid: string;
  status: Exclude<AccessStatus, "none">;
  hotelName: string | null;
  requestedBy: string | null;
  requestedAt: Date | null;
  note: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
}

/** `trade_directory_access`: one row per client that asked to use the shared directory. */
export class AccessRepository {
  private get collection() {
    return mongoose.connection.collection<AccessDoc>("trade_directory_access");
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.collection.createIndex({ ndid: 1 }, { unique: true }),
      this.collection.createIndex({ status: 1, requestedAt: -1 }),
    ]);
  }

  async get(ndid: string): Promise<AccessRecord> {
    const doc = await this.collection.findOne({ ndid });
    return doc ? AccessRepository.record(doc) : AccessRepository.none(ndid);
  }

  /** A request; an approved client stays approved. */
  async request(
    input: { ndid: string; by: string; hotelName: string | null; note: string | null; approve: boolean },
    now: Date,
  ): Promise<AccessRecord> {
    const current = await this.collection.findOne({ ndid: input.ndid });
    if (current?.status === "approved") return AccessRepository.record(current);
    const doc = await this.collection.findOneAndUpdate(
      { ndid: input.ndid },
      {
        $set: {
          status: input.approve ? "approved" : "pending",
          hotelName: input.hotelName,
          requestedBy: input.by,
          requestedAt: now,
          note: input.note,
          decidedBy: input.approve ? "auto" : null,
          decidedAt: input.approve ? now : null,
        },
        $setOnInsert: { _id: new Types.ObjectId(), ndid: input.ndid },
      },
      { upsert: true, returnDocument: "after" },
    );
    return AccessRepository.record(doc!);
  }

  async decide(
    ndid: string,
    status: "approved" | "rejected" | "revoked",
    by: string,
    hotelName: string | null,
    now: Date,
  ): Promise<{ before: AccessStatus; after: AccessRecord }> {
    const before = (await this.collection.findOne({ ndid }))?.status ?? "none";
    const doc = await this.collection.findOneAndUpdate(
      { ndid },
      {
        $set: { status, decidedBy: by, decidedAt: now },
        $setOnInsert: { _id: new Types.ObjectId(), ndid, hotelName, requestedBy: null, requestedAt: null, note: null },
      },
      { upsert: true, returnDocument: "after" },
    );
    return { before, after: AccessRepository.record(doc!) };
  }

  async list(status: AccessStatus | undefined, limit: number): Promise<AccessRecord[]> {
    const q = status && status !== "none" ? { status } : {};
    const docs = await this.collection.find(q).sort({ requestedAt: -1, _id: -1 }).limit(limit).toArray();
    return docs.map(AccessRepository.record);
  }

  async pendingCount(): Promise<number> {
    return this.collection.countDocuments({ status: "pending" });
  }

  static none(ndid: string): AccessRecord {
    return {
      ndid,
      status: "none",
      hotelName: null,
      requestedBy: null,
      requestedAt: null,
      note: null,
      decidedBy: null,
      decidedAt: null,
    };
  }

  static record(d: AccessDoc): AccessRecord {
    return {
      ndid: d.ndid,
      status: d.status,
      hotelName: d.hotelName ?? null,
      requestedBy: d.requestedBy ?? null,
      requestedAt: d.requestedAt ?? null,
      note: d.note ?? null,
      decidedBy: d.decidedBy ?? null,
      decidedAt: d.decidedAt ?? null,
    };
  }
}

