import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { LeadListQueryInput } from "../dtos/leads.dto.js";
import type { LeadsService } from "../services/leads.service.js";

/** /api/v1/leads. HTTP only. */
export class LeadsController extends BaseController {
  constructor(private readonly leads: LeadsService) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    const q = req.validated?.query as LeadListQueryInput;
    this.ok(
      res,
      await this.leads.list(AuthContext.of(req), {
        hid: q.hid,
        pageNumber: q.page,
        limit: q.limit,
        search: q.search,
        from: q.from,
        to: q.to,
        page: q.source,
        stages: q.stages,
        sources: q.sources,
        hasNotes: q.notes === undefined ? undefined : q.notes === "true",
        assignees: q.assignees,
        convertedBy: q.convertedBy,
      }),
    );
  }
}
