import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { SaveEmailChecksBody } from "../dtos/admin-email-checks.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminEmailChecksService } from "../services/admin-email-checks.service.js";

/** The paid "Check mailboxes" of gian: on / off, daily limits, what it cost. */
export class AdminEmailChecksController extends BaseController {
  constructor(private readonly emailChecks: AdminEmailChecksService) {
    super();
  }

  async view(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.emailChecks.view());
  }

  async save(req: Request, res: Response): Promise<void> {
    const body = req.body as SaveEmailChecksBody;
    this.ok(res, await this.emailChecks.save(AdminAuthenticateMiddleware.of(req), body, req.ip));
  }
}
