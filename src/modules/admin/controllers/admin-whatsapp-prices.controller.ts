import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { PriceUsageQuery, SavePricesBody } from "../dtos/admin-whatsapp-prices.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminWhatsappPricesService } from "../services/admin-whatsapp-prices.service.js";

/** India's month now, "YYYY-MM" (gian's usage rows are grouped by it) */
const thisMonth = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7);

export class AdminWhatsappPricesController extends BaseController {
  constructor(private readonly prices: AdminWhatsappPricesService) {
    super();
  }

  async get(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.prices.view());
  }

  async save(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.prices.save(AdminAuthenticateMiddleware.of(req), req.body as SavePricesBody, req.ip));
  }

  async usage(req: Request, res: Response): Promise<void> {
    const { month } = (req.validated?.query ?? {}) as PriceUsageQuery;
    this.ok(res, await this.prices.usage(AdminAuthenticateMiddleware.of(req), month ?? thisMonth()));
  }
}
