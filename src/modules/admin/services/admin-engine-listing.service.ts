import type { EngineListingService, ListingMode, ListingRow } from "../../booking-engine/index.js";
import { PropertyNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

/**
 * The console's "Hotel search" screen: which properties guests can find on the booking engine's
 * home page. Eazotel's test and support accounts are hidden by default; staff show or hide any
 * property. Only the search changes: a property's own engine link always works.
 * Scoped like the client screens: someone with assigned properties sees and changes only those.
 */
export class AdminEngineListingService {
  constructor(
    private readonly listing: Pick<EngineListingService, "overview" | "setMode">,
    private readonly audit: AdminAuditService,
  ) {}

  async overview(admin: AdminRecord): Promise<ListingRow[]> {
    const scope = AdminPermissions.propertyScope(admin);
    const rows = await this.listing.overview();
    return scope ? rows.filter((r) => scope.get(r.ndid)?.has(r.hid)) : rows;
  }

  async setMode(admin: AdminRecord, ndid: string, hid: string, mode: ListingMode, ip?: string): Promise<ListingRow> {
    const rows = await this.overview(admin);
    const row = rows.find((r) => r.ndid === ndid && r.hid === hid);
    if (!row) throw new PropertyNotFoundError();
    const { before } = await this.listing.setMode(ndid, hid, mode, admin.email);
    const after = (await this.listing.overview()).find((r) => r.ndid === ndid && r.hid === hid) ?? { ...row, mode };
    if (before !== mode) {
      await this.audit.record({
        action: "booking_engine.listing_changed",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: ndid,
        changes: { mode: { from: before, to: mode }, listed: { from: row.listed, to: after.listed } },
        details: { hid, hotelName: row.name, testAccount: row.testAccount },
        ip,
      });
    }
    return after;
  }
}
