import type {
  ArchivedClient,
  ArchivedProperty,
  ClientArchivePort,
  ClientTrashPort,
  DeletionList,
  DeletionListFilter,
  DeletionListItem,
  DeletionMeta,
  TrashedClient,
} from "../types/client-archive.types.js";

/** In-memory client data: records per collection per client. */
export class InMemoryClientArchive implements ClientArchivePort {
  /** ndid → collection → count */
  readonly data = new Map<string, Record<string, number>>();
  readonly deleted: { ndid: string; meta: DeletionMeta }[] = [];
  /** what the archived profile of a client held (set by a test before deleting) */
  readonly archivedProperties = new Map<string, ArchivedProperty[]>();
  /** every deletion with its result (kept apart from `deleted`, which tests clear) */
  private readonly results: {
    ndid: string;
    meta: DeletionMeta;
    deletionId: string;
    total: number;
    at: Date;
    /** copies still in the archive */
    archived: number;
    purgedAt: Date | null;
    purgedBy: string | null;
    collections: { collection: string; count: number }[];
  }[] = [];

  async preview(ndid: string) {
    const collections = Object.entries(this.data.get(ndid) ?? {})
      .filter(([, count]) => count > 0)
      .map(([collection, count]) => ({ collection, count }))
      .sort((a, b) => b.count - a.count);
    return { ndid, collections, total: collections.reduce((s, c) => s + c.count, 0) };
  }

  async archiveAndDelete(ndid: string, meta: DeletionMeta) {
    const preview = await this.preview(ndid);
    this.data.delete(ndid);
    this.deleted.push({ ndid, meta });
    const deletionId = `del-${this.results.length + 1}`;
    this.results.push({
      ndid,
      meta,
      deletionId,
      total: preview.total,
      at: new Date(),
      archived: preview.total,
      purgedAt: null,
      purgedBy: null,
      collections: preview.collections,
    });
    return { ...preview, deletionId };
  }

  async listDeletions(filter: DeletionListFilter): Promise<DeletionList> {
    const items: DeletionListItem[] = [];
    for (const r of [...this.results].reverse()) {
      const found = (await this.findDeleted(r.ndid, r.deletionId))!;
      items.push({
        ...found,
        collections: r.collections.map((c) => ({
          collection: c.collection,
          atDeletion: c.count,
          archived: r.archived > 0 ? c.count : 0,
        })),
      });
    }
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

  async findByDeletionId(deletionId: string) {
    const result = this.results.find((r) => r.deletionId === deletionId);
    return result ? this.findDeleted(result.ndid, deletionId) : null;
  }

  async purgeArchive(deletionId: string, by: string) {
    const result = this.results.find((r) => r.deletionId === deletionId);
    if (!result) return 0;
    const removed = result.archived;
    // like the real one: the copies go, the properties stay on the summary
    Object.assign(result, { archived: 0, purgedAt: new Date(), purgedBy: by });
    return removed;
  }

  async findDeleted(ndid: string, deletionId?: string | null): Promise<ArchivedClient | null> {
    const result = this.results.findLast((r) => r.ndid === ndid && (!deletionId || r.deletionId === deletionId));
    if (!result) return null;
    const { meta } = result;
    return {
      ndid,
      deletionId: result.deletionId,
      hotelName: meta.hotelName,
      hotelEmail: null,
      by: meta.by,
      reason: meta.reason,
      deletedAt: result.at,
      total: result.total,
      archived: result.archived,
      archivePurgedAt: result.purgedAt,
      archivePurgedBy: result.purgedBy,
      properties: this.archivedProperties.get(ndid) ?? [],
    };
  }
}

/** In-memory trash. */
export class InMemoryClientTrash implements ClientTrashPort {
  readonly rows = new Map<string, TrashedClient>();

  async add(client: TrashedClient) {
    if (this.rows.has(client.ndid)) return false;
    this.rows.set(client.ndid, { ...client });
    return true;
  }

  async remove(ndid: string) {
    const row = this.rows.get(ndid) ?? null;
    this.rows.delete(ndid);
    return row;
  }

  async find(ndid: string) {
    return this.rows.get(ndid) ?? null;
  }

  async list() {
    return [...this.rows.values()].sort((a, b) => b.trashedAt.getTime() - a.trashedAt.getTime());
  }

  async ndids() {
    return [...this.rows.keys()];
  }
}
