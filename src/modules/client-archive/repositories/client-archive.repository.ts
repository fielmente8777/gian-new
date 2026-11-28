import { randomUUID } from "node:crypto";

import mongoose, { type Types } from "mongoose";

import type {
  ArchivedClient,
  ArchivedProperty,
  ClientArchivePort,
  CollectionCount,
  DeletionList,
  DeletionListFilter,
  DeletionListItem,
  DeletionMeta,
  DeletionPreview,
  DeletionResult,
} from "../types/client-archive.types.js";

/** The fields nexon, gian and gian-new use to say which client a record belongs to. */
const CLIENT_FIELDS = ["ndid", "uId", "NDID"] as const;

/** Never searched: staff data, shared catalogues, the archive itself, and login records (handled by user id). */
const SKIP = new Set([
  "admin_users",
  "admin_audit_logs",
  "admin_login_challenges",
  "deleted_clients",
  "deleted_client_records",
  "plans",
  "apps",
  "auth_credentials",
  "auth_refresh_tokens",
]);

/** Snapshots someone took by hand (e.g. Eazbot_backup_2026_10_21) stay as they were. */
const BACKUP = /backup/i;

/** Login records point at the hotel's users (Zucks_users) by user id, not by ndid. */
const BY_USER_ID = ["auth_credentials", "auth_refresh_tokens"];

const BATCH = 500;
/** deletions on the archive page (there are a few dozen; a cap keeps one read bounded) */
const LIST_MAX = 1_000;
const COLLECTION_LIST_MS = 5 * 60_000;

const byClient = (ndid: string) => ({ $or: CLIENT_FIELDS.map((field) => ({ [field]: ndid })) });

/** Strings as they are, numbers (old pin codes) as text, anything else null. */
const text = (value: unknown): string | null => {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() !== "" ? value : null;
};

/**
 * Searches every collection, so data from any service (nexon, gian, gian-new) is found without
 * keeping a list of collections in step. Each batch is copied to deleted_client_records before
 * it is deleted, so a stop half-way leaves records archived, never lost.
 */
export class ClientArchiveRepository implements ClientArchivePort {
  private names: { at: number; list: string[] } | null = null;

  async preview(ndid: string): Promise<DeletionPreview> {
    const collections = await this.searchable();
    const counts = await Promise.all(
      collections.map(async (collection) => ({
        collection,
        count: await mongoose.connection.collection(collection).countDocuments(byClient(ndid)),
      })),
    );
    const userIds = await this.userIds(ndid);
    for (const collection of BY_USER_ID) {
      const count = userIds.length
        ? await mongoose.connection.collection(collection).countDocuments({ userId: { $in: userIds } })
        : 0;
      counts.push({ collection, count });
    }
    return ClientArchiveRepository.summary(ndid, counts);
  }

  async archiveAndDelete(ndid: string, meta: DeletionMeta): Promise<DeletionResult> {
    const deletionId = randomUUID();
    const deletedAt = new Date();
    // read before Zucks_users goes, or the login records could no longer be matched
    const userIds = await this.userIds(ndid);

    const counts: CollectionCount[] = [];
    for (const collection of await this.searchable()) {
      counts.push({ collection, count: await this.move(collection, byClient(ndid), { deletionId, ndid, deletedAt }) });
    }
    for (const collection of BY_USER_ID) {
      const count = userIds.length
        ? await this.move(collection, { userId: { $in: userIds } }, { deletionId, ndid, deletedAt })
        : 0;
      counts.push({ collection, count });
    }
    // staff who had this client's properties assigned no longer do
    await mongoose.connection
      .collection("admin_users")
      .updateMany({ "assignedProperties.ndid": ndid }, { $pull: { assignedProperties: { ndid } } } as never);

    const result = { ...ClientArchiveRepository.summary(ndid, counts), deletionId };
    await mongoose.connection.collection("deleted_clients").insertOne({
      deletionId,
      ndid,
      hotelName: meta.hotelName,
      by: meta.by,
      reason: meta.reason,
      collections: result.collections,
      total: result.total,
      deletedAt,
    });
    return result;
  }

  async findDeleted(ndid: string, deletionId?: string | null): Promise<ArchivedClient | null> {
    const record = await mongoose.connection
      .collection("deleted_clients")
      .findOne(deletionId ? { ndid, deletionId } : { ndid }, { sort: { deletedAt: -1 } });
    const id = deletionId ?? text(record?.deletionId);
    // the archived profile holds the properties (hotels, keyed by hid)
    const archived = await mongoose.connection
      .collection("deleted_client_records")
      .findOne(
        { ndid, collection: "Zucks_profile", ...(id ? { deletionId: id } : {}) },
        { sort: { deletedAt: -1 }, projection: { doc: 1, deletionId: 1, deletedAt: 1 } },
      );
    // copies still kept: none left once the archive was purged (the summary stays)
    const kept = await mongoose.connection
      .collection("deleted_client_records")
      .countDocuments(id ? { deletionId: id } : { ndid });
    if (!record && !archived && kept === 0) return null;

    const purgedAt = record?.archivePurgedAt;
    const profile = (archived?.doc ?? {}) as {
      hotelName?: unknown;
      hotelEmail?: unknown;
      hotels?: Record<string, Record<string, unknown> | null> | null;
    };
    const deletedAt = record?.deletedAt ?? archived?.deletedAt;
    return {
      ndid,
      deletionId: id ?? text(archived?.deletionId),
      hotelName: text(record?.hotelName) ?? text(profile.hotelName),
      hotelEmail: text(profile.hotelEmail),
      by: text(record?.by),
      reason: text(record?.reason),
      deletedAt: deletedAt instanceof Date ? deletedAt : null,
      total: typeof record?.total === "number" ? record.total : 0,
      archived: kept,
      archivePurgedAt: purgedAt instanceof Date ? purgedAt : null,
      archivePurgedBy: text(record?.archivePurgedBy),
      // after a purge the profile copy is gone; the purge kept its properties on the summary
      properties: profile.hotels
        ? Object.entries(profile.hotels).map(([hid, p]) => ClientArchiveRepository.property(hid, p ?? {}))
        : ClientArchiveRepository.kept(record?.properties),
    };
  }

  /** The properties a purge saved on the summary. */
  private static kept(value: unknown): ArchivedProperty[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((p: Record<string, unknown> | null) => {
      const hid = text(p?.hid);
      return hid ? [ClientArchiveRepository.property(hid, { ...p, local: p?.name })] : [];
    });
  }

  async listDeletions(filter: DeletionListFilter): Promise<DeletionList> {
    const db = mongoose.connection;
    const [summaries, counts] = await Promise.all([
      db.collection("deleted_clients").find({}).sort({ deletedAt: -1 }).limit(LIST_MAX).toArray(),
      // copies kept, per deletion and collection (one pass over the archive)
      db
        .collection("deleted_client_records")
        .aggregate<{ _id: { deletionId: string; collection: string }; n: number; ndid: unknown; at: unknown }>([
          {
            $group: {
              _id: { deletionId: "$deletionId", collection: "$collection" },
              n: { $sum: 1 },
              ndid: { $first: "$ndid" },
              at: { $max: "$deletedAt" },
            },
          },
        ])
        .toArray(),
    ]);

    const kept = new Map<string, { ndid: string | null; at: Date | null; perCollection: Map<string, number> }>();
    for (const row of counts) {
      const id = text(row._id.deletionId);
      if (!id) continue;
      const entry = kept.get(id) ?? { ndid: text(row.ndid), at: row.at instanceof Date ? row.at : null, perCollection: new Map() };
      entry.perCollection.set(row._id.collection, row.n);
      kept.set(id, entry);
    }

    // a deletion is listed from its summary; copies without one (shouldn't happen) are listed too
    const byId = new Map(summaries.map((s) => [text(s.deletionId), s] as const));
    const ids = [...new Set([...byId.keys(), ...kept.keys()].filter((id): id is string => Boolean(id)))];
    const profiles = await db
      .collection("deleted_client_records")
      .find(
        { collection: "Zucks_profile", deletionId: { $in: ids } },
        { projection: { deletionId: 1, "doc.hotels": 1, "doc.hotelName": 1, "doc.hotelEmail": 1 } },
      )
      .toArray();
    const profileOf = new Map(profiles.map((p) => [text(p.deletionId), p.doc as Record<string, unknown>] as const));

    const items: DeletionListItem[] = ids.map((deletionId) => {
      const summary = byId.get(deletionId);
      const copies = kept.get(deletionId);
      const profile = profileOf.get(deletionId);
      const atDeletion = new Map<string, number>(
        (Array.isArray(summary?.collections) ? summary.collections : []).map(
          (c: { collection?: unknown; count?: unknown }) => [String(c.collection), Number(c.count) || 0] as const,
        ),
      );
      const names = new Set([...atDeletion.keys(), ...(copies?.perCollection.keys() ?? [])]);
      const collections = [...names]
        .map((collection) => ({
          collection,
          atDeletion: atDeletion.get(collection) ?? 0,
          archived: copies?.perCollection.get(collection) ?? 0,
        }))
        .sort((a, b) => b.atDeletion - a.atDeletion || b.archived - a.archived || a.collection.localeCompare(b.collection));
      const archived = collections.reduce((sum, c) => sum + c.archived, 0);
      const hotels = profile?.hotels as Record<string, Record<string, unknown> | null> | undefined;
      const deletedAt = summary?.deletedAt ?? copies?.at;
      const purgedAt = summary?.archivePurgedAt;
      return {
        ndid: text(summary?.ndid) ?? copies?.ndid ?? "",
        deletionId,
        hotelName: text(summary?.hotelName) ?? text(profile?.hotelName),
        hotelEmail: text(profile?.hotelEmail),
        by: text(summary?.by),
        reason: text(summary?.reason),
        deletedAt: deletedAt instanceof Date ? deletedAt : null,
        total: typeof summary?.total === "number" ? summary.total : archived,
        archived,
        archivePurgedAt: purgedAt instanceof Date ? purgedAt : null,
        archivePurgedBy: text(summary?.archivePurgedBy),
        properties: hotels
          ? Object.entries(hotels).map(([hid, p]) => ClientArchiveRepository.property(hid, p ?? {}))
          : ClientArchiveRepository.kept(summary?.properties),
        collections,
      };
    });
    items.sort((a, b) => (b.deletedAt?.getTime() ?? 0) - (a.deletedAt?.getTime() ?? 0));

    const stored = items.filter((i) => i.archived > 0);
    return {
      items: filter === "stored" ? stored : filter === "purged" ? items.filter((i) => i.archived === 0) : items,
      totals: {
        deletions: items.length,
        stored: stored.length,
        purged: items.length - stored.length,
        archivedRecords: stored.reduce((sum, i) => sum + i.archived, 0),
      },
    };
  }

  async findByDeletionId(deletionId: string): Promise<ArchivedClient | null> {
    const row =
      (await mongoose.connection.collection("deleted_clients").findOne({ deletionId }, { projection: { ndid: 1 } })) ??
      (await mongoose.connection.collection("deleted_client_records").findOne({ deletionId }, { projection: { ndid: 1 } }));
    const ndid = text(row?.ndid);
    return ndid ? this.findDeleted(ndid, deletionId) : null;
  }

  async purgeArchive(deletionId: string, by: string): Promise<number> {
    const records = mongoose.connection.collection("deleted_client_records");
    // the properties (hids) move onto the summary first, so the log can still show them
    const profile = await records.findOne({ deletionId, collection: "Zucks_profile" }, { projection: { doc: 1 } });
    const hotels = (profile?.doc as { hotels?: Record<string, Record<string, unknown> | null> } | undefined)?.hotels ?? {};
    const properties = Object.entries(hotels).map(([hid, p]) => ClientArchiveRepository.property(hid, p ?? {}));

    // one indexed delete ({ deletionId, collection }); the summary in deleted_clients stays as proof
    const { deletedCount } = await records.deleteMany({ deletionId });
    await mongoose.connection.collection("deleted_clients").updateOne(
      { deletionId },
      {
        $set: { archivePurgedAt: new Date(), archivePurgedBy: by, ...(properties.length ? { properties } : {}) },
        $inc: { archivePurgedRecords: deletedCount },
      },
    );
    return deletedCount;
  }

  async ensureIndexes(): Promise<void> {
    await mongoose.connection.collection("deleted_client_records").createIndex({ deletionId: 1, collection: 1 });
    await mongoose.connection.collection("deleted_client_records").createIndex({ ndid: 1 });
    await mongoose.connection.collection("deleted_clients").createIndex({ ndid: 1, deletedAt: -1 });
  }

  /** Copies matching records to the archive, then deletes exactly those, in batches. */
  private async move(
    collection: string,
    filter: Record<string, unknown>,
    tag: { deletionId: string; ndid: string; deletedAt: Date },
  ): Promise<number> {
    const source = mongoose.connection.collection(collection);
    const archive = mongoose.connection.collection("deleted_client_records");
    let moved = 0;
    for (;;) {
      const docs = await source.find(filter).limit(BATCH).toArray();
      if (docs.length === 0) return moved;
      await archive.insertMany(docs.map((doc) => ({ ...tag, collection, doc })));
      await source.deleteMany({ _id: { $in: docs.map((d) => d._id) } });
      moved += docs.length;
    }
  }

  private async userIds(ndid: string): Promise<Types.ObjectId[]> {
    const users = await mongoose.connection
      .collection("Zucks_users")
      .find(byClient(ndid), { projection: { _id: 1 } })
      .toArray();
    return users.map((u) => u._id as Types.ObjectId);
  }

  private async searchable(): Promise<string[]> {
    if (this.names && Date.now() - this.names.at < COLLECTION_LIST_MS) return this.names.list;
    const all = await mongoose.connection.db!.listCollections({}, { nameOnly: true }).toArray();
    const list = all
      .filter((c) => c.type !== "view")
      .map((c) => c.name)
      .filter((name) => !name.startsWith("system.") && !SKIP.has(name) && !BACKUP.test(name))
      .sort();
    this.names = { at: Date.now(), list };
    return list;
  }

  /** Same reading as the profiles module: the property's name is `local` (older profiles: `location`). */
  private static property(hid: string, p: Record<string, unknown>): ArchivedProperty {
    return {
      hid,
      name: text(p.local) ?? text(p.location),
      city: text(p.city),
      state: text(p.state),
      country: text(p.country),
    };
  }

  private static summary(ndid: string, counts: CollectionCount[]): DeletionPreview {
    const collections = counts
      .filter((c) => c.count > 0)
      .sort((a, b) => b.count - a.count || a.collection.localeCompare(b.collection));
    return { ndid, collections, total: collections.reduce((sum, c) => sum + c.count, 0) };
  }
}
