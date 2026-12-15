import { AppError } from "../../../shared/errors/app-error.js";
import type {
  AvailabilityResponse,
  BookingEnginePort,
  BookingSummary,
  CreateBookingResponse,
  EngineInvoice,
  Property,
  Quote,
  QuoteRequest,
  RazorpayOrder,
  RoomGuests,
} from "../../booking-engine/index.js";
import { ProviderError } from "../errors/hotel-booking.errors.js";

type CreateBookingRequest = Parameters<BookingEnginePort["createBooking"]>[1];

export interface HttpBookingEngineOptions {
  /** e.g. https://gn.eazotel.com/api/v1 or http://localhost:8000/api/v1 (HOTEL_BOOKING_API_URL) */
  baseUrl: string;
  /** per HTTP call; the provider's own 15 s / 30 s budget still applies on top */
  timeoutMs?: number;
  /** tests pass a fake */
  fetch?: typeof fetch;
}

/**
 * The booking engine over its PUBLIC HTTP API: the same endpoints the booking engine website
 * calls (/public/booking/property, /availability, /quote, /public/bookings …), so the chat books
 * exactly like a guest on the website would. Used when HOTEL_BOOKING_API_URL is set; otherwise
 * the agent calls the booking-engine module in-process.
 *
 * Only these six fixed routes exist here, on the configured base URL: the AI model never chooses
 * a URL. Ids are sent as query values or encoded path segments. Errors keep the engine's stable
 * code and message (PRICE_CHANGED, ROOMS_UNAVAILABLE, BOOKINGS_OFF …). Nothing here is logged:
 * the access token travels in the query string exactly as the website sends it.
 */
export class HttpBookingEngine implements BookingEnginePort {
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly fetcher: typeof fetch;

  constructor(options: HttpBookingEngineOptions) {
    this.base = options.baseUrl.replace(/\/+$/, "");
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.fetcher = options.fetch ?? fetch;
  }

  property(ndid: string, hid: string): Promise<Property> {
    return this.call("GET", "/public/booking/property", { ndid, hid });
  }

  availability(ndid: string, hid: string, checkIn: string, checkOut: string, rooms: RoomGuests[]): Promise<AvailabilityResponse> {
    return this.call("GET", "/public/booking/availability", { ndid, hid, checkIn, checkOut, rooms: HttpBookingEngine.occupancy(rooms) });
  }

  quote(ndid: string, request: QuoteRequest): Promise<Quote> {
    return this.call("POST", "/public/booking/quote", { ndid }, request);
  }

  createBooking(ndid: string, request: CreateBookingRequest, idempotencyKey: string): Promise<CreateBookingResponse> {
    return this.call("POST", "/public/bookings", { ndid }, request, { "Idempotency-Key": idempotencyKey });
  }

  booking(ndid: string, ref: string, accessToken: string): Promise<BookingSummary> {
    return this.call("GET", `/public/bookings/${encodeURIComponent(ref)}`, { ndid, token: accessToken });
  }

  retryPayment(ndid: string, ref: string, accessToken: string): Promise<RazorpayOrder> {
    return this.call("POST", `/public/bookings/${encodeURIComponent(ref)}/payment-order`, { ndid, token: accessToken });
  }

  /** The invoice PDF (GET /public/bookings/:ref/invoice): a file, not the JSON envelope. */
  async invoice(ndid: string, ref: string, accessToken: string): Promise<EngineInvoice> {
    const url = `${this.base}/public/bookings/${encodeURIComponent(ref)}/invoice?${new URLSearchParams({ ndid, token: accessToken }).toString()}`;
    let res: Response;
    try {
      res = await this.fetcher(url, { headers: { accept: "application/pdf" }, signal: AbortSignal.timeout(this.timeoutMs), redirect: "error" });
    } catch (err) {
      throw (err as Error)?.name === "TimeoutError" ? ProviderError.timeout() : ProviderError.unavailable();
    }
    if (res.ok && (res.headers.get("content-type") ?? "").includes("application/pdf")) {
      return { filename: `invoice-${ref}.pdf`, pdf: Buffer.from(await res.arrayBuffer()) };
    }
    const json = (await res.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown } } | null;
    const code = typeof json?.error?.code === "string" ? json.error.code : null;
    if (!code || res.status === 429 || res.status >= 500) throw ProviderError.unavailable();
    throw new AppError(res.status, code, typeof json?.error?.message === "string" ? json.error.message : "The booking engine refused the request.");
  }

  /** The availability route's `rooms` value: adults-childAges(dot separated)-infants, rooms joined by _ */
  static occupancy(rooms: RoomGuests[]): string {
    return rooms.map((r) => `${r.adults}-${r.childAges.map((a) => a ?? 0).join(".")}-${r.infants}`).join("_");
  }

  private async call<T>(method: "GET" | "POST", path: string, query: Record<string, string>, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const url = `${this.base}${path}?${new URLSearchParams(query).toString()}`;
    let res: Response;
    try {
      res = await this.fetcher(url, {
        method,
        headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: "error",
      });
    } catch (err) {
      // network down, DNS, refused, or our own timeout: the engine may or may not have acted
      throw (err as Error)?.name === "TimeoutError" ? ProviderError.timeout() : ProviderError.unavailable();
    }
    const json = (await res.json().catch(() => null)) as { success?: boolean; data?: unknown; error?: { code?: unknown; message?: unknown } } | null;
    if (res.ok && json?.success === true) return json.data as T;
    const code = typeof json?.error?.code === "string" ? json.error.code : null;
    // a 429 (rate limit) or 5xx is the engine being unavailable; a coded 4xx is its answer
    if (!code || res.status === 429 || res.status >= 500) throw ProviderError.unavailable();
    throw new AppError(res.status, code, typeof json?.error?.message === "string" ? json.error.message : "The booking engine refused the request.");
  }
}
