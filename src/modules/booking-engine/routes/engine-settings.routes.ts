import type { Request } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { EngineSettingsController } from "../controllers/engine-settings.controller.js";
import { SettingsBodyDto, SettingsQueryDto } from "../dtos/engine-settings.dto.js";

/**
 * /api/v1/booking-engine/settings: what the hotel's booking engine offers and shows (payments,
 * tax, times, rules, look, map, policies, promo codes, add-ons). Eazotel staff change the same
 * settings from the admin console (/admin/clients/:ndid/booking-engine/:hid).
 */
export class EngineSettingsRoutes extends BaseRoutes {
  constructor(c: EngineSettingsController, auth: AuthenticateMiddleware) {
    super("/booking-engine", { tag: "Booking engine settings" });
    this.get(
      "/settings",
      {
        summary: "The property's booking engine settings",
        description: "The Razorpay Key Secret is never sent: `hasRazorpaySecret` says whether one is saved.",
        query: SettingsQueryDto,
        errors: { 403: "PROPERTY_ACCESS_DENIED", 404: "PROPERTY_NOT_FOUND" },
      },
      auth.require(),
      c.view,
    );
    this.patch(
      "/settings",
      {
        summary: "Change booking engine settings (only the fields sent)",
        description:
          "Payment switches, tax, Razorpay keys, colour, banner, map and policies are also written to nexon's " +
          "BookingEngineData, so the old engine shows the same. Needs Booking engine access to the property.",
        body: SettingsBodyDto,
        errors: { 403: "PERMISSION_DENIED", 404: "PROPERTY_NOT_FOUND", 422: "INVALID_SETTINGS" },
      },
      auth.require("bookingEngine", { hid: (req: Request) => String((req.body as { hid?: unknown })?.hid ?? "") }),
      c.update,
    );
  }
}
