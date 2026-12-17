import mongoose from "mongoose";

import type {
  ListOptions,
  NotificationPreferences,
  NotificationRecord,
  NotificationStore,
  Viewer,
} from "../types/notifications.types.js";

type Doc = Record<string, unknown>;

/**
 * gian's in-app notifications. gian writes them (new lead, WhatsApp message, booking, calling
 * balance) and pushes them live; this reads them and records read / removed / muted, the same
 * way gian does, so both servers can serve the bell at the same time.
 */
export class NotificationRepository implements NotificationStore {
  private get notifications() {
    return mongoose.connection.collection("notifications");
  }
  private get prefs() {
    return mongoose.connection.collection("notification_preferences");
  }
  private get chats() {
    return mongoose.connection.collection("whatsapp-conversations");
  }

  /** Everything the user may see (gian's buildVisibilityFilter). */
  static visible(viewer: Viewer, muted: string[] = []): Doc {
    const filter: Doc = {
      ndid: viewer.ndid,
      archivedBy: { $ne: viewer.userId },
      $or: [{ audience: "all" }, { recipientUserIds: viewer.userId }],
    };
    // account-wide rows (hid: null) show under every property
    if (viewer.hid) filter.hid = { $in: [viewer.hid, null] };
    if (muted.length) filter.type = { $nin: muted };
    return filter;
  }

  static objectIds(ids: string[]): mongoose.Types.ObjectId[] {
    return ids.filter((id) => mongoose.Types.ObjectId.isValid(id)).map((id) => new mongoose.Types.ObjectId(id));
  }

  async preferences(ndid: string, userId: string): Promise<NotificationPreferences> {
    const pref = (await this.prefs.findOne({ ndid, userId })) as Doc | null;
    const inApp = (pref?.inApp ?? {}) as { mutedTypes?: string[] };
    const push = (pref?.push ?? {}) as { enabled?: boolean; mutedTypes?: string[] };
    return {
      inApp: { mutedTypes: inApp.mutedTypes ?? [] },
      push: { enabled: push.enabled ?? true, mutedTypes: push.mutedTypes ?? [] },
    };
  }

  async savePreferences(ndid: string, userId: string, $set: Record<string, unknown>): Promise<void> {
    const now = new Date();
    await this.prefs.updateOne(
      { ndid, userId },
      { $set: { ...$set, updatedAt: now }, $setOnInsert: { ndid, userId, createdAt: now } },
      { upsert: true },
    );
  }

  async list(viewer: Viewer, muted: string[], o: ListOptions): Promise<NotificationRecord[]> {
    const filter = NotificationRepository.visible(viewer, muted);
    if (o.category) filter.category = o.category;
    if (o.type) filter.type = o.type;
    if (o.status === "unread") filter.readBy = { $ne: viewer.userId };
    if (o.status === "read") filter.readBy = viewer.userId;

    const cursor = o.cursor ? NotificationRepository.decodeCursor(o.cursor) : null;
    const query = cursor
      ? {
          $and: [
            filter,
            { $or: [{ lastOccurredAt: { $lt: cursor.date } }, { lastOccurredAt: cursor.date, _id: { $lt: cursor.id } }] },
          ],
        }
      : filter;

    const rows = await this.notifications
      .find(query)
      .sort({ lastOccurredAt: -1, _id: -1 })
      .limit(o.limit + 1)
      .toArray();
    return rows.map((r) => ({ ...(r as unknown as NotificationRecord), _id: String(r._id) }));
  }

  async unreadByCategory(viewer: Viewer, muted: string[]) {
    const rows = await this.notifications
      .aggregate<{ _id: string; count: number }>([
        { $match: { ...NotificationRepository.visible(viewer, muted), readBy: { $ne: viewer.userId } } },
        { $group: { _id: "$category", count: { $sum: 1 } } },
      ])
      .toArray();
    return rows.map((r) => ({ category: String(r._id), count: r.count }));
  }

  async mark(
    viewer: Viewer,
    ids: string[] | "all",
    change: { add?: ("readBy" | "archivedBy")[]; pull?: "readBy" },
    category?: string,
  ): Promise<number> {
    const filter: Doc = NotificationRepository.visible(viewer);
    if (ids === "all") {
      filter.readBy = { $ne: viewer.userId };
      if (category) filter.category = category;
    } else {
      const objectIds = NotificationRepository.objectIds(ids);
      if (!objectIds.length) return 0;
      filter._id = { $in: objectIds };
    }
    const update: Doc = {};
    if (change.add?.length) update.$addToSet = Object.fromEntries(change.add.map((f) => [f, viewer.userId]));
    if (change.pull) update.$pull = { [change.pull]: viewer.userId };
    const res = await this.notifications.updateMany(filter, update);
    return res.modifiedCount;
  }

  async whatsappCounts(ndid: string, conversationIds: string[], groupKeys: string[]) {
    const [chats, newest] = await Promise.all([
      this.chats
        .find({ _id: { $in: NotificationRepository.objectIds(conversationIds) } }, { projection: { unread_count: 1 } })
        .toArray(),
      this.notifications
        .aggregate<{ _id: string; last: Date }>([
          { $match: { ndid, groupKey: { $in: groupKeys } } },
          { $group: { _id: "$groupKey", last: { $max: "$lastOccurredAt" } } },
        ])
        .toArray(),
    ]);
    return {
      unread: new Map(chats.map((c) => [String(c._id), Number(c.unread_count) || 0])),
      newest: new Map(newest.map((g) => [String(g._id), new Date(g.last).getTime()])),
    };
  }

  /** cursor = base64url("<lastOccurredAt ISO>|<_id>"), the same as gian's */
  static encodeCursor(row: Pick<NotificationRecord, "lastOccurredAt" | "_id">): string {
    return Buffer.from(`${new Date(row.lastOccurredAt).toISOString()}|${row._id}`).toString("base64url");
  }

  static decodeCursor(cursor: string): { date: Date; id: mongoose.Types.ObjectId } | null {
    try {
      const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
      const date = new Date(iso ?? "");
      if (Number.isNaN(date.getTime()) || !id || !mongoose.Types.ObjectId.isValid(id)) return null;
      return { date, id: new mongoose.Types.ObjectId(id) };
    } catch {
      return null;
    }
  }
}
