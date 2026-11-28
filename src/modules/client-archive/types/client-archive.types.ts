/** How many records of one collection belong to a client. */
export interface CollectionCount {
  collection: string;
  count: number;
}

export interface DeletionPreview {
  ndid: string;
  /** collections with at least one record, most records first */
  collections: CollectionCount[];
  total: number;
}

export interface DeletionResult extends DeletionPreview {
  /** finds the archived copies in deleted_client_records */
  deletionId: string;
}

export interface DeletionMeta {
  hotelName: string | null;
  /** email of the staff member */
  by: string;
  reason: string | null;
}

/** One property (hid) of a deleted client, as its archived profile had it. */
export interface ArchivedProperty {
  hid: string;
  name: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
}

/** A deleted client as the archive remembers it: who deleted it, when, and its properties. */
export interface ArchivedClient {
  ndid: string;
  deletionId: string | null;
  hotelName: string | null;
  hotelEmail: string | null;
  /** email of the staff member; null when no deletion record was kept */
  by: string | null;
  reason: string | null;
  deletedAt: Date | null;
  /** records copied to the archive at deletion */
  total: number;
  /** copies still kept in deleted_client_records today (0 once the archive is purged) */
  archived: number;
  /** when the archived copies were deleted for good, and by whom; null while they are kept */
  archivePurgedAt: Date | null;
  archivePurgedBy: string | null;
  properties: ArchivedProperty[];
}

/** One collection of a deletion: records removed then, and copies still kept now. */
export interface ArchivedCollection {
  collection: string;
  atDeletion: number;
  archived: number;
}

/** A deletion on the archive page: the client, and what of it is still kept, per collection. */
export interface DeletionListItem extends ArchivedClient {
  collections: ArchivedCollection[];
}

export type DeletionListFilter = "stored" | "purged" | "all";

export interface DeletionList {
  items: DeletionListItem[];
  /** over every deletion, whatever the filter */
  totals: {
    deletions: number;
    /** deletions whose copies are still in the archive */
    stored: number;
    /** deletions whose archive was deleted for good */
    purged: number;
    /** copies kept in the archive, all deletions together */
    archivedRecords: number;
  };
}

/**
 * Finds every record of a client across the shared database and deletes them, keeping a copy
 * of each in deleted_client_records first, so a mistake can be undone.
 */
export interface ClientArchivePort {
  preview(ndid: string): Promise<DeletionPreview>;
  archiveAndDelete(ndid: string, meta: DeletionMeta): Promise<DeletionResult>;
  /**
   * The deleted client from the archive (that deletion when `deletionId` is given, else the
   * latest). Null when this ndid was never deleted.
   */
  findDeleted(ndid: string, deletionId?: string | null): Promise<ArchivedClient | null>;
  /** The same, found by the deletion's id alone. */
  findByDeletionId(deletionId: string): Promise<ArchivedClient | null>;
  /**
   * Deletes the archived copies of one deletion for good (they can't be restored after this)
   * and notes when and by whom on the deletion's summary. Returns how many copies went.
   */
  purgeArchive(deletionId: string, by: string): Promise<number>;
  /** Every deletion, newest first, with what of it is still kept (the console's Archive page). */
  listDeletions(filter: DeletionListFilter): Promise<DeletionList>;
}

// ─── trash (temporary delete) ──────────────────────────────────────────────────────────

/** A client in the admin console's trash: hidden from every list, nothing deleted. */
export interface TrashedClient {
  ndid: string;
  hotelName: string | null;
  /** email of the staff member who moved it */
  by: string;
  reason: string | null;
  trashedAt: Date;
  /** true when moving it paused a running subscription, so restoring resumes it */
  pausedSubscription: boolean;
}

/**
 * The trash (client_trash). Moving a client there hides it from the admin console's lists and
 * pauses its subscription (done by the caller); its data stays exactly where it is, so a
 * restore brings everything back. Permanent delete is archiveAndDelete.
 */
export interface ClientTrashPort {
  /** false when it was already in the trash */
  add(client: TrashedClient): Promise<boolean>;
  /** the entry that was removed, or null when it was not in the trash */
  remove(ndid: string): Promise<TrashedClient | null>;
  find(ndid: string): Promise<TrashedClient | null>;
  list(): Promise<TrashedClient[]>;
  /** every ndid in the trash, for the lists to leave out */
  ndids(): Promise<string[]>;
}
