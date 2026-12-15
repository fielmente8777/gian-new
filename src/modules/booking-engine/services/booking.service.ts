import { timingSafeEqual } from "node:crypto";

import { Occupancy } from "../domain/pricing-calculator.js";
import { StayDates } from "../domain/stay-dates.js";
import { EngineError } from "../errors/engine.errors.js";
import type { BookingDoc, BookingStore, EngineBookingData } from "../repositories/booking.repository.js";
import type { HotelStore } from "../repositories/hotel.repository.js";
import type {
  BookingStatus,
  BookingSummary,
  CreateBookingRequest,
  CreateBookingResponse,
  GuestDetails,
  RazorpayOrder,
} from "../types/engine.types.js";
import type { HotelCatalogService, HotelContext } from "./hotel-catalog.service.js";
import type { HotelPayments } from "./hotel-payments.js";
import type { BookingInvoiceService, InvoiceFile } from "./booking-invoice.service.js";
import type { EngineNotifier } from "./engine-notifier.js";
import { StayService } from "./stay.service.js";

/** An unpaid online booking is given up after this long (its rooms were never taken). */
export const PAYMENT_WINDOW_MINUTES = 45;
/** Razorpay is asked about one booking at most this often, however fast the page polls. */
const CHECK_EVERY_MS = 4000;
const MAX_ACCESS_TOKENS = 5;

interface BookingServiceDeps {
  catalog: HotelCatalogService;
  stays: StayService;
  bookings: BookingStore;
  hotels: HotelStore;
  payments: HotelPayments;
  invoices: BookingInvoiceService;
  notifier: EngineNotifier;
  now: () => Date;
  onError: (err: unknown, context: string) => void;
}

/**
 * Bookings made on the engine, written into nexon's Bookings collection in nexon's shape (the
 * dashboard and front desk show them at once) with gian-new's own data in `engine`.
 *
 * - The price is computed again from the stored quote: a changed price is refused.
 * - The booking ref alone reveals nothing: reading one needs its access token (hashed here).
 * - Paid only when the hotel's Razorpay account says so (checked from here, never trusted from
 *   the browser). Rooms come off the inventory when paid; pay-at-hotel takes them at once.
 * - Confirming is a conditional update, so a booking is confirmed (and mailed) exactly once.
 */
export class BookingService {
  constructor(private readonly deps: BookingServiceDeps) {}

  static phoneDigits(phone: string): string {
    return String(phone ?? "").replace(/\D/g, "").slice(-10);
  }

  static validGuest(g: GuestDetails | undefined): g is GuestDetails {
    return Boolean(
      g &&
        typeof g.fullName === "string" &&
        g.fullName.trim().length >= 2 &&
        g.fullName.length <= 120 &&
        typeof g.email === "string" &&
        g.email.length <= 200 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(g.email.trim()) &&
        BookingService.phoneDigits(g.phone).length === 10,
    );
  }

  async create(ndid: string, body: CreateBookingRequest, idempotencyKey: string | null): Promise<CreateBookingResponse> {
    const key = idempotencyKey && /^[\w-]{8,100}$/.test(idempotencyKey) ? idempotencyKey : null;
    if (key) {
      const earlier = await this.deps.bookings.byIdempotencyKey(ndid, key);
      if (earlier) return this.replay(earlier);
    }
    const { request, total } = await this.deps.stays.quoted(ndid, body.hid, body.quoteToken);
    const { ctx, quote } = await this.deps.stays.price(ndid, request);
    if (quote.total !== total) throw EngineError.priceChanged();
    if (!BookingService.validGuest(body.guest)) throw EngineError.invalidGuest();
    const plan = quote.paymentPlans.find((p) => p.option === body.paymentOption);
    if (!plan) throw EngineError.paymentOption();
    const keys = ctx.settings.razorpay;
    if (plan.payNow > 0 && !keys) throw EngineError.paymentOption();

    const now = this.deps.now();
    const ref = await this.deps.bookings.nextRef(now);
    const nights = StayDates.stayNights(request.checkIn, request.checkOut);

    // pay at hotel: the rooms are taken now (nexon never did, so these were often double-sold)
    if (plan.payNow === 0) await this.takeAll(ctx, quote.slots, nights, true);

    let order: { id: string; amount: number } | null = null;
    if (plan.payNow > 0) {
      try {
        order = await this.deps.payments.createOrder(keys!, {
          amountPaise: plan.payNow,
          receipt: ref,
          notes: { bookingRef: ref, hid: body.hid, ndid },
        });
      } catch (err) {
        this.deps.onError(err, `razorpay order for ${ref}`);
        throw EngineError.paymentUnavailable();
      }
    }

    const token = StayService.token();
    const guest = BookingService.cleanGuest(body.guest);
    const status: BookingStatus = plan.payNow > 0 ? "pending_payment" : "confirmed";
    const engine: EngineBookingData = {
      version: 1,
      status,
      accessTokenHash: StayService.hash(token),
      accessTokenHashes: [StayService.hash(token)],
      idempotencyKey: key,
      phoneDigits: BookingService.phoneDigits(guest.phone),
      paymentOption: plan.option,
      payNow: plan.payNow,
      paid: 0,
      request,
      quote: {
        lines: quote.lines,
        subtotal: quote.subtotal,
        discount: quote.discount,
        tax: quote.tax,
        taxLabel: quote.taxLabel,
        total: quote.total,
        cancellation: quote.cancellation,
        paymentPlans: quote.paymentPlans,
        ...(quote.promo?.applied ? { promo: quote.promo } : {}),
      },
      guest,
      slots: quote.slots,
      roomsTaken: plan.payNow === 0,
      razorpayOrderId: order?.id ?? null,
      razorpayPaymentId: null,
      lastPaymentCheckAt: null,
      createdAt: now,
      orderAt: now,
      confirmedAt: status === "confirmed" ? now : null,
      cancelledAt: null,
      cancelReason: null,
      cancelOtp: null,
    };
    const doc = BookingService.nexonDocument(ndid, ref, engine, now);
    try {
      await this.deps.bookings.insert(doc);
    } catch (err) {
      if (plan.payNow === 0) await this.giveAll(ctx, quote.slots, nights);
      throw err;
    }
    if (order) await this.deps.invoices.orderOpened(doc, order.id);
    if (status === "confirmed") await this.assignRooms(doc);
    if (status === "confirmed") this.deps.notifier.bookingConfirmed(ctx, doc);
    return {
      bookingRef: ref,
      accessToken: token,
      status,
      ...(order ? { payment: { provider: "razorpay", keyId: keys!.keyId, orderId: order.id, amount: order.amount, currency: "INR" } as RazorpayOrder } : {}),
    };
  }

  /** The booking just made (processing and confirmation screens), with its access token. */
  async byToken(ndid: string, ref: string, token: string): Promise<BookingSummary> {
    const doc = await this.withToken(ndid, ref, token);
    const ctx = await this.deps.catalog.load(ndid, doc.hId);
    return this.summary(ctx, await this.refresh(ctx, doc));
  }

  /** The invoice (PDF) of the booking just made. */
  async invoice(ndid: string, ref: string, token: string): Promise<InvoiceFile> {
    const doc = await this.withToken(ndid, ref, token);
    return this.deps.invoices.file(await this.deps.catalog.load(doc.ndid, doc.hId), doc);
  }

  /** A new Razorpay order for a booking that wasn't paid. */
  async retryPayment(ndid: string, ref: string, token: string): Promise<RazorpayOrder> {
    let doc = await this.withToken(ndid, ref, token);
    const ctx = await this.deps.catalog.load(ndid, doc.hId);
    doc = await this.refresh(ctx, doc);
    if (doc.engine.status === "confirmed") throw EngineError.alreadyPaid();
    if (doc.engine.status === "cancelled") throw EngineError.cancelled();
    const keys = ctx.settings.razorpay;
    if (!keys || doc.engine.payNow <= 0) throw EngineError.paymentOption();
    const { request } = doc.engine;
    for (const room of ctx.rooms) {
      if ((doc.engine.slots[room.rules.slot] ?? 0) > room.rules.unitsFor(request.checkIn, request.checkOut)) {
        throw EngineError.roomsUnavailable(room.type.name);
      }
    }
    let order: { id: string; amount: number };
    try {
      order = await this.deps.payments.createOrder(keys, { amountPaise: doc.engine.payNow, receipt: ref, notes: { bookingRef: ref, hid: doc.hId, ndid } });
    } catch (err) {
      this.deps.onError(err, `razorpay retry order for ${ref}`);
      throw EngineError.paymentUnavailable();
    }
    const ok = await this.deps.bookings.update(ndid, ref, ["pending_payment", "payment_failed", "expired"], {
      "engine.status": "pending_payment",
      "engine.razorpayOrderId": order.id,
      "engine.orderAt": this.deps.now(),
      "engine.lastPaymentCheckAt": null,
      "payment.RefNo": order.id,
      "payment.Status": "PENDING",
    });
    if (!ok) throw EngineError.alreadyPaid();
    await this.deps.invoices.orderOpened(doc, order.id);
    return { provider: "razorpay", keyId: keys.keyId, orderId: order.id, amount: order.amount, currency: "INR" };
  }

  /**
   * Brings an unpaid booking up to date: asks Razorpay (at most every few seconds), confirms
   * it when paid, marks it failed when every attempt failed, or expired after the window.
   */
  async refresh(ctx: HotelContext, doc: BookingDoc): Promise<BookingDoc> {
    const e = doc.engine;
    if (e.status !== "pending_payment" && e.status !== "payment_failed") return doc;
    const now = this.deps.now();
    const keys = ctx.settings.razorpay;
    const checkedAt = e.lastPaymentCheckAt ? new Date(e.lastPaymentCheckAt).getTime() : 0;
    if (keys && e.razorpayOrderId && now.getTime() - checkedAt >= CHECK_EVERY_MS) {
      await this.deps.bookings.touch(doc.ndid, doc.bookingId, { "engine.lastPaymentCheckAt": now });
      try {
        const check = await this.deps.payments.checkOrder(keys, e.razorpayOrderId);
        if (check.state === "paid" && check.amountPaid === e.payNow) return await this.confirmPaid(ctx, doc, check.paymentId, check.amountPaid);
        if (check.state === "failed" && e.status === "pending_payment") {
          await this.deps.bookings.update(doc.ndid, doc.bookingId, ["pending_payment"], { "engine.status": "payment_failed" });
          await this.deps.invoices.orderFailed(doc);
          return { ...doc, engine: { ...e, status: "payment_failed" } };
        }
      } catch (err) {
        this.deps.onError(err, `razorpay check for ${doc.bookingId}`);
      }
    }
    const started = new Date(e.orderAt ?? e.createdAt).getTime();
    if (e.status === "pending_payment" && now.getTime() - started > PAYMENT_WINDOW_MINUTES * 60_000) {
      await this.deps.bookings.update(doc.ndid, doc.bookingId, ["pending_payment"], { "engine.status": "expired" });
      return { ...doc, engine: { ...e, status: "expired" } };
    }
    return doc;
  }

  private async confirmPaid(ctx: HotelContext, doc: BookingDoc, paymentId: string | null, amount: number): Promise<BookingDoc> {
    const e = doc.engine;
    const now = this.deps.now();
    const full = amount >= e.quote.total;
    const won = await this.deps.bookings.update(doc.ndid, doc.bookingId, ["pending_payment", "payment_failed", "expired"], {
      "engine.status": "confirmed",
      "engine.paid": amount,
      "engine.razorpayPaymentId": paymentId,
      // the order that was paid, even if a retry made a newer one meanwhile
      "engine.razorpayOrderId": e.razorpayOrderId,
      "engine.confirmedAt": now,
      "payment.Status": full ? "SUCCESS" : "ADVANCED",
      "payment.payId": paymentId ?? "",
      "price.amountPay": amount / 100,
    });
    const fresh = (await this.deps.bookings.byRef(doc.ndid, doc.bookingId)) ?? doc;
    if (!won) return fresh;
    // the money is in: take the rooms. If they're gone meanwhile, the booking stands and the hotel is told.
    const nights = StayDates.stayNights(e.request.checkIn, e.request.checkOut);
    const taken = await this.takeAll(ctx, e.slots, nights, false);
    await this.deps.bookings.touch(doc.ndid, doc.bookingId, { "engine.roomsTaken": taken, ...(taken ? {} : { "engine.inventoryShort": true }) });
    if (!taken) this.deps.onError(new Error("rooms ran out before payment completed"), `inventory for ${doc.bookingId}`);
    await this.assignRooms(fresh);
    const invoice = await this.deps.invoices.issueQuietly(ctx, fresh);
    this.deps.notifier.bookingConfirmed(ctx, fresh, !taken, invoice);
    return fresh;
  }

  /** Room numbers for the front desk calendar. A problem here never fails the booking. */
  private async assignRooms(doc: BookingDoc): Promise<void> {
    try {
      const rooms = await this.deps.bookings.assignRooms(doc);
      const wanted = Object.values(doc.engine.slots).reduce((s, n) => s + n, 0);
      if (rooms.length < wanted) this.deps.onError(new Error(`${rooms.length} of ${wanted} rooms assigned`), `room numbers for ${doc.bookingId}`);
    } catch (err) {
      this.deps.onError(err, `room numbers for ${doc.bookingId}`);
    }
  }

  /** Takes every chosen room off every night, all or nothing. */
  async takeAll(ctx: HotelContext, slots: Record<string, number>, nights: string[], strict: boolean): Promise<boolean> {
    const done: [string, number][] = [];
    for (const [slot, qty] of Object.entries(slots)) {
      if (qty <= 0) continue;
      if (!(await this.deps.hotels.takeRooms(ctx.setup.ndid, ctx.setup.hid, slot, nights, qty))) {
        for (const [s, q] of done) await this.deps.hotels.giveRooms(ctx.setup.ndid, ctx.setup.hid, s, nights, q);
        if (strict) throw EngineError.roomsUnavailable(ctx.rooms.find((r) => r.rules.slot === slot)?.type.name ?? "This room");
        return false;
      }
      done.push([slot, qty]);
    }
    return true;
  }

  async giveAll(ctx: HotelContext, slots: Record<string, number>, nights: string[]): Promise<void> {
    for (const [slot, qty] of Object.entries(slots)) if (qty > 0) await this.deps.hotels.giveRooms(ctx.setup.ndid, ctx.setup.hid, slot, nights, qty);
  }

  /** The guest-facing view of a booking. */
  summary(ctx: HotelContext, doc: BookingDoc): BookingSummary {
    const e = doc.engine;
    const { request, quote } = e;
    const roomLines = quote.lines.filter((l) => l.kind === "room");
    const roomCount = request.rooms.length;
    const firstName = roomLines[0]?.label.replace(/^\d+ × /, "").split(" · ")[0] ?? "Room";
    const p = ctx.property;
    return {
      bookingRef: doc.bookingId,
      ndid: doc.ndid,
      status: e.status,
      hid: doc.hId,
      propertyName: p.name,
      city: p.city,
      ...(p.photos[0] ? { photo: p.photos[0] } : {}),
      checkIn: request.checkIn,
      checkOut: request.checkOut,
      nights: StayDates.nights(request.checkIn, request.checkOut),
      checkInTime: p.policies.checkInTime,
      checkOutTime: p.policies.checkOutTime,
      roomsLabel: roomCount > 1 || roomLines.length > 1 ? `${roomCount} rooms` : `1 ${firstName}`,
      guestsLabel: Occupancy.summary(request.rooms, false),
      guestName: e.guest.fullName,
      guestEmail: e.guest.email,
      extrasLabel: quote.lines.filter((l) => l.kind === "extra").map((l) => l.label),
      lines: quote.lines,
      tax: quote.tax,
      taxLabel: quote.taxLabel,
      total: quote.total,
      paid: e.paid,
      due: e.status === "cancelled" ? 0 : Math.max(0, quote.total - e.paid),
      cancellation: quote.cancellation,
      contact: { phone: p.contact.phone, whatsapp: p.contact.whatsapp, mapsUrl: p.location?.mapsUrl },
      createdAt: new Date(e.createdAt).toISOString(),
    };
  }

  private async withToken(ndid: string, ref: string, token: string): Promise<BookingDoc> {
    const doc = typeof ref === "string" && /^B\d{13}$/.test(ref) ? await this.deps.bookings.byRef(ndid, ref) : null;
    const given = Buffer.from(StayService.hash(String(token ?? "")));
    const hashes = doc?.engine.accessTokenHashes ?? (doc ? [doc.engine.accessTokenHash] : []);
    const ok = hashes.some((h) => {
      const stored = Buffer.from(h);
      return stored.length === given.length && timingSafeEqual(stored, given);
    });
    if (!doc || !token || !ok) throw EngineError.bookingNotFound();
    return doc;
  }

  /** The same Idempotency-Key again (a double click, a retried request): the same booking, a fresh token. */
  private async replay(doc: BookingDoc): Promise<CreateBookingResponse> {
    const token = StayService.token();
    const hashes = (doc.engine.accessTokenHashes ?? []).slice(-(MAX_ACCESS_TOKENS - 1));
    await this.deps.bookings.touch(doc.ndid, doc.bookingId, { "engine.accessTokenHashes": [...hashes, StayService.hash(token)] });
    const ctx = await this.deps.catalog.load(doc.ndid, doc.hId);
    const keys = ctx.settings.razorpay;
    const e = doc.engine;
    return {
      bookingRef: doc.bookingId,
      accessToken: token,
      status: e.status,
      ...(e.status === "pending_payment" && keys && e.razorpayOrderId
        ? { payment: { provider: "razorpay", keyId: keys.keyId, orderId: e.razorpayOrderId, amount: e.payNow, currency: "INR" } as RazorpayOrder }
        : {}),
    };
  }

  private static cleanGuest(g: GuestDetails): GuestDetails {
    const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);
    return {
      fullName: text(g.fullName, 120)!,
      email: text(g.email, 200)!.toLowerCase(),
      phone: text(g.phone, 30)!,
      ...(text(g.country, 60) ? { country: text(g.country, 60) } : {}),
      otherGuests: Array.isArray(g.otherGuests) ? g.otherGuests.slice(0, 20).map((n) => text(n, 120) ?? "").filter(Boolean) : [],
      ...(text(g.arrivalTime, 20) ? { arrivalTime: text(g.arrivalTime, 20) } : {}),
      ...(text(g.specialRequests, 500) ? { specialRequests: text(g.specialRequests, 500) } : {}),
      ...(text(g.companyName, 120) ? { companyName: text(g.companyName, 120) } : {}),
      ...(text(g.gstNumber, 15) ? { gstNumber: text(g.gstNumber, 15)!.toUpperCase() } : {}),
    };
  }

  /** nexon's Bookings shape (model/bookings.py), so the dashboard, front desk and reports read it as usual. */
  static nexonDocument(ndid: string, ref: string, e: EngineBookingData, now: Date): BookingDoc {
    const { request, quote, guest } = e;
    const adults = request.rooms.reduce((s, r) => s + r.adults, 0);
    const kids = request.rooms.reduce((s, r) => s + r.children, 0);
    const items = Array.from({ length: 12 }, (_, i) => ({ RoomType: String(i + 1), Qty: e.slots[String(i + 1)] ?? 0 }));
    const rupees = (p: number) => Math.round(p) / 100;
    const statusText = e.payNow === 0 ? "PAY_AT_HOTEL" : "PENDING";
    return {
      roomNumbers: [],
      hId: request.hid,
      ndid,
      bookingId: ref,
      guestInfo: {
        guestName: guest.fullName,
        EmailId: guest.email,
        Phone: guest.phone,
        City: "",
        Country: { label: guest.country ?? "", value: guest.country ?? "" },
        address: "",
      },
      Adults: adults,
      Kids: kids,
      Bookings: items,
      payment: {
        RefNo: e.razorpayOrderId ?? "",
        PaymentProvider: e.payNow === 0 ? "" : "RazorPay",
        Mode: e.payNow === 0 ? "Cash" : "Online",
        Status: statusText,
        payId: "",
      },
      promocode: quote.promo?.applied
        ? { PromoId: quote.promo.code, Code: quote.promo.code, Discount: rupees(quote.discount) }
        : { PromoId: "NA", Code: "NA", Discount: "NA" },
      mealPlan: { PackageId: "", PackageName: "", PackagePrice: 0, PackageType: null },
      packages: { packageId: "NA", packageName: "NA", packagePrice: "NA", specialRequest: guest.specialRequests ?? "NA" },
      checkIn: request.checkIn,
      checkOut: request.checkOut,
      price: {
        Principal: rupees(quote.subtotal - quote.discount),
        Tax: rupees(quote.tax),
        Total: rupees(quote.total),
        amountPay: rupees(e.paid),
      },
      isCheckedIn: false,
      isCheckedOut: false,
      // nexon's own format (str(datetime.now()) on a UTC server): its daily booking count reads it
      bookingDate: now.toISOString().replace("T", " ").replace("Z", "000"),
      createdVia: "booking-engine",
      engine: e,
    };
  }
}
