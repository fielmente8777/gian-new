import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import {
  AuditResponseDto,
  type AdminAuditEntryParams,
  type AdminAuditQueryParams,
} from "../dtos/admin-audit.dto.js";
import type { AdminAuditDetailService } from "../services/admin-audit-detail.service.js";
import { AuditEntryNotFoundError } from "../errors/admin.errors.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminAuditService } from "../services/admin-audit.service.js";
import type { AdminTeamService } from "../services/admin-team.service.js";

/** /api/v1/admin/audit-log: the activity screen of the admin console. */
export class AdminAuditController extends BaseController {
  constructor(
    private readonly audit: AdminAuditService,
    private readonly details: AdminAuditDetailService,
    /** Says whose lines stay hidden: the tech team's, from everyone who isn't tech. */
    private readonly team: Pick<AdminTeamService, "hiddenEmails">,
  ) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    const query = req.validated?.query as AdminAuditQueryParams;
    const hideEmails = await this.team.hiddenEmails(AdminAuthenticateMiddleware.of(req));
    this.ok(res, AuditResponseDto.page(await this.audit.list({ ...query, hideEmails })));
  }

  /** One line with the client behind it (properties / hids, deletion), for the detail popup. */
  async get(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as AdminAuditEntryParams;
    const detail = await this.details.get(id);
    const hidden = await this.team.hiddenEmails(AdminAuthenticateMiddleware.of(req));
    const { actorEmail, targetEmail } = detail.entry;
    if (hidden.some((e) => e === actorEmail || e === targetEmail)) throw new AuditEntryNotFoundError();
    this.ok(res, AuditResponseDto.detail(detail));
  }
}
