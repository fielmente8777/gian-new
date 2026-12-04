import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type {
  AccessRequestBody,
  BulkDeleteBody,
  ClientListQuery,
  ClientPoolQuery,
  CreateOutreachBody,
  DirectoryEditBody,
  HideContactsBody,
  ImportParams,
  ImportRowsBody,
  OutreachParams,
  OutreachPreviewBody,
  PartnerBody,
  PartnerParams,
  StartImportBody,
  WhatsappContactsQuery,
} from "../dtos/trade-directory.dto.js";
import { DirectoryAccessRequiredError, DirectoryEditOffError } from "../errors/trade-directory.errors.js";
import type { PoolQuery } from "../repositories/partner.repository.js";
import { DirectoryService } from "../services/directory.service.js";
import type { ImportService } from "../services/import.service.js";
import type { HotelLookup, OutreachService } from "../services/outreach.service.js";
import type { CategoryCatalog } from "../services/category-catalog.js";
import { PartnerView } from "../services/partner-view.js";
import { SHARED_POOL, type ChangeMark, type Creator, type ImportJob, type PartnerRecord, type Pool } from "../types/trade-directory.types.js";

/** the hotel user's name, for "edited by" (null when unknown) */
export type UserNameLookup = (userId: string) => Promise<string | null>;

/**
 * /api/v1/trade-directory: the hotel dashboard's Trade Directory page. Always scoped to the
 * signed-in client: "directory" (Eazotel's list, masked, needs approved access) or "mine" (the
 * client's own contacts, in full).
 */
export class TradeDirectoryController extends BaseController {
  constructor(
    private readonly directory: DirectoryService,
    private readonly imports: ImportService,
    private readonly outreach: OutreachService,
    private readonly hotels: HotelLookup,
    private readonly catalog: CategoryCatalog,
    private readonly userName: UserNameLookup = async () => null,
    /** hotels may correct directory contacts (TRADE_DIRECTORY_CLIENT_EDIT, off by default) */
    private readonly clientEdit = false,
  ) {
    super();
  }

  /** the categories with their labels, colours and icons (the screens show these) */
  async categories(_req: Request, res: Response): Promise<void> {
    this.ok(res, this.catalog.list().map(({ key, label, color, icon, sortOrder }) => ({ key, label, color, icon, sortOrder })));
  }

  // ── access ──

  async access(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.directory.accessOf(req.auth!.ndid));
  }

  async requestAccess(req: Request, res: Response): Promise<void> {
    const { note } = req.body as AccessRequestBody;
    const { hotelName } = await this.hotels(req.auth!.ndid);
    this.ok(res, await this.directory.requestAccess(req.auth!.ndid, req.auth!.email, hotelName, note ?? null));
  }

  // ── partners ──

  async list(req: Request, res: Response): Promise<void> {
    const { pool, limit, after, hidden, ...filter } = req.validated?.query as ClientListQuery;
    let query = await this.poolOf(req, pool);
    // "Hidden by me": the directory contacts this client hid, to show them again
    if (hidden && pool === "directory") query = { ...query, viewerNdid: undefined, onlyHiddenBy: req.auth!.ndid };
    const page = await this.directory.list(query, filter, limit, after);
    this.ok(res, { ...page, items: page.items.map((p) => this.view(req, p)) });
  }

  async facets(req: Request, res: Response): Promise<void> {
    const { pool } = req.validated?.query as ClientPoolQuery;
    this.ok(res, await this.directory.facets(await this.poolOf(req, pool)));
  }

  async get(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    const ndid = req.auth!.ndid;
    const limit = await this.directory.sharedLimit(ndid);
    const partner = await this.directory.get(
      id,
      (p) =>
        ((p.scope === "private" && p.ownerNdid === ndid) ||
          (p.scope === "shared" && limit !== null && DirectoryService.inLimit(p, limit) && p.status !== "hidden")) &&
        // a contact it hid can still be opened from "Hidden by me"; one it deleted can't
        !p.hiddenBy.some((h) => h.ndid === ndid && h.action === "delete"),
    );
    this.ok(res, this.view(req, partner));
  }

  async add(req: Request, res: Response): Promise<void> {
    const body = req.body as PartnerBody;
    const { result, partner } = await this.directory.add(this.myPool(req), this.creator(req), body, body.segment);
    this.created(res, { result, partner: PartnerView.own(partner) });
  }

  async edit(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    const partner = await this.directory.edit(id, this.mine(req), req.body as PartnerBody, await this.mark(req));
    this.ok(res, PartnerView.own(partner));
  }

  /** a correction to a contact of Eazotel's directory: live at once, and staff review it */
  async editDirectory(req: Request, res: Response): Promise<void> {
    if (!this.clientEdit) throw new DirectoryEditOffError();
    const { id } = req.validated?.params as PartnerParams;
    const ndid = req.auth!.ndid;
    const limit = await this.directory.sharedLimit(ndid);
    if (!limit) throw new DirectoryAccessRequiredError();
    // a contact outside its categories is "not found" to it, like one it can't see
    await this.directory.get(id, (p) => p.scope !== "shared" || DirectoryService.inLimit(p, limit));
    const partner = await this.directory.clientEdit(id, ndid, true, req.body as DirectoryEditBody, await this.mark(req));
    this.ok(res, this.view(req, partner));
  }

  /**
   * "Delete" on the client's own contacts: only hidden from this client (the row stays, staff
   * see who deleted it and delete it for good).
   */
  async remove(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    await this.directory.get(id, this.mine(req));
    await this.directory.hideFor(req.auth!.ndid, [id], { ...(await this.mark(req)), action: "delete" }, true);
    this.noContent(res);
  }

  async removeMany(req: Request, res: Response): Promise<void> {
    const { ids } = req.body as BulkDeleteBody;
    // one write; only the client's own contacts match
    const deleted = await this.directory.hideFor(req.auth!.ndid, ids, { ...(await this.mark(req)), action: "delete" }, true);
    this.ok(res, { deleted });
  }

  /** "Hide" on Eazotel's directory (or the client's own): this client stops seeing them */
  async hide(req: Request, res: Response): Promise<void> {
    const { ids } = req.body as HideContactsBody;
    this.ok(res, { hidden: await this.directory.hideFor(req.auth!.ndid, ids, { ...(await this.mark(req)), action: "hide" }) });
  }

  async unhide(req: Request, res: Response): Promise<void> {
    const { ids } = req.body as HideContactsBody;
    this.ok(res, { shown: await this.directory.unhideFor(req.auth!.ndid, ids) });
  }

  // ── imports (into the client's own contacts) ──

  async startImport(req: Request, res: Response): Promise<void> {
    const body = req.body as StartImportBody;
    const job = await this.imports.start({
      pool: this.myPool(req),
      creator: this.creator(req),
      kind: body.kind,
      fileName: body.fileName ?? null,
      url: body.url ?? null,
      expectedRows: body.expectedRows ?? null,
      defaultSegment: body.segment,
    });
    this.created(res, TradeDirectoryController.job(job));
  }

  async importRows(req: Request, res: Response): Promise<void> {
    const { importId } = req.validated?.params as ImportParams;
    const job = await this.imports.addRows(importId, this.myImport(req), req.body as ImportRowsBody);
    this.ok(res, TradeDirectoryController.job(job));
  }

  async getImport(req: Request, res: Response): Promise<void> {
    const { importId } = req.validated?.params as ImportParams;
    this.ok(res, TradeDirectoryController.job(await this.imports.get(importId, this.myImport(req))));
  }

  async cancelImport(req: Request, res: Response): Promise<void> {
    const { importId } = req.validated?.params as ImportParams;
    this.ok(res, TradeDirectoryController.job(await this.imports.cancel(importId, this.myImport(req))));
  }

  async listImports(req: Request, res: Response): Promise<void> {
    const jobs = await this.imports.list({ scope: "private", ownerNdid: req.auth!.ndid });
    this.ok(res, jobs.map(TradeDirectoryController.job));
  }

  /** the client's own trade contacts with a mobile, for its WhatsApp campaign (gian sends it) */
  async whatsappContacts(req: Request, res: Response): Promise<void> {
    const { segments } = req.validated?.query as WhatsappContactsQuery;
    const contacts = await this.directory.whatsappContacts(req.auth!.ndid, segments);
    this.ok(res, { count: contacts.length, contacts });
  }

  // ── outreach ──

  async outreachOptions(_req: Request, res: Response): Promise<void> {
    this.ok(res, this.outreach.options());
  }

  async preview(req: Request, res: Response): Promise<void> {
    const { channel, pool, hid, ids, filter } = req.body as OutreachPreviewBody;
    this.ok(res, await this.outreach.preview(await this.poolOf(req, pool), { ids, filter }, channel, { ndid: req.auth!.ndid, hid }));
  }

  async createOutreach(req: Request, res: Response): Promise<void> {
    const { channel, pool, hid, ids, filter, subject, message, html, template, audience } = req.body as CreateOutreachBody;
    const campaign = await this.outreach.create(await this.poolOf(req, pool), req.auth!.ndid, this.creator(req), { ids, filter }, {
      channel,
      subject,
      message,
      html,
      template,
      audience,
    }, hid ?? null);
    this.created(res, campaign);
  }

  async listOutreach(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.outreach.list(req.auth!.ndid));
  }

  async cancelOutreach(req: Request, res: Response): Promise<void> {
    const { campaignId } = req.validated?.params as OutreachParams;
    this.ok(res, await this.outreach.cancel(campaignId, req.auth!.ndid));
  }

  // ── helpers ──

  private creator(req: Request): Creator {
    const a = req.auth!;
    return { kind: "client", id: a.userId, email: a.email, ndid: a.ndid, name: null };
  }

  /** who is changing a contact: the hotel user (or the staff member switched into the account) and the hotel */
  private async mark(req: Request): Promise<Omit<ChangeMark, "at">> {
    const a = req.auth!;
    const [{ hotelName }, name] = await Promise.all([this.hotels(a.ndid), a.actor ? Promise.resolve(null) : this.userName(a.userId).catch(() => null)]);
    return {
      kind: "client",
      id: a.userId,
      email: a.actor?.email ?? a.email,
      ndid: a.ndid,
      name: a.actor ? `Eazotel staff (${a.actor.email})` : name,
      hotelName,
    };
  }

  private myPool(req: Request): Pool {
    return { scope: "private", ownerNdid: req.auth!.ndid };
  }

  private mine(req: Request): (p: PartnerRecord) => boolean {
    const ndid = req.auth!.ndid;
    return (p) => p.scope === "private" && p.ownerNdid === ndid;
  }

  private myImport(req: Request): (job: ImportJob) => boolean {
    const ndid = req.auth!.ndid;
    return (job) => job.pool.scope === "private" && job.pool.ownerNdid === ndid;
  }

  /** a client's list, without what this client hid or deleted for itself */
  private async poolOf(req: Request, pool: "directory" | "mine" | "both"): Promise<PoolQuery> {
    const viewerNdid = req.auth!.ndid;
    if (pool === "mine") return { ...this.myPool(req), includeHidden: false, viewerNdid };
    const limit = await this.directory.sharedLimit(viewerNdid);
    if (!limit) throw new DirectoryAccessRequiredError();
    // staff may limit a client to some categories (e.g. only travel agents)
    const sharedSegments = limit.segments;
    if (pool === "both") return { scope: "any", clientNdid: viewerNdid, includeHidden: false, viewerNdid, sharedSegments };
    return { ...SHARED_POOL, includeHidden: false, viewerNdid, sharedSegments };
  }

  private view(req: Request, p: PartnerRecord) {
    const ndid = req.auth!.ndid;
    const hiddenByMe = p.hiddenFor.includes(ndid);
    return p.scope === "private" && p.ownerNdid === ndid ? { ...PartnerView.own(p), hiddenByMe } : { ...PartnerView.masked(p), hiddenByMe };
  }

  /** an import as the dashboard sees it (who started it stays internal) */
  static job({ createdBy: _c, pool: _p, ...job }: ImportJob) {
    return job;
  }
}
