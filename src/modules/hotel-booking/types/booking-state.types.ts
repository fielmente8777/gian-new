import type {
  AvailabilityResult,
  BookingStatus,
  GuestContact,
  Paise,
  PaymentOption,
  PaymentOrder,
  PriceLine,
  PaymentPlan,
  RoomOption,
} from "./booking-provider.types.js";

export const BOOKING_INTENTS = [
  "greeting",
  "search_rooms",
  "check_availability",
  "get_room_price",
  "compare_rooms",
  "select_room",
  "select_rate_plan",
  "apply_coupon",
  "initiate_booking",
  "provide_guest_details",
  "confirm_booking",
  "reject_booking",
  "payment_status",
  "booking_status",
  "modify_booking",
  "cancel_booking",
  "hotel_information",
  "booking_policy",
  "human_handover",
  "other",
] as const;
export type BookingIntent = (typeof BOOKING_INTENTS)[number];

export type BookingStep =
  | "collecting_stay"
  | "choosing_room"
  | "collecting_guest"
  | "awaiting_confirmation"
  | "awaiting_payment"
  | "confirmed"
  | "handed_over";

/** The price the guest saw in the summary, kept until they confirm (or it expires). */
export interface QuoteSnapshot {
  quoteToken: string;
  expiresAt: string;
  roomTypeId: string;
  ratePlanId: string;
  qty: number;
  promoCode?: string;
  lines: PriceLine[];
  subtotal: Paise;
  discount: Paise;
  tax: Paise;
  taxLabel: string;
  total: Paise;
  paymentPlans: PaymentPlan[];
  cancellationText: string;
  /** the search it was priced for; a changed stay makes it stale */
  searchKey: string;
}

/** "Here is your summary: shall I book it?" Only a later message can answer it. */
export interface PendingConfirmation {
  id: string;
  /** the turn the summary was shown in */
  turn: number;
  quoteToken: string;
  total: Paise;
  paymentOption: PaymentOption;
  createdAt: string;
}

export interface BookingRecord {
  bookingRef: string;
  /** server-side only: never sent to the browser or to the AI model */
  accessToken: string;
  status: BookingStatus;
  paymentOption: PaymentOption;
  payNow: Paise;
  total: Paise;
  order?: PaymentOrder;
  createdAt: string;
}

/**
 * Everything the agent remembers about one guest's booking chat. One per chat session,
 * keyed by (ndid, hid, session): never shared between guests or hotels.
 */
export interface BookingState {
  step: BookingStep;
  intent: BookingIntent | null;
  turn: number;

  checkIn?: string;
  checkOut?: string;
  adults?: number;
  children?: number;
  childAges?: number[];
  /** rooms the guest asked for; else worked out from the hotel's per-room limits */
  rooms?: number;

  /** the stay the offered rooms were searched for */
  searchKey?: string;
  availableRooms?: RoomOption[];
  alternatives?: AvailabilityResult["alternatives"];

  selectedRoomId?: string;
  selectedRatePlanId?: string;
  promoCode?: string;
  paymentOption?: PaymentOption;
  quote?: QuoteSnapshot;

  guestDetails?: Partial<GuestContact>;
  specialRequests?: string;

  pendingConfirmation?: PendingConfirmation;
  customerConfirmation: boolean;

  booking?: BookingRecord;
  paymentStatus?: "pending" | "paid" | "failed" | "not_required";
  bookingStatus?: BookingStatus;

  handover?: { reason: string; at: string };
}

export const initialBookingState = (): BookingState => ({
  step: "collecting_stay",
  intent: null,
  turn: 0,
  customerConfirmation: false,
});

/** What the AI understood from one guest message. Every field is checked before it is used. */
export interface Understanding {
  intent: BookingIntent;
  checkIn: string | null;
  checkOut: string | null;
  nights: number | null;
  adults: number | null;
  children: number | null;
  childAges: number[] | null;
  rooms: number | null;
  /** the room type id from the offered list, as the AI matched it */
  roomTypeId: string | null;
  ratePlanId: string | null;
  promoCode: string | null;
  paymentOption: PaymentOption | null;
  fullName: string | null;
  phone: string | null;
  email: string | null;
  specialRequests: string | null;
  confirmation: "yes" | "no" | null;
  /** the guest's language, to reply in it ("english", "hindi", "hinglish", …) */
  language: string;
}

export const emptyUnderstanding = (intent: BookingIntent = "other"): Understanding => ({
  intent,
  checkIn: null,
  checkOut: null,
  nights: null,
  adults: null,
  children: null,
  childAges: null,
  rooms: null,
  roomTypeId: null,
  ratePlanId: null,
  promoCode: null,
  paymentOption: null,
  fullName: null,
  phone: null,
  email: null,
  specialRequests: null,
  confirmation: null,
  language: "english",
});

/** Buttons in the chat window: exact choices, so nothing has to be guessed from text. */
export type ChatAction =
  | { type: "select_room"; roomTypeId: string; ratePlanId: string }
  | { type: "choose_payment"; paymentOption: PaymentOption }
  | { type: "confirm_booking"; confirmationId: string }
  | { type: "reject_booking" }
  | { type: "payment_submitted" }
  | { type: "payment_dismissed" }
  | { type: "retry_payment" }
  | { type: "new_search" };

/** Something the chat window draws from provider data (never from AI text). */
export type ChatCard =
  | {
      type: "rooms";
      checkIn: string;
      checkOut: string;
      nights: number;
      roomsNeeded: number;
      rooms: {
        roomTypeId: string;
        name: string;
        beds: string;
        maxOccupancy: number;
        photo?: string;
        highlights: string[];
        unitsLeft: number;
        fits: boolean;
        ratePlans: { ratePlanId: string; name: string; mealLabel: string; stayPrice: Paise; refundable: boolean; cancellationText: string }[];
      }[];
    }
  | { type: "alternatives"; dates: { checkIn: string; checkOut: string }[] }
  | {
      type: "summary";
      confirmationId: string;
      hotelName: string;
      checkIn: string;
      checkOut: string;
      nights: number;
      guestsLabel: string;
      roomName: string;
      ratePlanName: string;
      roomsCount: number;
      lines: PriceLine[];
      subtotal: Paise;
      discount: Paise;
      tax: Paise;
      taxLabel: string;
      total: Paise;
      paymentOption: PaymentOption;
      payNow: Paise;
      dueAtHotel: Paise;
      cancellationText: string;
      guest: { fullName: string; phone: string; email: string };
      expiresAt: string;
    }
  | { type: "payment_options"; options: { option: PaymentOption; payNow: Paise; dueAtHotel: Paise }[] }
  | { type: "payment"; bookingRef: string; order: PaymentOrder; guest: { name: string; email: string; phone: string }; hotelName: string }
  | {
      type: "booking";
      bookingRef: string;
      status: BookingStatus;
      checkIn: string;
      checkOut: string;
      total: Paise;
      paid: Paise;
      due: Paise;
      /** an invoice can be downloaded (paid online) */
      invoice?: boolean;
    }
  | { type: "handover"; contact: { phone?: string; whatsapp?: string; email?: string } }
  | { type: "quick_replies"; options: string[] };

/** A chat message as stored and as the chat window shows it. */
export interface ChatMessage {
  role: "guest" | "agent";
  text: string;
  cards?: ChatCard[];
  at: string;
}
