import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type {
  AccessBulkDecisionBody,
  AccessDecisionBody,
  AccessSegmentsBody,
  AnalyzeImportBody,
  CategoryParams,
  CreateCategoryBody,
  UpdateCategoryBody,
  AccessListQuery,
  AccessParams,
  AdminBulkBody,
  AdminExportBody,
  AdminListQuery,
  AdminPoolQuery,
  BulkDeleteBody,
  ImportParams,
  ImportRowsBody,
  MergePartnerBody,
  OutreachListQuery,
  OutreachParams,
  PartnerBody,
  PartnerParams,
  PartnerStatusBody,
  StartImportBody,
} from "../../trade-directory/index.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import { AdminTradeDirectoryService as Svc } from "../services/admin-trade-directory.service.js";

/** /api/v1/admin/trade-directory: the console's Trade Directory screen (contacts shown in full). */
export class AdminTradeDirectoryController extends BaseController {
  constructor(private readonly td: Svc) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    const { pool, ndid, limit, after, ...filter } = req.validated?.query as AdminListQuery;
    this.ok(res, await this.td.list(Svc.poolQuery(pool, ndid), filter, limit, after));
  }

  async facets(req: Request, res: Response): Promise<void> {
    const { pool, ndid } = req.validated?.query as AdminPoolQuery;
    this.ok(res, await this.td.facets(Svc.poolQuery(pool, ndid)));
  }

  async get(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    this.ok(res, await this.td.get(id));
  }

  async add(req: Request, res: Response): Promise<void> {
    const { pool, ndid } = (req.validated?.query ?? {}) as AdminPoolQuery;
    const body = req.body as PartnerBody;
    this.created(res, await this.td.add(AdminAuthenticateMiddleware.of(req), Svc.writePool(pool, ndid), body, body.segment, req.ip));
  }

  async edit(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    this.ok(res, await this.td.edit(AdminAuthenticateMiddleware.of(req), id, req.body as PartnerBody, req.ip));
  }

  async related(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    this.ok(res, await this.td.related(id));
  }

  async merge(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    const { intoId } = req.body as MergePartnerBody;
    this.ok(res, await this.td.merge(AdminAuthenticateMiddleware.of(req), id, intoId, req.ip));
  }

  async setStatus(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    const { status } = req.body as PartnerStatusBody;
    this.ok(res, await this.td.setStatus(AdminAuthenticateMiddleware.of(req), id, status, req.ip));
  }

  async remove(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as PartnerParams;
    await this.td.remove(AdminAuthenticateMiddleware.of(req), id, req.ip);
    this.noContent(res);
  }

  async removeMany(req: Request, res: Response): Promise<void> {
    const { pool, ndid } = (req.validated?.query ?? {}) as AdminPoolQuery;
    const { ids } = req.body as BulkDeleteBody;
    const deleted = await this.td.removeMany(AdminAuthenticateMiddleware.of(req), Svc.poolQuery(pool, ndid), ids, req.ip);
    this.ok(res, { deleted });
  }

  async bulk(req: Request, res: Response): Promise<void> {
    const { pool, ndid } = (req.validated?.query ?? {}) as AdminPoolQuery;
    const { action, ids, filter } = req.body as AdminBulkBody;
    const count = await this.td.bulk(AdminAuthenticateMiddleware.of(req), Svc.poolQuery(pool, ndid), action, { ids, filter }, req.ip);
    this.ok(res, { action, count });
  }

  async exportPage(req: Request, res: Response): Promise<void> {
    const { pool, ndid } = (req.validated?.query ?? {}) as AdminPoolQuery;
    const { ids, filter, after, limit } = req.body as AdminExportBody;
    this.ok(res, await this.td.exportPage(AdminAuthenticateMiddleware.of(req), Svc.poolQuery(pool, ndid), { ids, filter }, limit, after, req.ip));
  }

  async categories(_req: Request, res: Response): Promise<void> {
    this.ok(res, this.td.categories());
  }

  async createCategory(req: Request, res: Response): Promise<void> {
    this.created(res, await this.td.createCategory(AdminAuthenticateMiddleware.of(req), req.body as CreateCategoryBody, req.ip));
  }

  async updateCategory(req: Request, res: Response): Promise<void> {
    const { key } = req.validated?.params as CategoryParams;
    this.ok(res, await this.td.updateCategory(AdminAuthenticateMiddleware.of(req), key, req.body as UpdateCategoryBody, req.ip));
  }

  async analyzeImport(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.td.analyzeImport(req.body as AnalyzeImportBody));
  }

  async startImport(req: Request, res: Response): Promise<void> {
    const { pool, ndid } = (req.validated?.query ?? {}) as AdminPoolQuery;
    const body = req.body as StartImportBody;
    this.created(res, await this.td.startImport(AdminAuthenticateMiddleware.of(req), Svc.writePool(pool, ndid), body, req.ip));
  }

  async importRows(req: Request, res: Response): Promise<void> {
    const { importId } = req.validated?.params as ImportParams;
    this.ok(res, await this.td.importRows(importId, req.body as ImportRowsBody));
  }

  async getImport(req: Request, res: Response): Promise<void> {
    const { importId } = req.validated?.params as ImportParams;
    this.ok(res, await this.td.getImport(importId));
  }

  async cancelImport(req: Request, res: Response): Promise<void> {
    const { importId } = req.validated?.params as ImportParams;
    this.ok(res, await this.td.cancelImport(importId));
  }

  async listImports(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.td.listImports());
  }

  async access(req: Request, res: Response): Promise<void> {
    const { status } = (req.validated?.query ?? {}) as AccessListQuery;
    this.ok(res, await this.td.access(status));
  }

  async decideAccess(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as AccessParams;
    const { status, segments, note } = req.body as AccessDecisionBody;
    this.ok(res, await this.td.decideAccess(AdminAuthenticateMiddleware.of(req), ndid, status, req.ip, segments, note));
  }

  async accessOf(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as AccessParams;
    this.ok(res, await this.td.accessOf(ndid));
  }

  async decideAccessMany(req: Request, res: Response): Promise<void> {
    const { ndids, status } = req.body as AccessBulkDecisionBody;
    this.ok(res, await this.td.decideAccessMany(AdminAuthenticateMiddleware.of(req), ndids, status, req.ip));
  }

  async setAccessCategories(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as AccessParams;
    const { segments } = req.body as AccessSegmentsBody;
    this.ok(res, await this.td.setAccessCategories(AdminAuthenticateMiddleware.of(req), ndid, segments, req.ip));
  }

  async outreach(req: Request, res: Response): Promise<void> {
    const { ndid } = (req.validated?.query ?? {}) as OutreachListQuery;
    this.ok(res, await this.td.outreach(ndid));
  }

  async cancelOutreach(req: Request, res: Response): Promise<void> {
    const { campaignId } = req.validated?.params as OutreachParams;
    this.ok(res, await this.td.cancelOutreach(AdminAuthenticateMiddleware.of(req), campaignId, req.ip));
  }
}
