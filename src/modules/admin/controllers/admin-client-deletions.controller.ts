import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import {
  DeletionListResponseDto,
  type DeletionListQuery,
  type DeletionParams,
  type PurgeArchiveBody,
} from "../dtos/admin-client-deletions.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminClientDeletionsService } from "../services/admin-client-deletions.service.js";

/** /api/v1/admin/client-deletions: a deleted client's leftovers and its archive. */
export class AdminClientDeletionsController extends BaseController {
  constructor(private readonly deletions: AdminClientDeletionsService) {
    super();
  }

  async list(req: Request, res: Response): Promise<void> {
    const { status } = req.validated?.query as DeletionListQuery;
    this.ok(res, DeletionListResponseDto.list(await this.deletions.list(status)));
  }

  async leftovers(req: Request, res: Response): Promise<void> {
    const { deletionId } = req.validated?.params as DeletionParams;
    this.ok(res, await this.deletions.leftovers(deletionId));
  }

  async purgeArchive(req: Request, res: Response): Promise<void> {
    const { deletionId } = req.validated?.params as DeletionParams;
    const { confirmName } = req.body as PurgeArchiveBody;
    this.ok(res, await this.deletions.purgeArchive(AdminAuthenticateMiddleware.of(req), deletionId, confirmName, req.ip));
  }
}
