import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { CurrencyRatesService } from "../services/currency-rates.service.js";

/** GET /api/v1/public/booking/currency-rates: HTTP only. */
export class CurrencyController extends BaseController {
  constructor(private readonly currency: CurrencyRatesService) {
    super();
  }

  async rates(_req: Request, res: Response) {
    res.setHeader("Cache-Control", "public, max-age=3600");
    this.ok(res, await this.currency.rates());
  }
}
