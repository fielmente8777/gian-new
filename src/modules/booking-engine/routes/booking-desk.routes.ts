import type { Request } from "express";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { BookingDeskController } from "../controllers/booking-desk.controller.js";
import {
  BookingListQueryDto,
  BookingRefParamsDto,
  CalendarQueryDto,
  CreateBookingBodyDto,
  DeskQueryDto,
  HolidayPackageBodyDto,
  InventoryBodyDto,
  MealPlanBodyDto,
  PackageParamsDto,
  PaymentParamsDto,
  PaymentsQueryDto,
  PricesBodyDto,
} from "../dtos/booking-desk.dto.js";

const ACCESS = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED" };

/**
 * /api/v1/booking-desk: the hotel's side of the booking engine. Replaces nexon's dashboard routes
 * (/price/*, /inventory/*, /mpackage/*, /rpackage/*, /booking/bookings and /booking/filter/*,
 * /razorpay/v1/*) over the same collections, so the old and new engines read what is set here.
 */
export class BookingDeskRoutes extends BaseRoutes {
  constructor(c: BookingDeskController, auth: AuthenticateMiddleware) {
    super("/booking-desk", { tag: "Booking desk (prices, inventory, packages, bookings, payments)" });
    const fromBody = { hid: (req: Request) => String((req.body as { hid?: unknown })?.hid ?? "") };
    const fromQuery = { hid: (req: Request) => String(req.query.hid ?? "") };
    // the account owner always (nexon never checked the key; 14 owners' scopes lack it)
    const write = auth.require("bookingEngine", { ...fromBody, owner: true });

    // ---- price and inventory calendar ----
    this.get(
      "/calendar",
      {
        summary: "Prices and rooms left per night, for every room type",
        description: "Read the way the engines read them (nexon rules: weekend format, date prices, base price; inventoryStatus, else every room). `prev` / `next` are the windows before and after.",
        query: CalendarQueryDto,
        errors: ACCESS,
      },
      auth.require(),
      c.calendar,
    );
    this.patch(
      "/prices",
      {
        summary: "Set nightly prices (whole rupees) for dates or a date range",
        description:
          "Only the nights sent change. A room on weekend format leaves it, and its other coming nights keep the price they had (400 days written out), unlike nexon, which dropped them to the base price. Today up to two years ahead; at most 400 nights per room type.",
        body: PricesBodyDto,
        errors: { ...ACCESS, 404: "ROOM_TYPE_NOT_FOUND", 422: "INVALID_CALENDAR" },
      },
      write,
      c.setPrices,
    );
    this.patch(
      "/inventory",
      {
        summary: "Set rooms left per night for dates or a date range",
        description: "0 up to the room type's total. Only the nights sent change, so rooms the engine takes at the same moment are never undone.",
        body: InventoryBodyDto,
        errors: { ...ACCESS, 404: "ROOM_TYPE_NOT_FOUND", 422: "INVALID_CALENDAR" },
      },
      write,
      c.setInventory,
    );

    // ---- bookings ----
    this.get(
      "/bookings",
      {
        summary: "The property's bookings, newest first (paged)",
        description: "Filters: payment status, stay dates (a night in from–to), booking id, room type. Needs Booking engine, Reservation desk or Front desk access.",
        query: BookingListQueryDto,
        errors: ACCESS,
      },
      auth.require(),
      c.bookings,
    );
    this.post(
      "/bookings",
      {
        summary: "Record a booking the hotel took (New booking, or a lead's Convert to booking)",
        description:
          "Saved in the same Bookings shape, numbered like the engine's bookings. The booked rooms come off the room stock for those nights, so the engine can't sell them again; when the stock is already at 0 it is still saved and `inventoryShort` is true. With leadId / guestId the lead (this property only) becomes Converted. No message is sent to the guest. Replaces gian's POST /reservation/create.",
        body: CreateBookingBodyDto,
        response: { status: 201 },
        errors: { ...ACCESS, 404: "ROOM_TYPE_NOT_FOUND", 422: "INVALID_DATES" },
      },
      auth.require(),
      c.createBooking,
    );
    this.get(
      "/bookings/:ref",
      { summary: "One booking", query: DeskQueryDto, params: BookingRefParamsDto, errors: { ...ACCESS, 404: "BOOKING_NOT_FOUND" } },
      auth.require(),
      c.booking,
    );

    // ---- meal plans (nexon Meal_Packages) and holiday packages (nexon Ads_Packages) ----
    for (const [path, body, label] of [
      ["/meal-plans", MealPlanBodyDto, "meal plan"],
      ["/packages", HolidayPackageBodyDto, "holiday package"],
    ] as const) {
      this.get(path, { summary: `The property's ${label}s`, query: DeskQueryDto, errors: ACCESS }, auth.require(), c.packages);
      this.post(path, { summary: `Add a ${label}`, body, errors: { ...ACCESS, 422: "INVALID_PACKAGE" } }, write, c.createPackage);
      this.put(
        `${path}/:id`,
        { summary: `Change a ${label} (every field)`, body, params: PackageParamsDto, errors: { ...ACCESS, 404: "PACKAGE_NOT_FOUND", 422: "INVALID_PACKAGE" } },
        write,
        c.updatePackage,
      );
      this.delete(
        `${path}/:id`,
        { summary: `Delete a ${label}`, query: DeskQueryDto, params: PackageParamsDto, errors: { ...ACCESS, 404: "PACKAGE_NOT_FOUND" } },
        auth.require("bookingEngine", { ...fromQuery, owner: true }),
        c.deletePackage,
      );
    }

    // ---- Razorpay payments (the hotel's own account) ----
    this.get(
      "/payments",
      {
        summary: "Payments in the property's Razorpay account, newest first",
        description: "`meta.connected` is false when no Razorpay keys are saved. Needs Payment gateway or Booking engine access.",
        query: PaymentsQueryDto,
        errors: { ...ACCESS, 502: "GATEWAY_ERROR" },
      },
      auth.require(),
      c.payments,
    );
    this.get(
      "/payments/:id",
      { summary: "A payment (pay_…) or an order (order_…) in the property's Razorpay account", query: DeskQueryDto, params: PaymentParamsDto, errors: { ...ACCESS, 502: "GATEWAY_ERROR" } },
      auth.require(),
      c.payment,
    );
  }
}
