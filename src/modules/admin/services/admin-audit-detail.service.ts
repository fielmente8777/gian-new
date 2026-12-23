import type { ClientArchivePort } from "../../client-archive/index.js";
import type { ProfilesPort } from "../../profiles/index.js";
import { AuditEntryNotFoundError } from "../errors/admin.errors.js";
import type {
  AdminAuditAction,
  AdminAuditDetail,
  AdminAuditEntry,
  AuditClient,
  AuditClientProperty,
  AdminAuditStore,
} from "../types/admin.types.js";

/** Actions outside client.* and subscription.* whose targetId is a client's ndid. */
const OTHER_CLIENT_ACTIONS: ReadonlySet<AdminAuditAction> = new Set<AdminAuditAction>([
  "meta_page.linked",
  "meta_page.unlinked",
  "credits.granted",
  "credits.deducted",
  "credits.wallet_suspended",
  "credits.wallet_resumed",
  "whatsapp.wallet_added",
  "whatsapp.wallet_removed",
  "trade_directory.access_decided",
  "trade_directory.access_categories_changed",
  "trade_directory.outreach_cancelled",
]);

/**
 * One activity line with the client behind it, for the console's detail popup. The line keeps
 * only the ndid; the properties (hids) come from the client as it is today or, when it was
 * deleted, from its archived profile. Read-only.
 */
export class AdminAuditDetailService {
  constructor(
    private readonly store: AdminAuditStore,
    private readonly profiles: ProfilesPort,
    private readonly archive: ClientArchivePort,
  ) {}

  async get(id: string): Promise<AdminAuditDetail> {
    const entry = await this.store.findById(id);
    if (!entry) throw new AuditEntryNotFoundError();
    return { entry, client: await this.client(entry) };
  }

  /** Whether the line's targetId is a client (ndid), not a staff member, page or partner. */
  static isAboutClient(action: AdminAuditAction): boolean {
    return action.startsWith("client.") || action.startsWith("subscription.") || OTHER_CLIENT_ACTIONS.has(action);
  }

  private async client(entry: AdminAuditEntry): Promise<AuditClient | null> {
    const ndid = entry.targetId;
    if (!ndid || !AdminAuditDetailService.isAboutClient(entry.action)) return null;

    const live = await this.profiles.findByNdid(ndid);
    if (live) {
      return {
        ndid,
        status: "live",
        hotelName: live.hotelName,
        hotelEmail: live.hotelEmail,
        properties: live.properties.map(({ hid, name, city, state, country }) => ({ hid, name, city, state, country })),
        deletion: null,
      };
    }

    const details = entry.details ?? {};
    const deletionId = typeof details.deletionId === "string" ? details.deletionId : null;
    const archived = await this.archive.findDeleted(ndid, deletionId);
    if (archived) {
      return {
        ndid,
        status: "deleted",
        hotelName: archived.hotelName ?? AdminAuditDetailService.text(details.hotelName),
        hotelEmail: archived.hotelEmail ?? entry.targetEmail,
        // an archive without the profile copy: fall back to what the delete line recorded
        properties: archived.properties.length ? archived.properties : AdminAuditDetailService.recorded(details.properties),
        deletion: {
          deletionId: archived.deletionId,
          deletedAt: archived.deletedAt,
          by: archived.by,
          reason: archived.reason,
          total: archived.total,
          archived: archived.archived,
          archivePurgedAt: archived.archivePurgedAt,
          archivePurgedBy: archived.archivePurgedBy,
        },
      };
    }

    return {
      ndid,
      status: "unknown",
      hotelName: AdminAuditDetailService.text(details.hotelName),
      hotelEmail: entry.targetEmail,
      properties: AdminAuditDetailService.recorded(details.properties),
      deletion: null,
    };
  }

  /** `details.properties` as client.deleted lines record them: [{ hid, name }]. */
  private static recorded(value: unknown): AuditClientProperty[] {
    if (!Array.isArray(value)) return [];
    return value.flatMap((item) => {
      const hid = AdminAuditDetailService.text((item as { hid?: unknown })?.hid);
      if (!hid) return [];
      return [{ hid, name: AdminAuditDetailService.text((item as { name?: unknown }).name), city: null, state: null, country: null }];
    });
  }

  private static text(value: unknown): string | null {
    return typeof value === "string" && value.trim() !== "" ? value : null;
  }
}
