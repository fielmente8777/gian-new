import { BaseRoutes } from "../../../shared/http/base-routes.js";
import { RateLimiter } from "../../../shared/middlewares/rate-limit.middleware.js";
import type { EngineController } from "../controllers/engine.controller.js";
import {
  AccountQueryDto,
  AvailabilityQueryDto,
  GuestQueryDto,
  SearchQueryDto,
  CalendarQueryDto,
  CancelBodyDto,
  CreateBookingBodyDto,
  EnquiryBodyDto,
  PhoneBodyDto,
  PropertyQueryDto,
  QuoteBodyDto,
  RefParamsDto,
  RegisterBodyDto,
  TokenQueryDto,
  VerifyBodyDto,
} from "../dtos/engine.dto.js";

const GUEST = { 401: "SIGNED_OUT", 404: "BOOKING_NOT_FOUND" };
const AUTH_HEADER = [{ name: "Authorization", description: "Bearer <token from POST /public/guest/verify>", required: true }];

/**
 * /api/v1/public/*: the booking engine (engine.eazotel.com/?id=<ndid>&hid=<hid>). No staff
 * sign-in and open CORS (no cookies), like the old nexon engine routes. Every call names the
 * account (`ndid`): the same hid can exist under several accounts.
 */
export class EngineRoutes extends BaseRoutes {
  constructor(c: EngineController) {
    super("/public", { tag: "Booking engine (public)" });
    const codes = RateLimiter.create({ windowMs: 10 * 60_000, limit: 10 });
    const verify = RateLimiter.create({ windowMs: 10 * 60_000, limit: 20, skipSuccessfulRequests: true });
    const booking = RateLimiter.create({ windowMs: 10 * 60_000, limit: 30 });
    const enquiries = RateLimiter.create({ windowMs: 60 * 60_000, limit: 10 });
    const invoices = RateLimiter.create({ windowMs: 10 * 60_000, limit: 30 });
    const search = RateLimiter.create({ windowMs: 60_000, limit: 60 });

    this.get("/booking/property", { summary: "The hotel as the engine shows it", query: PropertyQueryDto, errors: { 404: "PROPERTY_NOT_FOUND" } }, c.property);
    this.get(
      "/booking/hotels",
      { summary: "Eazotel-wide hotel search (the engine's home page): name or city, hotels with rooms, at most 24", query: SearchQueryDto },
      search,
      c.hotels,
    );
    this.get("/booking/locations", { summary: "Every property of the account (Choose a location)", query: AccountQueryDto, errors: { 404: "PROPERTY_NOT_FOUND" } }, c.locations);
    this.get("/booking/extras", { summary: "Add-ons a guest can choose (none yet)", query: PropertyQueryDto }, c.extras);
    this.get("/booking/calendar", { summary: "Which nights have rooms", query: CalendarQueryDto, errors: { 422: "INVALID_DATES" } }, c.calendar);
    this.get(
      "/booking/availability",
      { summary: "Rooms, rooms left and nightly prices for a stay", query: AvailabilityQueryDto, errors: { 403: "BOOKINGS_OFF", 422: "INVALID_DATES | INVALID_GUESTS" } },
      c.availability,
    );
    this.post(
      "/booking/quote",
      {
        summary: "The price of the chosen rooms, with a quote token valid 15 minutes",
        description: "Priced on the server from the hotel's rooms (nexon Rooms prices and inventory).",
        query: AccountQueryDto,
        body: QuoteBodyDto,
        errors: { 409: "ROOMS_UNAVAILABLE", 422: "ROOM_COUNT | GUESTS_DONT_FIT | UNKNOWN_RATE | INVALID_DATES" },
      },
      c.quote,
    );
    this.post("/booking/enquiries", { summary: "A group or corporate enquiry (to the hotel)", query: AccountQueryDto, body: EnquiryBodyDto, response: { status: 201 } }, enquiries, c.enquiry);

    this.post(
      "/bookings",
      {
        summary: "Book: re-prices the quote, then a Razorpay order on the hotel's account (or confirmed for pay at hotel)",
        description: "Send an Idempotency-Key header: the same key again answers the same booking. The answer's accessToken is the only way to read it.",
        query: AccountQueryDto,
        body: CreateBookingBodyDto,
        headers: [{ name: "Idempotency-Key", description: "one per booking attempt" }],
        response: { status: 201 },
        errors: { 409: "QUOTE_EXPIRED | PRICE_CHANGED | ROOMS_UNAVAILABLE", 422: "INVALID_QUOTE | INVALID_GUEST | PAYMENT_OPTION", 503: "PAYMENT_UNAVAILABLE" },
      },
      booking,
      c.createBooking,
    );
    this.get(
      "/bookings/:ref",
      { summary: "A booking just made; checks the payment with Razorpay while it's unpaid", params: RefParamsDto, query: TokenQueryDto, errors: { 404: "BOOKING_NOT_FOUND" } },
      c.booking,
    );
    this.get(
      "/bookings/:ref/invoice",
      { summary: "The invoice of what was paid online (PDF)", params: RefParamsDto, query: TokenQueryDto, envelope: false, response: { description: "application/pdf" }, errors: { 404: "BOOKING_NOT_FOUND | INVOICE_NOT_FOUND" } },
      invoices,
      c.invoice,
    );
    this.post(
      "/bookings/:ref/payment-order",
      { summary: "A new Razorpay order for an unpaid booking", params: RefParamsDto, query: TokenQueryDto, errors: { 404: "BOOKING_NOT_FOUND", 409: "ALREADY_PAID | CANCELLED | ROOMS_UNAVAILABLE" } },
      booking,
      c.retryPayment,
    );

    this.post("/guest/otp", { summary: "Email a login code for a mobile number (ndid=all: Eazotel-wide)", query: GuestQueryDto, body: PhoneBodyDto, errors: { 404: "GUEST_NOT_FOUND", 429: "TOO_SOON | TOO_MANY_CODES" } }, codes, c.sendOtp);
    this.post("/guest/register", { summary: "Register and email a code (ndid=all: Eazotel-wide)", query: GuestQueryDto, body: RegisterBodyDto, errors: { 422: "INVALID_DETAILS", 429: "TOO_SOON | TOO_MANY_CODES" } }, codes, c.register);
    this.post("/guest/verify", { summary: "Check the code; answers a guest session", query: AccountQueryDto, body: VerifyBodyDto, errors: { 401: "INVALID_CODE | CODE_EXPIRED" } }, verify, c.verifyOtp);
    this.get("/guest/bookings", { summary: "The signed-in guest's bookings", query: AccountQueryDto, headers: AUTH_HEADER, errors: GUEST }, c.myBookings);
    this.get("/guest/bookings/:ref", { summary: "One of the guest's bookings", params: RefParamsDto, query: AccountQueryDto, headers: AUTH_HEADER, errors: GUEST }, c.myBooking);
    this.get(
      "/guest/bookings/:ref/invoice",
      { summary: "The invoice of one of the guest's bookings (PDF)", params: RefParamsDto, query: AccountQueryDto, headers: AUTH_HEADER, envelope: false, response: { description: "application/pdf" }, errors: { ...GUEST, 404: "BOOKING_NOT_FOUND | INVOICE_NOT_FOUND" } },
      invoices,
      c.myInvoice,
    );
    this.get(
      "/guest/bookings/:ref/cancellation",
      { summary: "What cancelling would cost", params: RefParamsDto, query: AccountQueryDto, headers: AUTH_HEADER, errors: { ...GUEST, 409: "CANCELLED | CANT_CANCEL" } },
      c.cancellation,
    );
    this.post(
      "/guest/bookings/:ref/cancel-otp",
      { summary: "Email a code to confirm the cancellation", params: RefParamsDto, query: AccountQueryDto, headers: AUTH_HEADER, errors: { ...GUEST, 429: "TOO_SOON" } },
      codes,
      c.cancelOtp,
    );
    this.post(
      "/guest/bookings/:ref/cancel",
      { summary: "Cancel with the code", params: RefParamsDto, query: AccountQueryDto, body: CancelBodyDto, headers: AUTH_HEADER, errors: { ...GUEST, 401: "INVALID_CODE | CODE_EXPIRED", 409: "OTP_REQUIRED | CANCELLED" } },
      verify,
      c.cancel,
    );
  }
}
