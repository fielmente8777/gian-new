import type { ClientArchivePort, DeletionList, DeletionListFilter } from "../../client-archive/index.js";
import { DeleteConfirmationError, DeletionNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord, DeletionLeftovers } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";

/**
 * After a client is deleted: what is left of it, and deleting its archive for good.
 *
 * Deleting a client removes its records from the live collections but keeps a copy of each in
 * the archive (deleted_client_records), in the same database, so a mistake can be undone. Purging
 * the archive deletes those copies too; after that nothing of the client's data is left except
 * the deletion's one-line summary (deleted_clients: hotel name, ndid, hids, who, when, counts)
 * and the activity lines, kept as proof of what was deleted.
 */
export class AdminClientDeletionsService {
  constructor(
    private readonly archive: ClientArchivePort,
    private readonly audit: AdminAuditService,
  ) {}

  /** Every deletion with what of it is still in the archive, per collection (the Archive page). */
  list(filter: DeletionListFilter): Promise<DeletionList> {
    return this.archive.listDeletions(filter);
  }

  /** Checks every collection for records still under the ndid, and counts the archived copies. */
  async leftovers(deletionId: string): Promise<DeletionLeftovers> {
    const deletion = await this.archive.findByDeletionId(deletionId);
    if (!deletion) throw new DeletionNotFoundError();
    const live = await this.archive.preview(deletion.ndid);
    return {
      deletionId,
      ndid: deletion.ndid,
      hotelName: deletion.hotelName,
      live: { collections: live.collections, total: live.total },
      archived: deletion.archived,
    };
  }

  /**
   * Deletes the archived copies of one deletion for good. The hotel's name (or the ndid when it
   * has none) must be typed to confirm, as for the delete itself. Logged.
   */
  async purgeArchive(admin: AdminRecord, deletionId: string, confirmName: string, ip?: string): Promise<{ removed: number }> {
    const deletion = await this.archive.findByDeletionId(deletionId);
    if (!deletion) throw new DeletionNotFoundError();
    const expected = deletion.hotelName?.trim() || deletion.ndid;
    const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
    if (normalize(confirmName) !== normalize(expected)) throw new DeleteConfirmationError();

    const removed = await this.archive.purgeArchive(deletionId, admin.email);
    await this.audit.record({
      action: "client.archive_purged",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: deletion.ndid,
      targetEmail: deletion.hotelEmail,
      details: {
        hotelName: deletion.hotelName,
        deletionId,
        records: removed,
        properties: deletion.properties.map(({ hid, name }) => ({ hid, name })),
      },
      ip,
    });
    return { removed };
  }
}
