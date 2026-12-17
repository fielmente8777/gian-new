import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { CreateBookingRequest, EnquiryRequest, QuoteRequest } from "../types/engine.types.js";
import type { GuestService } from "../services/guest.service.js";
import type { HotelCatalogService } from "../services/hotel-catalog.service.js";
import type { InvoiceFile } from "../services/booking-invoice.service.js";
import type { BookingService } from "../services/booking.service.js";
import type { StayService } from "../services/stay.service.js";

type Q = Record<string, string>;
const query = (req: Request) => (req.validated?.query ?? {}) as Q;
const params = (req: Request) => (req.validated?.params ?? {}) as Q;

/** /api/v1/public/booking*, /bookings*, /guest*: the booking engine, no staff sign-in. HTTP only. */
export class EngineController extends BaseController {
  constructor(
    private readonly catalog: HotelCatalogService,
    private readonly stays: StayService,
    private readonly bookings: BookingService,
    private readonly guests: GuestService,
  ) {
    super();
  }

  async property(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    const ctx = await this.catalog.load(ndid!, hid!);
    res.setHeader("Cache-Control", "public, max-age=60");
    this.ok(res, ctx.property);
  }

  async hotels(req: Request, res: Response) {
    res.setHeader("Cache-Control", "public, max-age=120");
    this.ok(res, { hotels: await this.catalog.search(query(req).q ?? "") });
  }

  async locations(req: Request, res: Response) {
    res.setHeader("Cache-Control", "public, max-age=300");
    this.ok(res, { locations: await this.catalog.locations(query(req).ndid!) });
  }

  async extras(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    this.ok(res, { extras: await this.stays.extras(ndid!, hid!) });
  }

  async calendar(req: Request, res: Response) {
    const { ndid, hid, from, to } = query(req);
    this.ok(res, { days: await this.stays.calendar(ndid!, hid!, from!, to!) });
  }

  async availability(req: Request, res: Response) {
    const { ndid, hid, checkIn, checkOut, rooms } = query(req);
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, await this.stays.availability(ndid!, hid!, checkIn!, checkOut!, rooms!));
  }

  async quote(req: Request, res: Response) {
    this.ok(res, await this.stays.quote(query(req).ndid!, req.body as QuoteRequest));
  }

  async enquiry(req: Request, res: Response) {
    this.created(res, await this.guests.enquiry(query(req).ndid!, req.body as EnquiryRequest));
  }

  async createBooking(req: Request, res: Response) {
    const key = req.header("idempotency-key") ?? null;
    this.created(res, await this.bookings.create(query(req).ndid!, req.body as CreateBookingRequest, key));
  }

  async booking(req: Request, res: Response) {
    const { ndid, token } = query(req);
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, await this.bookings.byToken(ndid!, params(req).ref!, token!));
  }

  async invoice(req: Request, res: Response) {
    const { ndid, token } = query(req);
    EngineController.pdf(res, await this.bookings.invoice(ndid!, params(req).ref!, token!));
  }

  async myInvoice(req: Request, res: Response) {
    const session = await this.guests.session(query(req).ndid!, req.header("authorization"));
    EngineController.pdf(res, await this.guests.invoice(session, params(req).ref!));
  }

  private static pdf(res: Response, file: InvoiceFile): void {
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(file.pdf);
  }

  async retryPayment(req: Request, res: Response) {
    const { ndid, token } = query(req);
    this.ok(res, await this.bookings.retryPayment(ndid!, params(req).ref!, token!));
  }

  async sendOtp(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    this.ok(res, await this.guests.sendLoginCode(ndid!, hid!, (req.body as { phone: string }).phone));
  }

  async verifyOtp(req: Request, res: Response) {
    const body = req.body as { phone: string; code: string };
    this.ok(res, await this.guests.verify(query(req).ndid!, body.phone, body.code));
  }

  async register(req: Request, res: Response) {
    const { ndid, hid } = query(req);
    this.ok(res, await this.guests.register(ndid!, hid!, req.body as { fullName: string; email: string; phone: string; marketing: boolean }));
  }

  async myBookings(req: Request, res: Response) {
    const session = await this.guests.session(query(req).ndid!, req.header("authorization"));
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, { bookings: await this.guests.myBookings(session) });
  }

  async myBooking(req: Request, res: Response) {
    const session = await this.guests.session(query(req).ndid!, req.header("authorization"));
    res.setHeader("Cache-Control", "no-store");
    this.ok(res, await this.guests.myBooking(session, params(req).ref!));
  }

  async cancellation(req: Request, res: Response) {
    const session = await this.guests.session(query(req).ndid!, req.header("authorization"));
    this.ok(res, await this.guests.cancellation(session, params(req).ref!));
  }

  async cancelOtp(req: Request, res: Response) {
    const session = await this.guests.session(query(req).ndid!, req.header("authorization"));
    this.ok(res, await this.guests.sendCancelCode(session, params(req).ref!));
  }

  async cancel(req: Request, res: Response) {
    const session = await this.guests.session(query(req).ndid!, req.header("authorization"));
    const body = req.body as { code: string; reason?: string };
    this.ok(res, await this.guests.cancel(session, params(req).ref!, body.code, body.reason));
  }
}
