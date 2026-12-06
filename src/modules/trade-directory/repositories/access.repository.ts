import mongoose, { Types } from "mongoose";

import type { AccessRecord, AccessStatus, Segment } from "../types/trade-directory.types.js";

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
  /** missing / null = every category */
  segments?: Segment[] | null;
  /** staff's own note, e.g. "asked by their GM on a call" (access given without a request) */
  staffNote?: string | null;
}

export type AccessDecision = "approved" | "rejected" | "revoked";

/** an empty list means "every category" (null), never "nothing" */
const segmentsOf = (s: Segment[] | null | undefined): Segment[] | null => (s?.length ? [...new Set(s)] : null);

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

  /**
   * Approve / reject / revoke. `segments` (only with approve): the categories this client may
   * use; undefined keeps what was set before, null = every category.
   */
  async decide(
    ndid: string,
    status: AccessDecision,
    by: string,
    hotelName: string | null,
    now: Date,
    segments?: Segment[] | null,
    staffNote?: string | null,
  ): Promise<{ before: AccessStatus; after: AccessRecord }> {
    const current = await this.collection.findOne({ ndid });
    const before = current?.status ?? "none";
    const set: Partial<AccessDoc> = { status, decidedBy: by, decidedAt: now };
    if (status === "approved" && segments !== undefined) set.segments = segmentsOf(segments);
    // a name we know now beats an empty one saved earlier
    if (hotelName && !current?.hotelName) set.hotelName = hotelName;
    if (staffNote !== undefined) set.staffNote = staffNote;
    const doc = await this.collection.findOneAndUpdate(
      { ndid },
      {
        $set: set,
        $setOnInsert: {
          _id: new Types.ObjectId(),
          ndid,
          ...(set.hotelName ? {} : { hotelName }),
          requestedBy: null,
          requestedAt: null,
          note: null,
        },
      },
      { upsert: true, returnDocument: "after" },
    );
    return { before, after: AccessRepository.record(doc!) };
  }

  /** The same decision for many clients at once (console checkboxes). Only clients already listed. */
  async decideMany(ndids: string[], status: AccessDecision, by: string, now: Date): Promise<{ ndid: string; before: AccessStatus; hotelName: string | null }[]> {
    const docs = await this.collection
      .find({ ndid: { $in: ndids }, status: { $ne: status } }, { projection: { ndid: 1, status: 1, hotelName: 1 } })
      .toArray();
    if (!docs.length) return [];
    await this.collection.updateMany(
      { ndid: { $in: docs.map((d) => d.ndid) } },
      { $set: { status, decidedBy: by, decidedAt: now } },
    );
    return docs.map((d) => ({ ndid: d.ndid, before: d.status, hotelName: d.hotelName ?? null }));
  }

  /** Changes which categories an approved client may use; null = every category. */
  async setSegments(ndid: string, segments: Segment[] | null): Promise<{ before: Segment[] | null; after: AccessRecord } | null> {
    const current = await this.collection.findOne({ ndid });
    if (!current) return null;
    const doc = await this.collection.findOneAndUpdate(
      { ndid },
      { $set: { segments: segmentsOf(segments) } },
      { returnDocument: "after" },
    );
    return { before: current.segments ?? null, after: AccessRepository.record(doc!) };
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
      segments: null,
      staffNote: null,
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
      segments: segmentsOf(d.segments),
      staffNote: d.staffNote ?? null,
    };
  }
}

