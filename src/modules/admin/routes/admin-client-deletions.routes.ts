import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminClientDeletionsController } from "../controllers/admin-client-deletions.controller.js";
import {
  DeletionListQueryDto,
  DeletionParamsDto,
  PurgeArchiveDto,
  deletionListSchema,
  leftoversSchema,
  purgeResultSchema,
} from "../dtos/admin-client-deletions.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/client-deletions/:deletionId, super admins only (clients.delete).
 * Deleting a client keeps a copy of every record in deleted_client_records; these routes show
 * what is left and delete that archive for good.
 */
export class AdminClientDeletionsRoutes extends BaseRoutes {
  constructor(c: AdminClientDeletionsController, auth: AdminAuthenticateMiddleware) {
    super("/admin/client-deletions", { tag: "Admin client deletions" });

    this.get(
      "/",
      {
        summary: "Every client deletion, newest first, with what is still in the archive per collection",
        description:
          "The console's Archive page. `status` stored (default) = copies still kept in deleted_client_records; " +
          "purged = deleted for good; all. `totals` count every deletion whatever the filter.",
        query: DeletionListQueryDto,
        response: { schema: deletionListSchema },
      },
      auth.require("clients.delete"),
      c.list,
    );

    this.get(
      "/:deletionId/leftovers",
      {
        summary: "What is left of a deleted client: live records under its ndid, and archived copies",
        description: "Searches every collection (as the delete does), so it can take a few seconds.",
        params: DeletionParamsDto,
        response: { schema: leftoversSchema },
        errors: { 404: "DELETION_NOT_FOUND" },
      },
      auth.require("clients.delete"),
      c.leftovers,
    );

    this.delete(
      "/:deletionId/archive",
      {
        summary: "Delete a deleted client's archived copies for good (can't be undone)",
        description:
          "Removes every copy of this deletion from deleted_client_records. The summary in deleted_clients (hotel " +
          "name, ndid, hids, who, when, counts) and the activity lines stay as proof. `confirmName` must be the " +
          "hotel's name (or the ndid when it has none). Logged as client.archive_purged.",
        params: DeletionParamsDto,
        body: PurgeArchiveDto,
        response: { schema: purgeResultSchema },
        errors: { 400: "CONFIRMATION_MISMATCH", 404: "DELETION_NOT_FOUND" },
      },
      auth.require("clients.delete"),
      c.purgeArchive,
    );
  }
}
