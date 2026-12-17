import type { Request, Response } from "express";

import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { HolidayPackageInput, MealPlanInput } from "../domain/nexon-packages.js";
import type { PackageKind } from "../repositories/desk.repository.js";
import type { BookingDeskService, BookingListQuery, CalendarChange, HotelBookingInput } from "../services/booking-desk.service.js";

/** Bookings hold guests' details: the booking engine, reservation desk or front desk may read them. */
const BOOKING_READERS = ["bookingEngine", "reservationDesk", "frontDesk"];
/** Recording a booking: those, or whoever works the leads (Convert to booking). */
const BOOKING_WRITERS = [...BOOKING_READERS, "enquiriesManagement", "leadgenform"];
/** Razorpay payments: the payment gateway page or the booking engine. */
const PAYMENT_READERS = ["gatewayManager", "bookingEngine"];

/** /api/v1/booking-desk: the hotel dashboard's prices, inventory, packages, bookings and payments. HTTP only. */
export class BookingDeskController extends BaseController {
  constructor(private readonly desk: BookingDeskService) {
    super();
  }

  /** the person shown in the logs: a staff member who switched into the account is named as staff */
  private static by(ctx: AuthContext): string {
    return ctx.actor ? `staff:${ctx.actor.email ?? ctx.actor.sub}` : ctx.email;
  }

  private static open(ctx: AuthContext, hid: string): void {
    if (!ctx.canOpenProperty(hid)) throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
  }

  private static anyOf(ctx: AuthContext, hid: string, permissions: string[]): void {
    BookingDeskController.open(ctx, hid);
    // the account owner always, as nexon (some owners' scopes lack the keys)
    if (!ctx.isAdmin && !permissions.some((p) => ctx.can(p, hid))) throw new ForbiddenError(`Missing permission: ${permissions.join(" or ")}`, { code: "PERMISSION_DENIED" });
  }

  private static kind(req: Request): PackageKind {
    return req.path.includes("/meal-plans") ? "meal" : "holiday";
  }

  async calendar(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, from, days } = req.validated?.query as { hid: string; from?: string; days: number };
    BookingDeskController.open(ctx, hid);
    this.ok(res, await this.desk.calendar(ctx.ndid, hid, from, days));
  }

  async setPrices(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, changes } = req.body as { hid: string; changes: CalendarChange[] };
    this.ok(res, await this.desk.setPrices(ctx.ndid, hid, changes, BookingDeskController.by(ctx)));
  }

  async setInventory(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, changes } = req.body as { hid: string; changes: CalendarChange[] };
    this.ok(res, await this.desk.setInventory(ctx.ndid, hid, changes, BookingDeskController.by(ctx)));
  }

  async bookings(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, ...query } = req.validated?.query as BookingListQuery & { hid: string };
    BookingDeskController.anyOf(ctx, hid, BOOKING_READERS);
    const { items, ...page } = await this.desk.bookings(ctx.ndid, hid, query);
    this.ok(res, items, page);
  }

  async createBooking(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, ...input } = req.body as HotelBookingInput & { hid: string };
    BookingDeskController.anyOf(ctx, hid, BOOKING_WRITERS);
    this.created(res, await this.desk.createBooking(ctx.ndid, hid, input, ctx.actor ? (ctx.actor.email ?? ctx.email) : ctx.email));
  }

  async booking(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid } = req.validated?.query as { hid: string };
    const { ref } = req.validated?.params as { ref: string };
    BookingDeskController.anyOf(ctx, hid, BOOKING_READERS);
    this.ok(res, await this.desk.booking(ctx.ndid, hid, ref));
  }

  async packages(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid } = req.validated?.query as { hid: string };
    BookingDeskController.open(ctx, hid);
    this.ok(res, await this.desk.packages(BookingDeskController.kind(req), ctx.ndid, hid));
  }

  async createPackage(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, ...input } = req.body as (MealPlanInput | HolidayPackageInput) & { hid: string };
    this.created(res, await this.desk.createPackage(BookingDeskController.kind(req), ctx.ndid, hid, input, BookingDeskController.by(ctx)));
  }

  async updatePackage(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, ...input } = req.body as (MealPlanInput | HolidayPackageInput) & { hid: string };
    const { id } = req.validated?.params as { id: string };
    this.ok(res, await this.desk.updatePackage(BookingDeskController.kind(req), ctx.ndid, hid, id, input, BookingDeskController.by(ctx)));
  }

  async deletePackage(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid } = req.validated?.query as { hid: string };
    const { id } = req.validated?.params as { id: string };
    await this.desk.deletePackage(BookingDeskController.kind(req), ctx.ndid, hid, id, BookingDeskController.by(ctx));
    this.noContent(res);
  }

  async payments(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid, skip, count } = req.validated?.query as { hid: string; skip: number; count: number };
    BookingDeskController.anyOf(ctx, hid, PAYMENT_READERS);
    const { items, ...page } = await this.desk.payments(ctx.ndid, hid, skip, count);
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, items, { ...page, skip });
  }

  async payment(req: Request, res: Response): Promise<void> {
    const ctx = AuthContext.of(req);
    const { hid } = req.validated?.query as { hid: string };
    const { id } = req.validated?.params as { id: string };
    BookingDeskController.anyOf(ctx, hid, PAYMENT_READERS);
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, await this.desk.payment(ctx.ndid, hid, id));
  }
}
