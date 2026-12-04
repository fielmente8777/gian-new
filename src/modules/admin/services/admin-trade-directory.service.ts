import type {
  AccessRecord,
  AccessStatus,
  ChangeMark,
  Creator,
  ImportJob,
  PartnerFilter,
  PartnerInput,
  PartnerRecord,
  PartnerStatus,
  Pool,
  PoolQuery,
  Segment,
  TradeDirectoryPort,
  NewCategory,
  Selection,
  BulkAction,
} from "../../trade-directory/index.js";
import { BadRequestError } from "../../../shared/errors/http-errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";

export type AdminPoolName = "shared" | "clients" | "client" | "all";

/**
 * The console's Trade Directory screen. Staff with `trade_directory.manage` see every contact in
 * full (shared list and clients' own lists), import into the shared list (or into a client's
 * list for them), approve access requests and stop campaigns. Every change is logged.
 */
export class AdminTradeDirectoryService {
  constructor(
    private readonly td: TradeDirectoryPort,
    private readonly audit: AdminAuditService,
  ) {}

  static poolQuery(pool: AdminPoolName, ndid?: string): PoolQuery {
    switch (pool) {
      case "shared":
        return { scope: "shared", ownerNdid: null, includeHidden: true };
      case "clients":
        return { scope: "private", includeHidden: true };
      case "client":
        if (!ndid) throw new BadRequestError("Pick a client (ndid).", { code: "NDID_REQUIRED" });
        return { scope: "private", ownerNdid: ndid, includeHidden: true };
      default:
        return { scope: "any", includeHidden: true };
    }
  }

  /** where an add or import goes: the shared list, or one client's own list */
  static writePool(pool: AdminPoolName, ndid?: string): Pool {
    if (pool === "client") {
      if (!ndid) throw new BadRequestError("Pick a client (ndid).", { code: "NDID_REQUIRED" });
      return { scope: "private", ownerNdid: ndid };
    }
    return { scope: "shared", ownerNdid: null };
  }

  static creator(admin: AdminRecord): Creator {
    return { kind: "admin", id: admin.id, email: admin.email, ndid: null, name: admin.name };
  }

  static mark(admin: AdminRecord): Omit<ChangeMark, "at"> {
    return { kind: "admin", id: admin.id, email: admin.email, ndid: null, name: admin.name, hotelName: null };
  }

  list(pool: PoolQuery, filter: PartnerFilter, limit: number, after?: string) {
    return this.td.directory.list(pool, filter, limit, after);
  }

  facets(pool: PoolQuery) {
    return this.td.directory.facets(pool);
  }

  get(id: string): Promise<PartnerRecord> {
    return this.td.directory.get(id, () => true);
  }

  async add(admin: AdminRecord, pool: Pool, input: PartnerInput, segment: Segment | undefined, ip?: string) {
    const out = await this.td.directory.add(pool, AdminTradeDirectoryService.creator(admin), input, segment);
    await this.log(admin, "trade_directory.partner_added", out.partner.id, { result: out.result, pool }, ip);
    return out;
  }

  async edit(admin: AdminRecord, id: string, input: PartnerInput, ip?: string): Promise<PartnerRecord> {
    const before = await this.get(id);
    const after = await this.td.directory.edit(id, () => true, input, AdminTradeDirectoryService.mark(admin));
    await this.log(admin, "trade_directory.partner_edited", id, { company: after.company }, ip, {
      phones: { from: before.phones, to: after.phones },
      emails: { from: before.emails, to: after.emails },
    });
    return after;
  }

  // ── categories ──

  categories() {
    return this.td.categories.list();
  }

  async createCategory(admin: AdminRecord, input: NewCategory, ip?: string) {
    const category = await this.td.categories.create(input, admin.email);
    await this.log(admin, "trade_directory.category_added", category.key, { label: category.label }, ip);
    return category;
  }

  async updateCategory(admin: AdminRecord, key: string, input: Partial<NewCategory>, ip?: string) {
    const category = await this.td.categories.update(key, input);
    await this.log(admin, "trade_directory.category_edited", key, { label: category.label }, ip);
    return category;
  }

  /** What a sheet is (category, columns), before importing it: the import AI, or the rules. */
  async analyzeImport(sample: { fileName: string; sheetName: string; headers: string[]; rows: unknown[][] }) {
    return { ...(await this.td.analyzer.analyze(sample)), ai: this.td.analyzer.usesAi };
  }

  related(id: string) {
    return this.td.directory.related(id, () => true);
  }

  async merge(admin: AdminRecord, id: string, intoId: string, ip?: string): Promise<PartnerRecord> {
    const source = await this.get(id);
    const kept = await this.td.directory.merge(id, intoId, () => true);
    await this.log(admin, "trade_directory.partner_merged", intoId, {
      merged: source.company ?? source.person,
      into: kept.company ?? kept.person,
      phones: source.phones,
      emails: source.emails,
    }, ip);
    return kept;
  }

  async setStatus(admin: AdminRecord, id: string, status: PartnerStatus, ip?: string): Promise<PartnerRecord> {
    const before = await this.get(id);
    const after = await this.td.directory.setStatus(id, status);
    await this.log(admin, "trade_directory.partner_status_changed", id, { company: after.company }, ip, {
      status: { from: before.status, to: status },
    });
    return after;
  }

  async remove(admin: AdminRecord, id: string, ip?: string): Promise<void> {
    const removed = await this.td.directory.remove(id, () => true);
    await this.log(admin, "trade_directory.partner_deleted", id, { company: removed.company, scope: removed.scope }, ip);
  }

  async removeMany(admin: AdminRecord, pool: PoolQuery, ids: string[], ip?: string): Promise<number> {
    const deleted = await this.td.directory.removeMany(pool, ids);
    await this.log(admin, "trade_directory.partner_deleted", null, { count: deleted }, ip);
    return deleted;
  }

  /**
   * The ticked contacts (or everything matching the filter): approve, mark for review, hide /
   * show to clients, restore what clients hid, or delete for good. One write; logged.
   */
  async bulk(admin: AdminRecord, pool: PoolQuery, action: BulkAction | "delete", selection: Selection, ip?: string): Promise<number> {
    const count =
      action === "delete"
        ? await this.td.directory.deleteSelection(pool, selection)
        : await this.td.directory.bulkUpdate(pool, selection, action);
    await this.log(admin, action === "delete" ? "trade_directory.partner_deleted" : "trade_directory.partners_bulk_changed", null, {
      action,
      count,
      ...(selection.ids ? { picked: selection.ids.length } : { filter: selection.filter }),
    }, ip);
    return count;
  }

  /**
   * One page (≤ 1,000) of contacts to export; the console builds the Excel / CSV / PDF. The
   * first page is logged with how many rows the export covers (contacts leave the system).
   */
  async exportPage(admin: AdminRecord, pool: PoolQuery, selection: Selection, limit: number, after?: string, ip?: string) {
    if (!after) {
      const count = await this.td.directory.countSelection(pool, selection);
      await this.log(admin, "trade_directory.partners_exported", null, {
        count,
        ...(selection.ids ? { picked: selection.ids.length } : { filter: selection.filter }),
      }, ip);
    }
    return this.td.directory.exportPage(pool, selection, limit, after);
  }

  async startImport(
    admin: AdminRecord,
    pool: Pool,
    input: { kind: "file" | "link"; fileName?: string; url?: string; expectedRows?: number; segment?: Segment; columns?: string[] },
    ip?: string,
  ): Promise<ImportJob> {
    const job = await this.td.imports.start({
      pool,
      creator: AdminTradeDirectoryService.creator(admin),
      kind: input.kind,
      fileName: input.fileName ?? null,
      url: input.url ?? null,
      expectedRows: input.expectedRows ?? null,
      defaultSegment: input.segment,
      columns: input.columns ?? null,
    });
    await this.log(admin, "trade_directory.import_started", job.id, { pool, kind: input.kind, fileName: input.fileName, url: input.url }, ip);
    return job;
  }

  importRows(importId: string, batch: { headers: string[]; rows: unknown[][]; last: boolean }) {
    return this.td.imports.addRows(importId, (job) => job.createdBy.kind === "admin", batch);
  }

  getImport(importId: string) {
    return this.td.imports.get(importId, () => true);
  }

  cancelImport(importId: string) {
    return this.td.imports.cancel(importId, () => true);
  }

  listImports() {
    return this.td.imports.list({ scope: "any" }, 30);
  }

  async access(status?: AccessStatus): Promise<{ items: AccessRecord[]; pending: number }> {
    const [items, pending] = await Promise.all([this.td.directory.listAccess(status, 500), this.td.directory.pendingAccess()]);
    return { items, pending };
  }

  /** one client's access (also for a client that never asked: status "none") */
  async accessOf(ndid: string) {
    const record = await this.td.directory.accessOf(ndid);
    if (record.hotelName) return record;
    const { hotelName } = await this.td.hotels(ndid).catch(() => ({ hotelName: null }));
    return { ...record, hotelName };
  }

  /**
   * Approve / reject / revoke. Staff may approve a client that never asked (its POC or manager
   * asked by phone): the row is created then, with the hotel's name and staff's note.
   */
  async decideAccess(
    admin: AdminRecord,
    ndid: string,
    status: "approved" | "rejected" | "revoked",
    ip?: string,
    segments?: Segment[] | null,
    note?: string | null,
  ) {
    const { hotelName } = await this.td.hotels(ndid).catch(() => ({ hotelName: null }));
    const { before, after } = await this.td.directory.decideAccess(ndid, status, admin.email, hotelName, segments, note);
    this.td.directory.invalidate();
    await this.log(admin, "trade_directory.access_decided", ndid, { hotelName: after.hotelName, categories: after.segments ?? "all", ...(note ? { note } : {}), ...(before === "none" ? { withoutRequest: true } : {}) }, ip, {
      access: { from: before, to: status },
    });
    return after;
  }

  /** the same decision for many clients (console checkboxes); one activity line per client */
  async decideAccessMany(admin: AdminRecord, ndids: string[], status: "approved" | "rejected" | "revoked", ip?: string) {
    const changed = await this.td.directory.decideAccessMany([...new Set(ndids)], status, admin.email);
    this.td.directory.invalidate();
    for (const c of changed)
      await this.log(admin, "trade_directory.access_decided", c.ndid, { hotelName: c.hotelName, bulk: true }, ip, {
        access: { from: c.before, to: status },
      });
    return { changed: changed.length, skipped: ndids.length - changed.length };
  }

  /** which categories of the directory a client may use (null = every category) */
  async setAccessCategories(admin: AdminRecord, ndid: string, segments: Segment[] | null, ip?: string) {
    const { before, after } = await this.td.directory.setAccessSegments(ndid, segments);
    await this.log(admin, "trade_directory.access_categories_changed", ndid, { hotelName: after.hotelName }, ip, {
      categories: { from: before ?? "all", to: after.segments ?? "all" },
    });
    return after;
  }

  outreach(ndid?: string) {
    return this.td.outreach.list(ndid, 100);
  }

  async cancelOutreach(admin: AdminRecord, id: string, ip?: string) {
    const campaign = await this.td.outreach.cancel(id, null);
    await this.log(admin, "trade_directory.outreach_cancelled", campaign.ndid, { campaignId: id, refunded: campaign.creditsRefunded }, ip);
    return campaign;
  }

  private log(
    admin: AdminRecord,
    action: Parameters<AdminAuditService["record"]>[0]["action"],
    targetId: string | null,
    details: Record<string, unknown>,
    ip?: string,
    changes?: Record<string, { from: unknown; to: unknown }>,
  ) {
    return this.audit.record({
      action,
      actorId: admin.id,
      actorEmail: admin.email,
      targetId,
      ...(changes ? { changes } : {}),
      details,
      ip: ip ?? null,
    });
  }
}
