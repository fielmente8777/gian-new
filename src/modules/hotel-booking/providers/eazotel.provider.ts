import { AppError } from "../../../shared/errors/app-error.js";
import type {
  AvailabilityResponse,
  BookingEnginePort,
  BookingSummary,
  Property,
  Quote,
  RoomGuests,
} from "../../booking-engine/index.js";
import { StayDates } from "../domain/stay-dates.js";
import { ProviderError } from "../errors/hotel-booking.errors.js";
import type {
  AvailabilityResult,
  BookingDetails,
  BookingProvider,
  BookingResult,
  CouponResult,
  CreateBookingInput,
  HotelInfo,
  InvoicePdf,
  MealPlan,
  PaymentOrder,
  PaymentVerification,
  PriceQuote,
  ProviderCapabilities,
  RatePlanOption,
  RoomOption,
  RoomSelection,
  RoomTypeInfo,
  StayRequest,
  Tenant,
} from "../types/booking-provider.types.js";

const READ_TIMEOUT_MS = 15_000;
/** creating a booking may create a Razorpay order (15 s timeout there) */
const WRITE_TIMEOUT_MS = 30_000;
const MAX_ROOM_OPTIONS = 12;
const MAX_PHOTOS = 4;

export const MEAL_LABELS: Record<MealPlan, string> = {
  EP: "Room only",
  CP: "Breakfast included",
  MAP: "Breakfast and one meal",
  AP: "All meals included",
};

export interface EazotelProviderDeps {
  engine: BookingEnginePort;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Eazotel's own booking engine (gian-new booking-engine module), called in-process through
 * its port: the same services as the public API at /api/v1/public/booking*, so the price,
 * the inventory hold, the idempotency key and the Razorpay check are the engine's, not ours.
 *
 * Reads time out after 15 s and are tried twice when something unexpected fails (never when
 * the engine refused on purpose). Creating a booking is never retried here: the same
 * idempotency key makes a repeat safe, and the caller decides.
 */
export class EazotelBookingProvider implements BookingProvider {
  readonly name = "eazotel";
  readonly capabilities: ProviderCapabilities = { coupons: true, onlinePayment: true, cancel: false, modify: false, invoice: true };
  private readonly now: () => Date;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly deps: EazotelProviderDeps) {
    this.now = deps.now ?? (() => new Date());
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  async getHotelDetails(t: Tenant): Promise<HotelInfo> {
    return EazotelBookingProvider.hotel(await this.read(() => this.deps.engine.property(t.ndid, t.hid)));
  }

  /** The hotel's room types: what tomorrow's one-night search shows (descriptions only, no prices). */
  async getRoomTypes(t: Tenant): Promise<RoomTypeInfo[]> {
    const hotel = await this.getHotelDetails(t);
    const checkIn = StayDates.addDays(StayDates.today(hotel.timezone, this.now()), 1);
    const result = await this.checkAvailability(t, {
      checkIn,
      checkOut: StayDates.addDays(checkIn, 1),
      rooms: [{ adults: 1, children: 0, childAges: [], infants: 0 }],
    });
    return result.rooms.map(({ unitsLeft: _u, nextAvailable: _n, ratePlans: _r, ...room }) => room);
  }

  async checkAvailability(t: Tenant, stay: StayRequest): Promise<AvailabilityResult> {
    const res = await this.read(() => this.deps.engine.availability(t.ndid, t.hid, stay.checkIn, stay.checkOut, EazotelBookingProvider.groups(stay)));
    return EazotelBookingProvider.availability(res);
  }

  async getRatePlans(t: Tenant, stay: StayRequest, roomTypeId: string): Promise<RatePlanOption[]> {
    const result = await this.checkAvailability(t, stay);
    const room = result.rooms.find((r) => r.roomTypeId === roomTypeId);
    if (!room) throw new ProviderError("UNKNOWN_ROOM", "That room type isn't offered for these dates.");
    return room.ratePlans;
  }

  async getPricing(t: Tenant, stay: StayRequest, selection: RoomSelection, promoCode?: string): Promise<PriceQuote> {
    const quote = await this.read(() =>
      this.deps.engine.quote(t.ndid, {
        hid: t.hid,
        checkIn: stay.checkIn,
        checkOut: stay.checkOut,
        rooms: EazotelBookingProvider.groups(stay),
        selections: [selection],
        extras: [],
        ...(promoCode ? { promoCode } : {}),
      }),
    );
    return EazotelBookingProvider.quote(quote);
  }

  async validateCoupon(t: Tenant, stay: StayRequest, selection: RoomSelection, code: string): Promise<CouponResult> {
    const quote = await this.getPricing(t, stay, selection, code);
    if (!quote.promo) return { code, applied: false, message: "This hotel doesn't offer coupon codes.", discount: 0, total: quote.total };
    return { code: quote.promo.code, applied: quote.promo.applied, message: quote.promo.message, discount: quote.discount, total: quote.total };
  }

  async createBooking(t: Tenant, input: CreateBookingInput, idempotencyKey: string): Promise<BookingResult> {
    const res = await this.call(
      () =>
        this.deps.engine.createBooking(
          t.ndid,
          {
            hid: t.hid,
            quoteToken: input.quoteToken,
            paymentOption: input.paymentOption,
            guest: {
              fullName: input.guest.fullName,
              email: input.guest.email,
              phone: input.guest.phone,
              otherGuests: [],
              ...(input.specialRequests ? { specialRequests: input.specialRequests } : {}),
              extraDetails: { source: "AI booking assistant" },
            },
          },
          idempotencyKey,
        ),
      WRITE_TIMEOUT_MS,
    );
    return {
      bookingRef: res.bookingRef,
      accessToken: res.accessToken,
      status: res.status,
      ...(res.payment ? { payment: { ...res.payment } } : {}),
    };
  }

  async getBookingDetails(t: Tenant, bookingRef: string, accessToken: string): Promise<BookingDetails> {
    return EazotelBookingProvider.details(await this.read(() => this.deps.engine.booking(t.ndid, bookingRef, accessToken)));
  }

  async getPaymentLink(t: Tenant, bookingRef: string, accessToken: string): Promise<PaymentOrder> {
    // a new order is a write on Razorpay's side: not retried
    const order = await this.call(() => this.deps.engine.retryPayment(t.ndid, bookingRef, accessToken), WRITE_TIMEOUT_MS);
    return { ...order };
  }

  /** Paid only when the engine says so: it asks the hotel's Razorpay account itself. */
  async verifyPayment(t: Tenant, bookingRef: string, accessToken: string): Promise<PaymentVerification> {
    const b = await this.read(() => this.deps.engine.booking(t.ndid, bookingRef, accessToken));
    return { bookingRef: b.bookingRef, status: b.status, paid: b.paid > 0, amountPaid: b.paid, due: b.due };
  }

  async getInvoice(t: Tenant, bookingRef: string, accessToken: string): Promise<InvoicePdf> {
    return this.read(() => this.deps.engine.invoice(t.ndid, bookingRef, accessToken));
  }

  /** The engine cancels only after the guest logs in and types an emailed code: done on its own screen. */
  async cancelBooking(): Promise<never> {
    throw ProviderError.notSupported("Cancelling");
  }

  /** The engine has no "change a booking" API: the hotel team does it. */
  async modifyBooking(): Promise<never> {
    throw ProviderError.notSupported("Changing a booking");
  }

  // ------------------------------------------------------------------ calls

  /** A safe read: one more try after an unexpected failure, never after a refusal. */
  private async read<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await this.call(fn, READ_TIMEOUT_MS);
    } catch (err) {
      if (!(err instanceof ProviderError) || !err.retryable) throw err;
      await this.sleep(300);
      return this.call(fn, READ_TIMEOUT_MS);
    }
  }

  private async call<T>(fn: () => Promise<T>, timeoutMs: number): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(ProviderError.timeout()), timeoutMs);
    });
    try {
      return await Promise.race([fn(), timeout]);
    } catch (err) {
      throw EazotelBookingProvider.toProviderError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  static toProviderError(err: unknown): ProviderError {
    if (err instanceof ProviderError) return err;
    // the engine refused on purpose: keep its stable code and guest-safe message
    if (err instanceof AppError) return new ProviderError(err.code, err.message, err.status >= 500);
    return ProviderError.unavailable();
  }

  // ------------------------------------------------------------------ mapping

  static groups(stay: StayRequest): RoomGuests[] {
    return stay.rooms.map((r) => ({ adults: r.adults, children: r.children, childAges: r.childAges.slice(0, r.children), infants: r.infants }));
  }

  static hotel(p: Property): HotelInfo {
    return {
      name: p.name,
      city: p.city,
      address: p.address,
      timezone: p.timezone,
      currency: p.currency,
      bookingsEnabled: p.bookingsEnabled,
      checkInTime: p.policies.checkInTime,
      checkOutTime: p.policies.checkOutTime,
      policyLines: p.policies.lines.slice(0, 20),
      ...(p.policyTexts?.cancellation ? { cancellationPolicy: p.policyTexts.cancellation.slice(0, 2000) } : {}),
      highlights: (p.highlights ?? []).slice(0, 12),
      ...(p.overview?.body ? { overview: p.overview.body.slice(0, 1500) } : {}),
      contact: { ...p.contact },
      ...(p.location?.mapsUrl ? { mapsUrl: p.location.mapsUrl } : {}),
      paymentOptions: [...p.payment.options],
      ...(p.payment.partPercent !== undefined ? { partPercent: p.payment.partPercent } : {}),
      promoEnabled: Boolean(p.promoEnabled),
      offers: (p.offers ?? []).slice(0, 10),
      limits: { ...p.limits },
    };
  }

  static availability(res: AvailabilityResponse): AvailabilityResult {
    const rooms: RoomOption[] = res.rooms.slice(0, MAX_ROOM_OPTIONS).map((r) => ({
      roomTypeId: r.room.id,
      name: r.room.name,
      beds: r.room.beds,
      ...(r.room.sizeSqm !== undefined ? { sizeSqm: r.room.sizeSqm } : {}),
      maxOccupancy: r.room.maxOccupancy,
      maxAdults: r.room.maxAdults,
      highlights: r.room.highlights.slice(0, 8),
      amenities: r.room.amenities.flat().slice(0, 30),
      ...(r.room.description ? { description: r.room.description.slice(0, 600) } : {}),
      photos: r.room.photos.slice(0, MAX_PHOTOS).map((p) => p.url),
      unitsLeft: r.unitsLeft,
      ...(r.nextAvailable ? { nextAvailable: r.nextAvailable } : {}),
      ratePlans: r.ratePlans.map((rp) => ({
        ratePlanId: rp.id,
        name: rp.name,
        mealPlan: rp.mealPlan,
        mealLabel: MEAL_LABELS[rp.mealPlan] ?? rp.mealPlan,
        nightly: [...rp.nightly],
        stayPrice: rp.nightly.reduce((sum, n) => sum + n, 0),
        refundable: rp.cancellation.refundable,
        cancellationText: rp.cancellation.text,
      })),
    }));
    return { checkIn: res.checkIn, checkOut: res.checkOut, nights: res.nights, rooms, alternatives: res.alternatives.slice(0, 4) };
  }

  static quote(q: Quote): PriceQuote {
    return {
      quoteToken: q.quoteToken,
      expiresAt: q.expiresAt,
      currency: "INR",
      lines: q.lines.map((l) => ({
        label: l.label,
        ...(l.unitPrice !== undefined ? { unitPrice: l.unitPrice } : {}),
        ...(l.quantity !== undefined ? { quantity: l.quantity } : {}),
        amount: l.amount,
      })),
      subtotal: q.subtotal,
      discount: q.discount,
      tax: q.tax,
      taxLabel: q.taxLabel,
      total: q.total,
      ...(q.promo ? { promo: { ...q.promo } } : {}),
      paymentPlans: q.paymentPlans.map((p) => ({ ...p })),
      cancellationText: q.cancellation.text,
      refundable: q.cancellation.refundable,
    };
  }

  static details(b: BookingSummary): BookingDetails {
    return {
      bookingRef: b.bookingRef,
      status: b.status,
      propertyName: b.propertyName,
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      nights: b.nights,
      checkInTime: b.checkInTime,
      checkOutTime: b.checkOutTime,
      roomsLabel: b.roomsLabel,
      guestsLabel: b.guestsLabel,
      lines: b.lines.map((l) => ({ label: l.label, amount: l.amount })),
      tax: b.tax,
      taxLabel: b.taxLabel,
      total: b.total,
      paid: b.paid,
      due: b.due,
      cancellationText: b.cancellation.text,
    };
  }
}
