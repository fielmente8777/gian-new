import { pino } from "pino";

import { AppError } from "../../../shared/errors/app-error.js";
import type {
  AvailabilityResponse,
  BookingEnginePort,
  BookingSummary,
  CreateBookingResponse,
  PaymentOption,
  Property,
  Quote,
  QuoteRequest,
  RazorpayOrder,
} from "../../booking-engine/index.js";
import type { HotelBookingConfig } from "../config/hotel-booking.config.js";
import { MemorySessionStore } from "../repositories/session.repository.js";
import { AgentChatService } from "../services/agent-chat.service.js";
import type { AgentLlm, AnswerInput, ComposeInput, UnderstandInput } from "../services/agent-llm.js";
import { HotelBookingService } from "../services/hotel-booking.service.js";
import { EazotelBookingProvider } from "../providers/eazotel.provider.js";
import { emptyUnderstanding, type Understanding } from "../types/booking-state.types.js";

// Test doubles only. Mocked availability and prices exist here and nowhere else.

export const NOW = new Date("2026-12-09T06:00:00Z"); // 11:30 in India
export const silentLogger = pino({ level: "silent" });

export interface FakeRoom {
  id: string;
  name: string;
  nightly: number; // paise per room per night
  units: number;
  maxOccupancy: number;
  maxAdults: number;
}

interface FakeBooking {
  ref: string;
  token: string;
  status: CreateBookingResponse["status"];
  total: number;
  payNow: number;
  paid: number;
  checkIn: string;
  checkOut: string;
  idempotencyKey: string;
}

const refuse = (status: number, code: string, message = code) => new AppError(status, code, message);
const nightsOf = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** An in-memory booking engine with the same contract and error codes as gian-new's. */
export class FakeEngine implements BookingEnginePort {
  rooms: FakeRoom[] = [
    { id: "1", name: "Deluxe Room", nightly: 500000, units: 3, maxOccupancy: 3, maxAdults: 2 },
    { id: "2", name: "Lake View Suite", nightly: 900000, units: 1, maxOccupancy: 4, maxAdults: 3 },
  ];
  paymentOptions: PaymentOption[] = ["hotel"];
  bookingsEnabled = true;
  alternatives: { checkIn: string; checkOut: string }[] = [];
  /** added to every price from now on (a rate change between summary and booking) */
  priceBump = 0;
  /** next createBooking stores the booking, then fails like a timeout */
  failAfterCreate = false;
  quotes = new Map<string, { total: number; request: QuoteRequest }>();
  bookings: FakeBooking[] = [];
  calls = { availability: [] as string[], quote: 0, create: 0, retryPayment: 0 };
  private n = 0;

  async property(ndid: string, hid: string): Promise<Property> {
    if (hid === "missing") throw refuse(404, "PROPERTY_NOT_FOUND");
    return {
      ndid,
      hid,
      name: hid === "56369483" ? "Lake Palace Udaipur" : `Hotel ${hid}`,
      city: "Udaipur",
      region: "Rajasthan",
      address: "Lake road",
      photos: [],
      policies: { checkInTime: "14:00", checkOutTime: "11:00", lines: ["ID needed"] },
      contact: { phone: "+91 90000 00000", email: "stay@example.com" },
      bookingsEnabled: this.bookingsEnabled,
      enquiriesEnabled: true,
      hasOtherLocations: false,
      currency: "INR",
      timezone: "Asia/Kolkata",
      payment: { options: this.paymentOptions, partPercent: 25, methods: [] },
      taxSlabs: [{ upTo: null, rate: 18 }],
      extrasTaxRate: 18,
      limits: { maxRooms: 5, maxAdultsPerRoom: 2, maxChildrenPerRoom: 1, maxInfantsPerRoom: 1, childAgeMin: 2, childAgeMax: 12, maxNights: 30 },
      legal: {},
      promoEnabled: true,
    };
  }

  async availability(_ndid: string, _hid: string, checkIn: string, checkOut: string): Promise<AvailabilityResponse> {
    if (!this.bookingsEnabled) throw refuse(403, "BOOKINGS_OFF", "Direct bookings are paused for this property.");
    this.calls.availability.push(`${checkIn}>${checkOut}`);
    const nights = nightsOf(checkIn, checkOut);
    return {
      checkIn,
      checkOut,
      nights,
      minNights: 1,
      alternatives: this.rooms.every((r) => r.units === 0) ? this.alternatives : [],
      rooms: this.rooms.map((r) => ({
        room: { id: r.id, name: r.name, beds: "1 king", maxOccupancy: r.maxOccupancy, maxAdults: r.maxAdults, highlights: ["Wi-Fi"], amenities: [["Wi-Fi"]], photos: [{ url: `https://cdn/${r.id}.jpg` }] },
        unitsLeft: r.units,
        ratePlans: [
          {
            id: "standard",
            name: "Standard",
            mealPlan: "EP",
            cancellation: { refundable: true, text: "Free cancellation until 2 days before" },
            nightly: Array.from({ length: nights }, () => r.nightly + this.priceBump),
            baseOccupancy: 2,
            extraAdultPerNight: 0,
            childPerNight: 0,
          },
        ],
      })),
    };
  }

  async quote(_ndid: string, req: QuoteRequest): Promise<Quote> {
    this.calls.quote++;
    const sel = req.selections[0]!;
    const room = this.rooms.find((r) => r.id === sel.roomTypeId);
    if (!room) throw refuse(422, "UNKNOWN_RATE", "One of the chosen rooms is no longer offered.");
    if (room.units < sel.qty) throw refuse(409, "ROOMS_UNAVAILABLE", `${room.name} has no rooms left for these dates.`);
    const nights = nightsOf(req.checkIn, req.checkOut);
    const subtotal = (room.nightly + this.priceBump) * nights * sel.qty;
    const promoOk = req.promoCode === "MONSOON10";
    const discount = promoOk ? Math.round(subtotal * 0.1) : 0;
    const tax = Math.round((subtotal - discount) * 0.18);
    const total = subtotal - discount + tax;
    const token = `quote-token-${++this.n}-xxxxxxxxxxxxxxxx`;
    this.quotes.set(token, { total, request: req });
    return {
      lines: [{ kind: "room", label: `${room.name} × ${sel.qty}`, unitPrice: room.nightly + this.priceBump, quantity: nights * sel.qty, amount: subtotal }],
      subtotal,
      discount,
      tax,
      taxLabel: "18% GST",
      total,
      ...(req.promoCode ? { promo: { code: req.promoCode, applied: promoOk, message: promoOk ? "10% off your rooms" : "This code isn't valid." } } : {}),
      paymentPlans: this.paymentOptions.map((option) => ({
        option,
        payNow: option === "hotel" ? 0 : option === "part" ? Math.round(total * 0.25) : total,
        dueAtHotel: option === "hotel" ? total : option === "part" ? total - Math.round(total * 0.25) : 0,
      })),
      cancellation: { refundable: true, text: "Free cancellation until 2 days before" },
      quoteToken: token,
      expiresAt: new Date(NOW.getTime() + 15 * 60_000).toISOString(),
    };
  }

  async createBooking(_ndid: string, req: { quoteToken: string; paymentOption: PaymentOption; guest: { email: string } }, key: string): Promise<CreateBookingResponse> {
    this.calls.create++;
    const earlier = this.bookings.find((b) => b.idempotencyKey === key);
    if (earlier) return this.response(earlier);
    const quote = this.quotes.get(req.quoteToken);
    if (!quote) throw refuse(409, "QUOTE_EXPIRED", "Your booking session has expired.");
    const sel = quote.request.selections[0]!;
    const room = this.rooms.find((r) => r.id === sel.roomTypeId)!;
    if (room.units < sel.qty) throw refuse(409, "ROOMS_UNAVAILABLE", `${room.name} has no rooms left for these dates.`);
    // the engine re-prices the quote itself (not one of the agent's quote calls)
    const now = (await this.quote("x", quote.request)).total;
    this.calls.quote--;
    if (now !== quote.total) throw refuse(409, "PRICE_CHANGED", "The price for these dates has changed. Please review it.");
    const payNow = req.paymentOption === "hotel" ? 0 : req.paymentOption === "part" ? Math.round(quote.total * 0.25) : quote.total;
    if (payNow === 0) room.units -= sel.qty;
    const booking: FakeBooking = {
      ref: `B20261209${String(this.bookings.length + 1).padStart(5, "0")}`,
      token: `access-${this.bookings.length + 1}-xxxxxxxxxxxxxxxxxxxx`,
      status: payNow ? "pending_payment" : "confirmed",
      total: quote.total,
      payNow,
      paid: 0,
      checkIn: quote.request.checkIn,
      checkOut: quote.request.checkOut,
      idempotencyKey: key,
    };
    this.bookings.push(booking);
    if (this.failAfterCreate) {
      this.failAfterCreate = false;
      throw new Error("socket hang up");
    }
    return this.response(booking);
  }

  async booking(_ndid: string, ref: string, token: string): Promise<BookingSummary> {
    const b = this.bookings.find((x) => x.ref === ref && x.token === token);
    if (!b) throw refuse(404, "BOOKING_NOT_FOUND");
    return {
      bookingRef: b.ref,
      status: b.status,
      hid: "56369483",
      propertyName: "Lake Palace Udaipur",
      city: "Udaipur",
      checkIn: b.checkIn,
      checkOut: b.checkOut,
      nights: nightsOf(b.checkIn, b.checkOut),
      checkInTime: "14:00",
      checkOutTime: "11:00",
      roomsLabel: "1 × Deluxe Room",
      guestsLabel: "2 adults",
      guestName: "x",
      guestEmail: "x",
      extrasLabel: [],
      lines: [],
      tax: 0,
      taxLabel: "18% GST",
      total: b.total,
      paid: b.paid,
      due: b.total - b.paid,
      cancellation: { refundable: true, text: "Free cancellation until 2 days before" },
      contact: {},
      createdAt: NOW.toISOString(),
    };
  }

  async retryPayment(_ndid: string, ref: string): Promise<RazorpayOrder> {
    this.calls.retryPayment++;
    const b = this.bookings.find((x) => x.ref === ref)!;
    if (b.status === "confirmed") throw refuse(409, "ALREADY_PAID", "This booking is already paid.");
    b.status = "pending_payment";
    return { provider: "razorpay", keyId: "rzp_test_key", orderId: `order_${ref}_${this.calls.retryPayment}`, amount: b.payNow, currency: "INR" };
  }

  async invoice(_ndid: string, ref: string, token: string): Promise<{ filename: string; pdf: Buffer }> {
    const b = this.bookings.find((x) => x.ref === ref && x.token === token);
    if (!b) throw refuse(404, "BOOKING_NOT_FOUND", "No booking.");
    if (b.paid <= 0) throw refuse(404, "INVOICE_NOT_FOUND", "Nothing was paid online.");
    return { filename: `invoice-${ref}.pdf`, pdf: Buffer.from(`%PDF-fake ${ref}`) };
  }

  /** what Razorpay would report for the booking */
  settle(ref: string, outcome: "paid" | "failed") {
    const b = this.bookings.find((x) => x.ref === ref)!;
    if (outcome === "paid") {
      b.status = "confirmed";
      b.paid = b.payNow;
    } else b.status = "payment_failed";
  }

  private response(b: FakeBooking): CreateBookingResponse {
    return {
      bookingRef: b.ref,
      accessToken: b.token,
      status: b.status,
      ...(b.payNow ? { payment: { provider: "razorpay", keyId: "rzp_test_key", orderId: `order_${b.ref}`, amount: b.payNow, currency: "INR" } } : {}),
    };
  }
}

/**
 * A scripted AI: `understand` returns what the test queued for the next message (as if the
 * model read it), `compose` returns the facts as they are, `answer` echoes the question.
 */
export class ScriptedLlm implements AgentLlm {
  readonly queue: Partial<Understanding>[] = [];
  understood: UnderstandInput[] = [];
  answered: AnswerInput[] = [];
  composed: ComposeInput[] = [];

  next(u: Partial<Understanding>): this {
    this.queue.push(u);
    return this;
  }

  async understand(input: UnderstandInput): Promise<Understanding> {
    this.understood.push(input);
    const scripted = this.queue.shift() ?? {};
    return { ...emptyUnderstanding("other"), ...scripted };
  }

  async compose(input: ComposeInput): Promise<string> {
    this.composed.push(input);
    return input.facts.join(" ");
  }

  async answer(input: AnswerInput): Promise<string> {
    this.answered.push(input);
    return `ANSWER: ${input.message}`;
  }
}

export const config: HotelBookingConfig = {
  HOTEL_BOOKING_AGENT_ENABLED: true,
  HOTEL_BOOKING_AGENT_MODEL: "test",
  HOTEL_BOOKING_AGENT_DAILY_TURNS: 1000,
  HOTEL_BOOKING_ENGINE_URL: "https://engine.test",
};

export function setup(over: { config?: Partial<HotelBookingConfig>; chatbot?: boolean; engine?: FakeEngine; port?: BookingEnginePort } = {}) {
  const engine = over.engine ?? new FakeEngine();
  const llm = new ScriptedLlm();
  const store = new MemorySessionStore();
  // `port`: reach the fake engine another way (e.g. over HTTP); default: call it directly
  const provider = new EazotelBookingProvider({ engine: over.port ?? engine, now: () => NOW, sleep: async () => undefined });
  const service = new HotelBookingService(provider, silentLogger);
  const chats = new AgentChatService({
    service,
    store,
    llm,
    config: { ...config, ...over.config },
    logger: silentLogger,
    chatbotEnabled: async () => over.chatbot ?? true,
    now: () => NOW,
  });
  return { engine, llm, store, chats };
}
