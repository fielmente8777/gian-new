import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { AppUsageQuery } from "../dtos/admin-app-usage.dto.js";
import type { AdminAppUsageService } from "../services/admin-app-usage.service.js";

export class AdminAppUsageController extends BaseController {
  constructor(private readonly usage: AdminAppUsageService) {
    super();
  }

  async view(req: Request, res: Response): Promise<void> {
    const { days } = req.validated?.query as AppUsageQuery;
    this.ok(res, await this.usage.usage(days));
  }

  async live(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.usage.live());
  }
}
