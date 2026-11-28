import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import {
  AuditResponseDto,
  type AdminAuditEntryParams,
  type AdminAuditQueryParams,
} from "../dtos/admin-audit.dto.js";
import type { AdminAuditDetailService } from "../services/admin-audit-detail.service.js";
import type { AdminAuditService } from "../services/admin-audit.service.js";

/** /api/v1/admin/audit-log: the activity screen of the admin console. */
export class AdminAuditController extends BaseController {
  constructor(
    private readonly audit: AdminAuditService,
    private readonly details: AdminAuditDetailService,
  ) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    const query = req.validated?.query as AdminAuditQueryParams;
    this.ok(res, AuditResponseDto.page(await this.audit.list(query)));
  }

  /** One line with the client behind it (properties / hids, deletion), for the detail popup. */
  async get(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as AdminAuditEntryParams;
    this.ok(res, AuditResponseDto.detail(await this.details.get(id)));
  }
}
