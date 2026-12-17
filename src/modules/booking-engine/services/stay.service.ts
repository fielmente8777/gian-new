import { createHash, randomBytes } from "node:crypto";

import { PromoCodes } from "../domain/engine-settings.js";
import { Occupancy, PricingCalculator } from "../domain/pricing-calculator.js";
import { StayDates } from "../domain/stay-dates.js";
import { EngineError } from "../errors/engine.errors.js";
import type { EngineStore } from "../repositories/engine-store.repository.js";
import type {
  AvailabilityResponse,
  CalendarDay,
  Extra,
  ISODate,
  Paise,
  Quote,
  QuoteRequest,
  RatePlan,
  RoomAvailability,
  RoomGuests,
} from "../types/engine.types.js";
import type { CatalogRoom, HotelCatalogService, HotelContext } from "./hotel-catalog.service.js";

export const QUOTE_MINUTES = 15;

export type PricedQuote = Omit<Quote, "quoteToken" | "expiresAt"> & {
  /** room slot → rooms booked, for the inventory */
  slots: Record<string, number>;
};

/** Rooms, prices and the signed price of a stay. Every price is computed here, never taken from a browser. */
export class StayService {
  constructor(
    private readonly catalog: HotelCatalogService,
    private readonly store: EngineStore,
    private readonly now: () => Date,
  ) {}

  static hash(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  static token(): string {
    return randomBytes(32).toString("base64url");
  }

  async calendar(ndid: string, hid: string, from: string, to: string): Promise<CalendarDay[]> {
    if (!StayDates.isDate(from) || !StayDates.isDate(to) || to < from || StayDates.nights(from, to) > 120) {
      throw EngineError.invalidDates("Choose a valid date range.");
    }
    const ctx = await this.catalog.load(ndid, hid);
    const today = this.catalog.today();
    const days: CalendarDay[] = [];
    for (let d = from; d <= to; d = StayDates.addDays(d, 1)) {
      days.push({ date: d, available: d >= today && ctx.rooms.some((r) => r.rules.unitsOn(d) > 0), minNights: 1 });
    }
    return days;
  }

  async availability(ndid: string, hid: string, checkIn: string, checkOut: string, roomsParam: string): Promise<AvailabilityResponse> {
    const ctx = await this.catalog.load(ndid, hid);
    if (!ctx.property.bookingsEnabled) throw EngineError.bookingsOff();
    this.validateStay(ctx, checkIn, checkOut);
    if (!Occupancy.decode(roomsParam ?? "")) throw EngineError.invalidGuests();
    const nights = StayDates.nights(checkIn, checkOut);
    const rooms: RoomAvailability[] = ctx.rooms.map((room) => {
      const unitsLeft = room.rules.unitsFor(checkIn, checkOut);
      let nextAvailable: ISODate | undefined;
      for (let k = 1; unitsLeft === 0 && k <= 60 && !nextAvailable; k++) {
        const ci = StayDates.addDays(checkIn, k);
        if (room.rules.unitsFor(ci, StayDates.addDays(ci, nights)) > 0) nextAvailable = ci;
      }
      return { room: room.type, unitsLeft, ...(nextAvailable ? { nextAvailable } : {}), ratePlans: [this.catalog.ratePlan(ctx, room, checkIn, checkOut)] };
    });
    const alternatives: AvailabilityResponse["alternatives"] = [];
    for (let k = 1; rooms.every((r) => r.unitsLeft === 0) && k <= 30 && alternatives.length < 2; k++) {
      const ci = StayDates.addDays(checkIn, k * nights);
      const co = StayDates.addDays(ci, nights);
      if (ctx.rooms.some((r) => r.rules.unitsFor(ci, co) > 0)) alternatives.push({ checkIn: ci, checkOut: co });
    }
    return { checkIn, checkOut, nights, rooms, alternatives, minNights: 1 };
  }

  /** Add-ons the hotel switched on in its booking engine settings. */
  async extras(ndid: string, hid: string): Promise<Extra[]> {
    return StayService.extrasOf(await this.catalog.load(ndid, hid));
  }

  /** The hotel's add-ons as the engine shows them (prices in paise). */
  static extrasOf(ctx: HotelContext): Extra[] {
    return ctx.setup.engine.extras
      .filter((e) => e.active && e.price >= 0)
      .map((e) => ({
        id: e.id,
        name: e.name,
        description: e.description,
        pricing: e.pricing,
        price: Math.round(e.price * 100),
        ...(e.needsFlightNumber ? { needs: "flight_number" as const } : {}),
      }));
  }

  /** The price of a stay from the database's rooms, prices and inventory right now. */
  async price(ndid: string, req: QuoteRequest): Promise<{ ctx: HotelContext; quote: PricedQuote }> {
    const ctx = await this.catalog.load(ndid, req.hid);
    if (!ctx.property.bookingsEnabled) throw EngineError.bookingsOff();
    this.validateStay(ctx, req.checkIn, req.checkOut);
    const groups = StayService.groups(req.rooms);
    if (!groups) throw EngineError.invalidGuests();
    if (groups.length > ctx.property.limits.maxRooms) throw EngineError.roomCount(ctx.property.limits.maxRooms);

    const units: { room: CatalogRoom; rate: RatePlan; maxOccupancy: number; maxAdults: number }[] = [];
    for (const sel of req.selections ?? []) {
      const room = ctx.rooms.find((r) => r.type.id === sel.roomTypeId);
      if (!room || sel.ratePlanId !== "standard" || !Number.isInteger(sel.qty) || sel.qty < 0 || sel.qty > 20) throw EngineError.unknownRate();
      const rate = this.catalog.ratePlan(ctx, room, req.checkIn, req.checkOut);
      for (let i = 0; i < sel.qty; i++) units.push({ room, rate, maxOccupancy: room.type.maxOccupancy, maxAdults: room.type.maxAdults });
    }
    const slots: Record<string, number> = {};
    for (const u of units) slots[u.room.rules.slot] = (slots[u.room.rules.slot] ?? 0) + 1;
    for (const room of ctx.rooms) {
      if ((slots[room.rules.slot] ?? 0) > room.rules.unitsFor(req.checkIn, req.checkOut)) throw EngineError.roomsUnavailable(room.type.name);
    }
    if (units.length !== groups.length) throw EngineError.roomCount(groups.length);
    const pairs = Occupancy.assign(groups, units);
    if (!pairs) throw EngineError.guestsDontFit();
    if (pairs.some((p) => p.unit.rate.nightly.some((n) => !(n > 0)))) throw EngineError.unknownRate();

    const calc = new PricingCalculator(ctx.property.taxSlabs, ctx.property.extrasTaxRate);
    const nights = StayDates.nights(req.checkIn, req.checkOut);
    const adults = groups.reduce((s, g) => s + g.adults, 0);
    // add-ons the guest chose that the hotel still offers; a promo code the hotel has on
    const offered = StayService.extrasOf(ctx);
    const extras = [...new Set(req.extras ?? [])].map((id) => offered.find((e) => e.id === id)).filter((e): e is Extra => !!e);
    const typed = req.promoCode?.trim();
    const check = typed ? PromoCodes.check(ctx.setup.engine.promoCodes, typed, { checkIn: req.checkIn, nights }) : null;
    const applied = check && "promo" in check ? check.promo : null;
    const breakdown = calc.breakdown(
      pairs.map((p) => ({ label: `${p.unit.room.type.name} · ${p.unit.rate.name}`, rate: p.unit.rate, group: p.group })),
      extras,
      { adults, nights },
      applied?.percent ?? 0,
    );
    const terms = PricingCalculator.strictest(pairs.map((p) => p.unit.rate.cancellation));
    const chargeAfterDeadline = terms.refundable ? Math.max(...pairs.map((p) => calc.firstNightCharge(p.unit.rate, p.group))) : undefined;
    const promo = typed
      ? applied
        ? { code: applied.code, applied: true, message: applied.description || `${applied.percent}% off your rooms` }
        : { code: PromoCodes.normalise(typed).slice(0, 30), applied: false, message: (check as { message: string }).message }
      : undefined;
    return {
      ctx,
      quote: {
        ...breakdown,
        ...(promo ? { promo } : {}),
        paymentPlans: calc.paymentPlans(breakdown.total, ctx.property.payment),
        cancellation: { ...terms, ...(chargeAfterDeadline !== undefined ? { chargeAfterDeadline } : {}) },
        slots,
      },
    };
  }

  /** A quote the guest can book within 15 minutes, at this price. */
  /**
   * What a stay costs at today's prices, in whole rupees, for the hotel's own changes (the Front
   * desk moving or extending a stay). Same rules as the guest's quote: each night's price, then
   * the hotel's tax; priced per room as nexon does, whoever stays.
   */
  async stayPrice(ndid: string, hid: string, checkIn: ISODate, checkOut: ISODate, booked: { slot: string; qty: number }[]): Promise<{ principal: number; tax: number; total: number }> {
    if (!StayDates.isDate(checkIn) || !StayDates.isDate(checkOut) || checkOut <= checkIn) throw EngineError.invalidDates("Choose a valid date range.");
    const ctx = await this.catalog.load(ndid, hid);
    const calc = new PricingCalculator(ctx.property.taxSlabs, ctx.property.extrasTaxRate);
    let subtotal = 0;
    let tax = 0;
    for (const { slot, qty } of booked) {
      if (!(qty > 0)) continue;
      const room = ctx.rooms.find((r) => r.rules.slot === slot);
      if (!room) throw EngineError.roomTypeNotFound(slot);
      const rate = this.catalog.ratePlan(ctx, room, checkIn, checkOut);
      const price = calc.roomStay(rate, { adults: Math.max(1, rate.baseOccupancy), children: 0, childAges: [], infants: 0 });
      subtotal += price.subtotal * qty;
      tax += price.tax * qty;
    }
    const rupees = (paise: number) => Math.round(paise) / 100;
    return { principal: rupees(subtotal), tax: rupees(tax), total: rupees(subtotal + tax) };
  }

  async quote(ndid: string, req: QuoteRequest): Promise<Quote> {
    const { quote } = await this.price(ndid, req);
    const token = StayService.token();
    const expiresAt = new Date(this.now().getTime() + QUOTE_MINUTES * 60_000);
    await this.store.saveQuote({ tokenHash: StayService.hash(token), ndid, hid: req.hid, request: StayService.clean(req), total: quote.total, expiresAt });
    const { slots: _slots, ...publicQuote } = quote;
    return { ...publicQuote, quoteToken: token, expiresAt: expiresAt.toISOString() };
  }

  /** The stored request behind a quote token, refusing expired or foreign ones. */
  async quoted(ndid: string, hid: string, token: string): Promise<{ request: QuoteRequest; total: Paise }> {
    const q = typeof token === "string" && token.length > 20 && token.length < 100 ? await this.store.quote(StayService.hash(token)) : null;
    if (!q || q.ndid !== ndid || q.hid !== hid) throw EngineError.invalidQuote();
    if (new Date(q.expiresAt).getTime() < this.now().getTime()) throw EngineError.quoteExpired();
    return { request: q.request, total: q.total };
  }

  private validateStay(ctx: HotelContext, checkIn: string, checkOut: string): void {
    if (!StayDates.isDate(checkIn) || !StayDates.isDate(checkOut) || checkOut <= checkIn) {
      throw EngineError.invalidDates("Choose a check-out date after your check-in date.");
    }
    if (checkIn < this.catalog.today()) throw EngineError.invalidDates("Check-in can't be in the past.");
    if (checkIn > StayDates.addDays(this.catalog.today(), 500)) throw EngineError.invalidDates("Bookings open up to 500 days ahead.");
    if (StayDates.nights(checkIn, checkOut) > ctx.property.limits.maxNights) {
      throw EngineError.invalidDates(`Stays can be up to ${ctx.property.limits.maxNights} nights.`);
    }
  }

  private static groups(rooms: unknown): RoomGuests[] | null {
    if (!Array.isArray(rooms) || rooms.length === 0 || rooms.length > 10) return null;
    const out: RoomGuests[] = [];
    for (const r of rooms as RoomGuests[]) {
      const adults = Number(r?.adults);
      const children = Number(r?.children ?? 0);
      const infants = Number(r?.infants ?? 0);
      if (![adults, children, infants].every(Number.isInteger) || adults < 1 || adults > 20 || children < 0 || children > 10 || infants < 0 || infants > 5) return null;
      out.push({ adults, children, infants, childAges: Array.isArray(r.childAges) ? r.childAges.slice(0, children).map((a) => (Number.isInteger(a) ? a : null)) : [] });
    }
    return out;
  }

  /** Only the fields that matter, so a stored quote can't carry anything else. */
  private static clean(req: QuoteRequest): QuoteRequest {
    return {
      hid: req.hid,
      checkIn: req.checkIn,
      checkOut: req.checkOut,
      rooms: StayService.groups(req.rooms) ?? [],
      selections: (req.selections ?? []).map((s) => ({ roomTypeId: String(s.roomTypeId), ratePlanId: String(s.ratePlanId), qty: Number(s.qty) })),
      extras: Array.isArray(req.extras) ? req.extras.filter((e): e is string => typeof e === "string").slice(0, 20).map((e) => e.slice(0, 40)) : [],
      ...(req.promoCode ? { promoCode: String(req.promoCode).slice(0, 30) } : {}),
    };
  }
}
