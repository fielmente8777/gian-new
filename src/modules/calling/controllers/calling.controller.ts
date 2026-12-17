import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { BalanceAlertService } from "../services/balance-alert.service.js";

/** /api/v1/calling: Exotel calling. HTTP only. */
export class CallingController extends BaseController {
  constructor(private readonly alerts: BalanceAlertService) {
    super();
  }

  async balanceAlert(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    this.ok(res, await this.alerts.alertFor(ctx.ndid, ctx.email));
  }
}
