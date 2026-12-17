import type {
  AvailabilityResponse,
  BookingSummary,
  CreateBookingRequest,
  CreateBookingResponse,
  Property,
  Quote,
  QuoteRequest,
  RazorpayOrder,
  RoomGuests,
} from "./engine.types.js";

/**
 * What other modules (the AI booking agent) may do with the booking engine, in-process.
 * Every call runs the same services as the public API, so pricing, inventory holds,
 * idempotency and Razorpay checks stay in one place. Errors are the engine's own
 * AppErrors (stable `code`: PRICE_CHANGED, ROOMS_UNAVAILABLE, BOOKINGS_OFF, …).
 */
export interface BookingEnginePort {
  property(ndid: string, hid: string): Promise<Property>;
  availability(ndid: string, hid: string, checkIn: string, checkOut: string, rooms: RoomGuests[]): Promise<AvailabilityResponse>;
  /** server price + a quote token valid 15 minutes */
  quote(ndid: string, request: QuoteRequest): Promise<Quote>;
  /** re-prices the quote; the same idempotency key answers the same booking */
  createBooking(ndid: string, request: CreateBookingRequest, idempotencyKey: string): Promise<CreateBookingResponse>;
  /** a booking made with this access token; asks Razorpay while it is unpaid */
  booking(ndid: string, ref: string, accessToken: string): Promise<BookingSummary>;
  /** a new Razorpay order for an unpaid booking */
  retryPayment(ndid: string, ref: string, accessToken: string): Promise<RazorpayOrder>;
  /** the PDF invoice of what was paid online (INVOICE_NOT_FOUND when nothing was) */
  invoice(ndid: string, ref: string, accessToken: string): Promise<EngineInvoice>;
}

/** An invoice PDF and the file name to save it as. */
export interface EngineInvoice {
  filename: string;
  pdf: Buffer;
}
