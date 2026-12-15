import type { Logger } from "../../../shared/logger/logger.js";
import { ProviderError } from "../errors/hotel-booking.errors.js";
import { EazotelBookingProvider } from "../providers/eazotel.provider.js";
import type {
  AvailabilityResult,
  BookingDetails,
  BookingProvider,
  BookingResult,
  CouponResult,
  CreateBookingInput,
  HotelInfo,
  InvoicePdf,
  PaymentOrder,
  PaymentVerification,
  PriceQuote,
  RatePlanOption,
  RoomSelection,
  RoomTypeInfo,
  StayRequest,
  Tenant,
} from "../types/booking-provider.types.js";

/**
 * The booking operations the agent's tools call. One place that logs every provider call
 * ([TOOL EXECUTION]: tool, status, time, request id; never guest details or tokens) and turns
 * every failure into a ProviderError the graph can react to.
 */
export class HotelBookingService {
  constructor(
    private readonly provider: BookingProvider,
    private readonly logger: Logger,
  ) {}

  get capabilities() {
    return this.provider.capabilities;
  }

  hotel(t: Tenant): Promise<HotelInfo> {
    return this.run("get_hotel_details", t, () => this.provider.getHotelDetails(t));
  }

  roomTypes(t: Tenant): Promise<RoomTypeInfo[]> {
    return this.run("get_room_types", t, () => this.provider.getRoomTypes(t));
  }

  availability(t: Tenant, stay: StayRequest): Promise<AvailabilityResult> {
    return this.run("check_room_availability", t, () => this.provider.checkAvailability(t, stay), {
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      rooms: stay.rooms.length,
    });
  }

  ratePlans(t: Tenant, stay: StayRequest, roomTypeId: string): Promise<RatePlanOption[]> {
    return this.run("get_rate_plans", t, () => this.provider.getRatePlans(t, stay, roomTypeId), { roomTypeId });
  }

  pricing(t: Tenant, stay: StayRequest, selection: RoomSelection, promoCode?: string): Promise<PriceQuote> {
    return this.run("get_room_pricing", t, () => this.provider.getPricing(t, stay, selection, promoCode), {
      roomTypeId: selection.roomTypeId,
      ratePlanId: selection.ratePlanId,
      qty: selection.qty,
      promo: Boolean(promoCode),
    });
  }

  coupon(t: Tenant, stay: StayRequest, selection: RoomSelection, code: string): Promise<CouponResult> {
    return this.run("validate_coupon", t, () => this.provider.validateCoupon(t, stay, selection, code));
  }

  create(t: Tenant, input: CreateBookingInput, idempotencyKey: string): Promise<BookingResult> {
    return this.run("create_booking", t, () => this.provider.createBooking(t, input, idempotencyKey), { paymentOption: input.paymentOption });
  }

  details(t: Tenant, ref: string, accessToken: string): Promise<BookingDetails> {
    return this.run("get_booking_details", t, () => this.provider.getBookingDetails(t, ref, accessToken), { bookingRef: ref });
  }

  paymentOrder(t: Tenant, ref: string, accessToken: string): Promise<PaymentOrder> {
    return this.run("get_payment_link", t, () => this.provider.getPaymentLink(t, ref, accessToken), { bookingRef: ref });
  }

  verifyPayment(t: Tenant, ref: string, accessToken: string): Promise<PaymentVerification> {
    return this.run("verify_payment", t, () => this.provider.verifyPayment(t, ref, accessToken), { bookingRef: ref });
  }

  cancel(t: Tenant, ref: string, accessToken: string): Promise<never> {
    return this.run("cancel_booking", t, () => this.provider.cancelBooking(t, ref, accessToken), { bookingRef: ref });
  }

  modify(t: Tenant, ref: string, accessToken: string): Promise<never> {
    return this.run("modify_booking", t, () => this.provider.modifyBooking(t, ref, accessToken), { bookingRef: ref });
  }

  /** null when this engine has no invoices */
  invoice(t: Tenant, ref: string, accessToken: string): Promise<InvoicePdf> | null {
    const get = this.provider.getInvoice?.bind(this.provider);
    return get ? this.run("get_invoice", t, () => get(t, ref, accessToken), { bookingRef: ref }) : null;
  }

  private async run<T>(tool: string, t: Tenant, fn: () => Promise<T>, detail: Record<string, unknown> = {}): Promise<T> {
    const started = Date.now();
    const base = { agent: "booking", tool, provider: this.provider.name, hid: t.hid, requestId: t.requestId, ...detail };
    try {
      const result = await fn();
      this.logger.info({ ...base, status: "SUCCESS", ms: Date.now() - started }, "[TOOL EXECUTION]");
      return result;
    } catch (err) {
      const error = err instanceof ProviderError ? err : EazotelBookingProvider.toProviderError(err);
      const log = { ...base, status: "FAILED", code: error.code, ms: Date.now() - started };
      // a refusal (sold out, price changed) is normal; an outage is worth a warning
      if (error.retryable) this.logger.warn(log, "[TOOL EXECUTION]");
      else this.logger.info(log, "[TOOL EXECUTION]");
      throw error;
    }
  }
}
