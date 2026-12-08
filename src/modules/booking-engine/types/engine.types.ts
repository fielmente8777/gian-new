/**
 * The public booking API contract: exactly the shapes the booking engine (bookingengine repo,
 * src/types/engine.ts) expects. Keep the two files identical apart from this header.
 *
 * - Money is integer paise (₹1 = 100). Never floats of rupees.
 * - Dates are property-local calendar dates "YYYY-MM-DD". A night belongs to its start date.
 * - Times that matter to a guest (free cancellation deadline) are ISO date-times with offset.
 */

export type Paise = number;
export type ISODate = string;

export type PaymentOption = "full" | "part" | "hotel";

export interface Photo {
  url: string;
  caption?: string;
}

export interface TaxSlab {
  /** Slab applies when the charged night price is at most this. null = no upper limit. */
  upTo: Paise | null;
  /** Percent, e.g. 5 or 18. */
  rate: number;
}

export interface PropertyPolicies {
  checkInTime: string; // "14:00"
  checkOutTime: string; // "11:00"
  lines: string[];
}

export interface PaymentSettings {
  options: PaymentOption[];
  /** Fixed deposit for "pay part now". Used when set. */
  partAmount?: Paise;
  /** Percent deposit for "pay part now", when partAmount is not set. */
  partPercent?: number;
  /** Shown as text: "Visa · Mastercard · UPI". */
  methods: string[];
}

export interface Property {
  ndid: string;
  hid: string;
  name: string;
  logoUrl?: string;
  /** Big heading on the property page, e.g. "Your Jaipur story starts here." */
  tagline?: string;
  /** Chip next to the heading, e.g. "Heritage hotel". */
  category?: string;
  city: string;
  region: string;
  address: string;
  /** Small text in the header, e.g. "Jaipur / Heritage stays". */
  breadcrumb?: string;
  photos: Photo[];
  overview?: { title: string; body: string };
  highlights?: string[];
  location?: { area?: string; mapsUrl?: string };
  policies: PropertyPolicies;
  contact: { phone?: string; whatsapp?: string; email?: string };
  /** Verified reviews only. The section is hidden when absent. */
  reviews?: { author: string; text: string; date?: string }[];
  bookingsEnabled: boolean;
  enquiriesEnabled: boolean;
  /** True when the hotel group has more than one property (shows "Choose a location"). */
  hasOtherLocations: boolean;
  currency: "INR";
  timezone: string;
  brandColor?: string;
  payment: PaymentSettings;
  taxSlabs: TaxSlab[];
  /** Tax percent applied to extras (pickup, breakfast). */
  extrasTaxRate: number;
  limits: {
    maxRooms: number;
    maxAdultsPerRoom: number;
    maxChildrenPerRoom: number;
    maxInfantsPerRoom: number;
    childAgeMin: number;
    childAgeMax: number;
    maxNights: number;
  };
  legal: { privacyUrl?: string; termsUrl?: string };
  /** The hotel's own policy texts (plain text, paragraphs split by blank lines). Absent = section hidden. */
  policyTexts?: { privacy?: string; terms?: string; cancellation?: string };
  /** The hotel's social pages, shown in the footer. */
  social?: { kind: SocialKind; url: string }[];
  /** A Google Maps embed link (https://www.google.com/maps/embed?...). Absent = a directions link only. */
  mapEmbedUrl?: string;
  /** Places near the hotel for "Find us": "Kashi Vishwanath Temple · 2 min". */
  nearby?: { name: string; time?: string }[];
  /** True when the hotel has promo codes, so the coupon field is shown. */
  promoEnabled?: boolean;
  /** Public offers the guest can copy into the coupon field. */
  offers?: { code: string; text: string }[];
}

export type SocialKind = "instagram" | "facebook" | "youtube" | "whatsapp" | "google" | "tripadvisor" | "linkedin" | "twitter";

export interface PropertyLocation {
  hid: string;
  name: string;
  city: string;
  region: string;
  category?: string;
  photo?: Photo;
}

/** A hotel in the Eazotel-wide search on the engine's home page. */
export interface HotelHit extends PropertyLocation {
  ndid: string;
}

export interface RoomType {
  id: string;
  name: string;
  sizeSqm?: number;
  beds: string;
  maxOccupancy: number;
  maxAdults: number;
  /** Short list for the card: "Wi-Fi · Air conditioning · Ensuite bathroom". */
  highlights: string[];
  /** Full amenities for the room details screen, grouped in lines. */
  amenities: string[][];
  description?: string;
  policyNote?: string;
  /** Soft chip on the card, e.g. "Spacious heritage stay". */
  tag?: string;
  photos: Photo[];
}

export interface CancellationTerms {
  refundable: boolean;
  /** Free cancellation ends at this moment (property time). Absent = non-refundable. */
  freeUntil?: string;
  /** Guest-facing text generated from the same policy tiers on the server. */
  text: string;
}

export interface RatePlan {
  id: string;
  name: string;
  /** Soft chip, e.g. "Save 10%" or "Breakfast for 2". */
  badge?: string;
  mealPlan: "EP" | "CP" | "MAP" | "AP";
  cancellation: CancellationTerms;
  /** Price per night for base occupancy, one entry per night of the stay. */
  nightly: Paise[];
  /** Price before the offer, per night, when there is an offer. */
  strikeNightly?: Paise[];
  baseOccupancy: number;
  extraAdultPerNight: Paise;
  childPerNight: Paise;
}

export interface RoomAvailability {
  room: RoomType;
  /** Rooms of this type that can still be sold for every night of the stay. */
  unitsLeft: number;
  /** First check-in date with availability, when sold out for the searched dates. */
  nextAvailable?: ISODate;
  ratePlans: RatePlan[];
}

export interface AvailabilityResponse {
  checkIn: ISODate;
  checkOut: ISODate;
  nights: number;
  rooms: RoomAvailability[];
  /** Nearby dates with rooms, offered when nothing is free. */
  alternatives: { checkIn: ISODate; checkOut: ISODate }[];
  /** Minimum nights required for this check-in date. */
  minNights: number;
}

export interface CalendarDay {
  date: ISODate;
  /** False when every room type is sold out or closed that night. */
  available: boolean;
  minNights: number;
}

export interface Extra {
  id: string;
  name: string;
  description: string;
  pricing: "per_stay" | "per_night" | "per_adult_per_night";
  price: Paise;
  /** Extra detail the guest must type, e.g. a flight number for a pickup. */
  needs?: "flight_number";
}

export interface RoomGuests {
  adults: number;
  children: number;
  childAges: (number | null)[];
  infants: number;
}

export interface Selection {
  roomTypeId: string;
  ratePlanId: string;
  qty: number;
}

export interface QuoteRequest {
  hid: string;
  checkIn: ISODate;
  checkOut: ISODate;
  rooms: RoomGuests[];
  selections: Selection[];
  extras: string[];
  promoCode?: string;
}

export interface QuoteLine {
  kind: "room" | "extra";
  label: string;
  /** e.g. "₹6,750 × 2 nights" is built from these. */
  unitPrice?: Paise;
  quantity?: number;
  amount: Paise;
}

export interface PaymentPlan {
  option: PaymentOption;
  payNow: Paise;
  dueAtHotel: Paise;
}

export interface Quote {
  lines: QuoteLine[];
  subtotal: Paise;
  discount: Paise;
  tax: Paise;
  /** "5%" when every taxed line used one rate, otherwise "GST". */
  taxLabel: string;
  total: Paise;
  promo?: { code: string; applied: boolean; message: string };
  paymentPlans: PaymentPlan[];
  cancellation: CancellationTerms & { chargeAfterDeadline?: Paise };
  /** Signed by the server, valid until expiresAt. Sent back when booking. */
  quoteToken: string;
  expiresAt: string;
}

export interface GuestDetails {
  /** First and last name together, as the hotel sees it. */
  fullName: string;
  firstName?: string;
  lastName?: string;
  /** Country of residence (needed for foreign guests' C-Form). */
  country?: string;
  email: string;
  phone: string;
  otherGuests: string[];
  arrivalTime?: string;
  specialRequests?: string;
  companyName?: string;
  gstNumber?: string;
  extraDetails?: Record<string, string>;
}

export interface CreateBookingRequest {
  hid: string;
  quoteToken: string;
  paymentOption: PaymentOption;
  guest: GuestDetails;
}

export interface RazorpayOrder {
  provider: "razorpay";
  keyId: string;
  orderId: string;
  amount: Paise;
  currency: "INR";
}

export type BookingStatus =
  | "pending_payment"
  | "confirmed"
  | "payment_failed"
  | "cancelled"
  | "expired";

export interface CreateBookingResponse {
  bookingRef: string;
  /**
   * Secret for reading this one booking right after it is made (processing and
   * confirmation screens). Booking refs are guessable, so the ref alone must never
   * be enough to read or cancel a booking.
   */
  accessToken: string;
  status: BookingStatus;
  /** Present when money is due now. Absent for pay-at-hotel. */
  payment?: RazorpayOrder;
}

export interface BookingSummary {
  bookingRef: string;
  /** the hotel account, so an Eazotel-wide list can open the booking at its hotel */
  ndid?: string;
  status: BookingStatus;
  hid: string;
  propertyName: string;
  city: string;
  photo?: Photo;
  checkIn: ISODate;
  checkOut: ISODate;
  nights: number;
  checkInTime: string;
  checkOutTime: string;
  roomsLabel: string;
  guestsLabel: string;
  guestName: string;
  guestEmail: string;
  extrasLabel: string[];
  lines: QuoteLine[];
  tax: Paise;
  taxLabel: string;
  total: Paise;
  paid: Paise;
  due: Paise;
  cancellation: CancellationTerms & { chargeAfterDeadline?: Paise };
  contact: { phone?: string; whatsapp?: string; mapsUrl?: string };
  createdAt: string;
}

export interface CancellationPreview {
  bookingRef: string;
  withinFreeWindow: boolean;
  freeUntil?: string;
  amountPaid: Paise;
  fee: Paise;
  refund: Paise;
  balanceWaived: Paise;
  note: string;
}

export interface GuestSession {
  token: string;
  phone: string;
  name?: string;
  email?: string;
  expiresAt: string;
}

export interface EnquiryRequest {
  hid: string;
  type: "corporate" | "group" | "wedding" | "other";
  fullName: string;
  email: string;
  phone: string;
  company?: string;
  dates: string;
  roomsGuests: string;
  requirements?: string;
}

/** The error body every gian-new endpoint uses. */
export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
  };
}
