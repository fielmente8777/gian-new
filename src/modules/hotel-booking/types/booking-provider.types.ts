/**
 * The booking agent's own view of a booking engine. Every provider (Eazotel's engine today;
 * another engine only once its official API and credentials exist) is normalized into these
 * shapes, so the tools, the graph and the chat never see a provider's raw responses.
 *
 * Money is integer paise (₹1 = 100). Dates are property-local "YYYY-MM-DD".
 */

export type Paise = number;
export type PaymentOption = "full" | "part" | "hotel";
export type MealPlan = "EP" | "CP" | "MAP" | "AP";

/** Which hotel a call is for. Always from the chat session, never from the AI model. */
export interface Tenant {
  ndid: string;
  hid: string;
  /** the request's id, so every log line of one guest message can be found together */
  requestId: string;
}

export interface GuestsPerRoom {
  adults: number;
  children: number;
  /** one per child; null = not given */
  childAges: (number | null)[];
  infants: number;
}

export interface StayRequest {
  checkIn: string;
  checkOut: string;
  rooms: GuestsPerRoom[];
}

export interface HotelInfo {
  name: string;
  city: string;
  address: string;
  timezone: string;
  currency: "INR";
  bookingsEnabled: boolean;
  checkInTime: string;
  checkOutTime: string;
  policyLines: string[];
  cancellationPolicy?: string;
  highlights: string[];
  overview?: string;
  contact: { phone?: string; whatsapp?: string; email?: string };
  mapsUrl?: string;
  paymentOptions: PaymentOption[];
  partPercent?: number;
  promoEnabled: boolean;
  offers: { code: string; text: string }[];
  limits: {
    maxRooms: number;
    maxAdultsPerRoom: number;
    maxChildrenPerRoom: number;
    maxInfantsPerRoom: number;
    childAgeMin: number;
    childAgeMax: number;
    maxNights: number;
  };
}

export interface RatePlanOption {
  ratePlanId: string;
  name: string;
  mealPlan: MealPlan;
  /** "Room only", "Breakfast included", … */
  mealLabel: string;
  /** one room, every night, base occupancy, before tax and extra guests */
  nightly: Paise[];
  /** nightly summed: one room for the whole stay, before tax */
  stayPrice: Paise;
  refundable: boolean;
  cancellationText: string;
}

export interface RoomOption {
  roomTypeId: string;
  name: string;
  beds: string;
  sizeSqm?: number;
  maxOccupancy: number;
  maxAdults: number;
  highlights: string[];
  amenities: string[];
  description?: string;
  photos: string[];
  /** rooms of this type left for every night of the stay */
  unitsLeft: number;
  nextAvailable?: string;
  ratePlans: RatePlanOption[];
}

export interface AvailabilityResult {
  checkIn: string;
  checkOut: string;
  nights: number;
  rooms: RoomOption[];
  /** nearby dates with rooms, when everything is sold out */
  alternatives: { checkIn: string; checkOut: string }[];
}

export interface RoomTypeInfo {
  roomTypeId: string;
  name: string;
  beds: string;
  sizeSqm?: number;
  maxOccupancy: number;
  maxAdults: number;
  highlights: string[];
  amenities: string[];
  description?: string;
  photos: string[];
}

export interface RoomSelection {
  roomTypeId: string;
  ratePlanId: string;
  /** how many rooms of this type (one per guest group) */
  qty: number;
}

export interface PriceLine {
  label: string;
  unitPrice?: Paise;
  quantity?: number;
  amount: Paise;
}

export interface PaymentPlan {
  option: PaymentOption;
  payNow: Paise;
  dueAtHotel: Paise;
}

/** A price from the provider. Only this is ever shown or booked: the AI never computes one. */
export interface PriceQuote {
  quoteToken: string;
  expiresAt: string;
  currency: "INR";
  lines: PriceLine[];
  subtotal: Paise;
  discount: Paise;
  tax: Paise;
  taxLabel: string;
  total: Paise;
  promo?: { code: string; applied: boolean; message: string };
  paymentPlans: PaymentPlan[];
  cancellationText: string;
  refundable: boolean;
}

export interface CouponResult {
  code: string;
  applied: boolean;
  message: string;
  discount: Paise;
  total: Paise;
}

export interface GuestContact {
  fullName: string;
  phone: string;
  email: string;
}

export interface CreateBookingInput {
  quoteToken: string;
  paymentOption: PaymentOption;
  guest: GuestContact;
  specialRequests?: string;
}

export type BookingStatus = "pending_payment" | "confirmed" | "payment_failed" | "cancelled" | "expired";

/** What the guest's browser needs to open the payment window. Never a secret. */
export interface PaymentOrder {
  provider: "razorpay";
  keyId: string;
  orderId: string;
  amount: Paise;
  currency: "INR";
}

export interface BookingResult {
  bookingRef: string;
  /** reads this one booking; kept in the chat session on the server, never shown in a reply */
  accessToken: string;
  status: BookingStatus;
  payment?: PaymentOrder;
}

export interface BookingDetails {
  bookingRef: string;
  status: BookingStatus;
  propertyName: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  checkInTime: string;
  checkOutTime: string;
  roomsLabel: string;
  guestsLabel: string;
  lines: PriceLine[];
  tax: Paise;
  taxLabel: string;
  total: Paise;
  paid: Paise;
  due: Paise;
  cancellationText: string;
}

export interface PaymentVerification {
  bookingRef: string;
  status: BookingStatus;
  /** true only when the provider itself says the money arrived */
  paid: boolean;
  amountPaid: Paise;
  due: Paise;
}

/** What a provider can do; the agent offers only these. */
export interface ProviderCapabilities {
  coupons: boolean;
  onlinePayment: boolean;
  /** cancel from the chat (false: the guest is sent to the engine's own cancel screen) */
  cancel: boolean;
  modify: boolean;
  /** a paid booking's PDF invoice can be downloaded from the chat (getInvoice) */
  invoice?: boolean;
}

/**
 * A booking engine the agent can book through. A method the provider can't do throws
 * ProviderError("NOT_SUPPORTED"); check `capabilities` first.
 */
export interface BookingProvider {
  readonly name: string;
  readonly capabilities: ProviderCapabilities;
  getHotelDetails(t: Tenant): Promise<HotelInfo>;
  getRoomTypes(t: Tenant): Promise<RoomTypeInfo[]>;
  checkAvailability(t: Tenant, stay: StayRequest): Promise<AvailabilityResult>;
  getRatePlans(t: Tenant, stay: StayRequest, roomTypeId: string): Promise<RatePlanOption[]>;
  getPricing(t: Tenant, stay: StayRequest, selection: RoomSelection, promoCode?: string): Promise<PriceQuote>;
  validateCoupon(t: Tenant, stay: StayRequest, selection: RoomSelection, code: string): Promise<CouponResult>;
  createBooking(t: Tenant, input: CreateBookingInput, idempotencyKey: string): Promise<BookingResult>;
  getBookingDetails(t: Tenant, bookingRef: string, accessToken: string): Promise<BookingDetails>;
  getPaymentLink(t: Tenant, bookingRef: string, accessToken: string): Promise<PaymentOrder>;
  verifyPayment(t: Tenant, bookingRef: string, accessToken: string): Promise<PaymentVerification>;
  cancelBooking(t: Tenant, bookingRef: string, accessToken: string): Promise<never>;
  modifyBooking(t: Tenant, bookingRef: string, accessToken: string): Promise<never>;
  /** the PDF invoice of what was paid online; left out when the engine has none */
  getInvoice?(t: Tenant, bookingRef: string, accessToken: string): Promise<InvoicePdf>;
}

export interface InvoicePdf {
  filename: string;
  pdf: Buffer;
}
