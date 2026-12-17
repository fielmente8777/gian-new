import { BaseRoutes } from "../../../shared/http/base-routes.js";
import { BaseDto } from "../../../shared/http/base-dto.js";
import { settingsPatchSchema } from "../../booking-engine/index.js";
import type { AdminBookingEngineController } from "../controllers/admin-booking-engine.controller.js";
import { ClientPropertyParamsDto } from "../dtos/admin-clients.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

class EngineSettingsPatchDto extends BaseDto {
  static override readonly schema = settingsPatchSchema;
}

/**
 * /api/v1/admin/clients/:ndid/booking-engine/:hid: the same booking engine settings the hotel
 * edits in its dashboard (Booking engine → Settings).
 */
export class AdminBookingEngineRoutes extends BaseRoutes {
  constructor(c: AdminBookingEngineController, auth: AdminAuthenticateMiddleware) {
    super("/admin/clients", { tag: "Admin clients" });
    this.get(
      "/:ndid/booking-engine/:hid",
      {
        summary: "A property's booking engine settings",
        description: "Payments, tax, times, rules, look, map, policies, promo codes and add-ons. The Razorpay secret is never sent.",
        params: ClientPropertyParamsDto,
        errors: { 404: "CLIENT_NOT_FOUND, PROPERTY_NOT_FOUND" },
      },
      auth.require("clients.view"),
      c.view,
    );
    this.patch(
      "/:ndid/booking-engine/:hid",
      {
        summary: "Change a property's booking engine settings (only the fields sent)",
        description: "Same checks as the hotel dashboard. Logged by field (the secret only as changed).",
        params: ClientPropertyParamsDto,
        body: EngineSettingsPatchDto,
        errors: { 404: "CLIENT_NOT_FOUND, PROPERTY_NOT_FOUND", 422: "INVALID_SETTINGS" },
      },
      auth.require("clients.edit"),
      c.update,
    );
  }
}
