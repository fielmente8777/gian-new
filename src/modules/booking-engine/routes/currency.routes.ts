import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { CurrencyController } from "../controllers/currency.controller.js";

/** /api/v1/public/booking/currency-rates: what the engine's "show prices in" menu converts with. */
export class CurrencyRoutes extends BaseRoutes {
  constructor(c: CurrencyController) {
    super("/public", { tag: "Booking engine (public)" });
    this.get(
      "/booking/currency-rates",
      {
        summary: "Exchange rates from 1 INR, for showing prices in another currency",
        description: "Display only: the engine always charges in INR. Refreshed every 12 hours; `live: false` means fixed fallback rates.",
      },
      c.rates,
    );
  }
}
