import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminWhatsappPricesController } from "../controllers/admin-whatsapp-prices.controller.js";
import { PriceUsageQueryDto, priceSheetSchema, priceUsageSchema, SavePricesDto } from "../dtos/admin-whatsapp-prices.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/whatsapp-prices/*: what hotels pay per WhatsApp message and Meta's cost.
 *   clients.view (base):        the price sheet and a month's charges against Meta's cost
 *   whatsapp.wallet (advanced): change the prices
 * gian reads the sheet with a one-minute cache: a new price applies to messages sent after it.
 */
export class AdminWhatsappPricesRoutes extends BaseRoutes {
  constructor(c: AdminWhatsappPricesController, auth: AdminAuthenticateMiddleware) {
    super("/admin/whatsapp-prices", { tag: "Admin WhatsApp prices" });

    this.get(
      "/",
      { summary: "The price per WhatsApp message by type, Meta's cost and the margin", response: { schema: priceSheetSchema } },
      auth.require("clients.view"),
      c.get,
    );
    this.put(
      "/",
      {
        summary: "Change the price per message (and Meta's cost when Meta changes it)",
        description:
          "Types left out keep their price. Logged as whatsapp.prices_changed with every value before and after. " +
          "Messages already sent keep the price they were charged.",
        body: SavePricesDto,
        response: { schema: priceSheetSchema },
      },
      auth.require("whatsapp.wallet"),
      c.save,
    );
    this.get(
      "/usage",
      {
        summary: "One month's WhatsApp charges per client against Meta's cost",
        description: "Billable messages that were not refunded (failed ones are refunded). Admins with assigned properties see only theirs.",
        query: PriceUsageQueryDto,
        response: { schema: priceUsageSchema },
      },
      auth.require("clients.view"),
      c.usage,
    );
  }
}
