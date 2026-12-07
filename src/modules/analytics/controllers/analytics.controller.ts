import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { AnalyticsQuery } from "../dtos/analytics.dto.js";
import type { AnalyticsService } from "../services/analytics.service.js";

/** /api/v1/analytics: the dashboard's numbers. HTTP only. */
export class AnalyticsController extends BaseController {
  constructor(private readonly analytics: AnalyticsService) {
    super();
  }

  async leads(req: Request, res: Response): Promise<void> {
    const { hid, ...window } = req.validated?.query as AnalyticsQuery;
    this.ok(res, await this.analytics.leadStats(AuthContext.of(req), hid, window));
  }

  async calls(req: Request, res: Response): Promise<void> {
    const { hid, ...window } = req.validated?.query as AnalyticsQuery;
    this.ok(res, await this.analytics.callAnalytics(AuthContext.of(req), hid, window));
  }
}
