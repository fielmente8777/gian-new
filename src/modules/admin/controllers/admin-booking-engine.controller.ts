import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { EngineSettingsPatch } from "../../booking-engine/index.js";
import type { ClientPropertyParams } from "../dtos/admin-clients.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminBookingEngineService } from "../services/admin-booking-engine.service.js";

/** A client property's booking engine settings. HTTP only. */
export class AdminBookingEngineController extends BaseController {
  constructor(private readonly engine: AdminBookingEngineService) {
    super();
  }

  async view(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.params as ClientPropertyParams;
    this.ok(res, await this.engine.view(AdminAuthenticateMiddleware.of(req), ndid, hid));
  }

  async update(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.params as ClientPropertyParams;
    this.ok(res, await this.engine.update(AdminAuthenticateMiddleware.of(req), ndid, hid, req.body as EngineSettingsPatch, req.ip));
  }
}
