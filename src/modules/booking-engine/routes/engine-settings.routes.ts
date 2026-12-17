import type { Request } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { EngineSettingsController } from "../controllers/engine-settings.controller.js";
import { KeysChangeBodyDto, KeysCodeBodyDto, KeysRevealBodyDto, SettingsBodyDto, SettingsQueryDto } from "../dtos/engine-settings.dto.js";

/**
 * /api/v1/booking-engine/settings: what the hotel's booking engine offers and shows (payments,
 * tax, times, rules, look, map, policies, promo codes, add-ons). Eazotel staff change the same
 * settings from the admin console (/admin/clients/:ndid/booking-engine/:hid).
 */
export class EngineSettingsRoutes extends BaseRoutes {
  constructor(c: EngineSettingsController, auth: AuthenticateMiddleware) {
    super("/booking-engine", { tag: "Booking engine settings" });
    // the account owner always (some owners' scopes lack the key)
    const bookingEngine = auth.require("bookingEngine", { hid: (req: Request) => String((req.body as { hid?: unknown })?.hid ?? ""), owner: true });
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
      bookingEngine,
      c.update,
    );

    // The Payment Gateway page: the Razorpay keys, behind a code emailed to the person signed in.
    this.post(
      "/payment-keys/code",
      {
        summary: "Email a 6-digit code to see (view) or replace (change) the Razorpay keys",
        description: "The code goes to the email of the person signed in. One email per 30 s, 5 an hour; it works 10 minutes.",
        body: KeysCodeBodyDto,
        errors: { 403: "PERMISSION_DENIED", 404: "PROPERTY_NOT_FOUND", 422: "INVALID_SETTINGS", 429: "TOO_SOON", 503: "EMAIL_UNAVAILABLE" },
      },
      bookingEngine,
      c.keysCode,
    );
    this.post(
      "/payment-keys/reveal",
      {
        summary: "The saved Razorpay Key ID and Key Secret, with the view code",
        body: KeysRevealBodyDto,
        errors: { 401: "INVALID_CODE", 403: "PERMISSION_DENIED", 409: "OTP_REQUIRED" },
      },
      bookingEngine,
      c.keysReveal,
    );
    this.put(
      "/payment-keys",
      {
        summary: "Replace the Razorpay keys, with the change code",
        description: "Also written to nexon's BookingEngineData (Details.Gateway), so the old engine uses the same keys. Answers the new settings.",
        body: KeysChangeBodyDto,
        errors: { 401: "INVALID_CODE", 403: "PERMISSION_DENIED", 409: "OTP_REQUIRED", 422: "INVALID_SETTINGS" },
      },
      bookingEngine,
      c.keysChange,
    );
  }
}
