import mongoose, { type Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import type { ActivityActor, ActivityEntry, ActivityQuery, ActivitySource, ActivityStore, NewActivityEntry } from "../types/team.types.js";

interface ActivityDocument {
  _id: Types.ObjectId;
  ndid: string;
  hid: string | null;
  at: Date;
  actor: ActivityActor;
  source: ActivitySource;
  action: string;
  summary: string | null;
  details: Record<string, unknown> | null;
  ip: string | null;
}

/**
 * hotel_activity_logs: what happened in a client's account, by whom. Lines are only ever
 * added; a TTL index on `at` drops them after TEAM_ACTIVITY_RETENTION_DAYS, so the collection
 * can't grow forever on a small cluster.
 */
export class ActivityLogRepository implements ActivityStore {
  constructor(private readonly retentionDays: number) {}

  private get lines() {
    return mongoose.connection.collection<Omit<ActivityDocument, "_id">>("hotel_activity_logs");
  }

  async create(entries: NewActivityEntry[], now: Date): Promise<void> {
    if (entries.length === 0) return;
    await this.lines.insertMany(
      entries.map((e) => ({ ...e, at: e.at ?? now })),
      { ordered: false },
    );
  }

  async list({ ndid, limit, before, beforeAt, actorKind, actorId }: ActivityQuery): Promise<{ items: ActivityEntry[]; nextCursor: string | null }> {
    const filter: Record<string, unknown> = { ndid };
    const cursor = before ? ObjectIds.parse(before) : null;
    if (cursor) filter._id = { $lt: cursor };
    if (beforeAt) filter.at = { $lt: beforeAt };
    if (actorKind) filter["actor.kind"] = actorKind;
    if (actorId) filter["actor.id"] = actorId;
    const docs = (await this.lines
      .find(filter)
      .sort({ _id: -1 })
      .limit(limit + 1)
      .toArray()) as unknown as ActivityDocument[];
    const page = docs.slice(0, limit);
    return {
      items: page.map((d) => ({
        id: d._id.toString(),
        ndid: d.ndid,
        hid: d.hid ?? null,
        at: d.at,
        actor: d.actor,
        source: d.source,
        action: d.action,
        summary: d.summary ?? null,
        details: d.details ?? null,
        ip: d.ip ?? null,
      })),
      nextCursor: docs.length > limit ? page[page.length - 1]!._id.toString() : null,
    };
  }

  async ensureIndexes(): Promise<void> {
    await this.lines.createIndex({ ndid: 1, _id: -1 });
    await this.lines.createIndex({ at: 1 }, { expireAfterSeconds: this.retentionDays * 86_400 });
  }
}
