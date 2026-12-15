import type { GuestContact, GuestsPerRoom, HotelInfo, PaymentOption, RoomOption, StayRequest } from "../types/booking-provider.types.js";
import type { BookingState, Understanding } from "../types/booking-state.types.js";
import { StayDates } from "./stay-dates.js";

/** Bookings open up to this many days ahead (the engine's own limit). */
export const MAX_DAYS_AHEAD = 500;
/** A quote is re-priced when it has less than this left (the engine's quotes last 15 min). */
export const QUOTE_SAFETY_MS = 60_000;

export interface MergeResult {
  state: BookingState;
  /** guest-facing reasons why something they said was not used */
  problems: string[];
}

const PHONE_PREFIX = /^(?:\+?91|0)(?=\d{10}$)/;

/** Indian mobile → "+91 9876543210"; null when it isn't 10 digits. Same rule as the engine. */
export function normalizePhone(value: string): string | null {
  const digits = value.replace(/\D/g, "").replace(PHONE_PREFIX, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91 ${digits}` : null;
}

export function normalizeEmail(value: string): string | null {
  const email = value.trim().toLowerCase();
  return email.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

export function normalizeName(value: string): string | null {
  const name = value.replace(/\s+/g, " ").trim();
  return name.length >= 2 && name.length <= 120 && /\p{L}/u.test(name) ? name : null;
}

const sameStay = (a: BookingState, b: BookingState) =>
  a.checkIn === b.checkIn &&
  a.checkOut === b.checkOut &&
  a.adults === b.adults &&
  (a.children ?? 0) === (b.children ?? 0) &&
  JSON.stringify(a.childAges ?? []) === JSON.stringify(b.childAges ?? []) &&
  a.rooms === b.rooms;

/** Drops everything a new search or a new choice makes stale. */
export function invalidate(state: BookingState, what: "stay" | "selection" | "guest"): BookingState {
  const next: BookingState = { ...state, customerConfirmation: false };
  delete next.pendingConfirmation;
  if (what === "stay" || what === "selection") delete next.quote;
  if (what === "stay") {
    delete next.searchKey;
    delete next.availableRooms;
    delete next.alternatives;
  }
  return next;
}

/**
 * Puts what the guest said into the booking, field by field. Anything invalid is left out
 * and explained in `problems`; a changed stay drops the old search, quote and confirmation.
 */
export function mergeUnderstanding(previous: BookingState, u: Understanding, hotel: HotelInfo, today: string): MergeResult {
  const problems: string[] = [];
  let s: BookingState = { ...previous, intent: u.intent };
  const lastDay = StayDates.addDays(today, MAX_DAYS_AHEAD);

  // ---- dates
  let checkIn = s.checkIn;
  let checkOut = s.checkOut;
  if (u.checkIn !== null) {
    if (!StayDates.isDate(u.checkIn)) problems.push("I couldn't read the check-in date.");
    else if (u.checkIn < today) problems.push("The check-in date can't be in the past.");
    else if (u.checkIn > lastDay) problems.push(`Bookings open up to ${MAX_DAYS_AHEAD} days ahead.`);
    else {
      checkIn = u.checkIn;
      // a new check-in keeps the old check-out only if it still comes after it
      if (checkOut && checkOut <= checkIn && u.checkOut === null && u.nights === null) checkOut = undefined;
    }
  }
  if (u.checkOut !== null) {
    if (!StayDates.isDate(u.checkOut)) problems.push("I couldn't read the check-out date.");
    else if (checkIn && u.checkOut <= checkIn) problems.push("Check-out has to be after check-in.");
    else checkOut = u.checkOut;
  } else if (u.nights !== null && checkIn) {
    if (Number.isInteger(u.nights) && u.nights >= 1) checkOut = StayDates.addDays(checkIn, u.nights);
    else problems.push("How many nights would you like to stay?");
  }
  if (checkIn && checkOut && StayDates.nights(checkIn, checkOut) > hotel.limits.maxNights) {
    problems.push(`Stays can be up to ${hotel.limits.maxNights} nights here.`);
    checkOut = undefined;
  }

  // ---- guests
  const { limits } = hotel;
  let adults = s.adults;
  let children = s.children;
  let childAges = s.childAges;
  let rooms = s.rooms;
  if (u.adults !== null) {
    if (Number.isInteger(u.adults) && u.adults >= 1 && u.adults <= limits.maxAdultsPerRoom * limits.maxRooms) adults = u.adults;
    else problems.push(`Online, I can book for 1 to ${limits.maxAdultsPerRoom * limits.maxRooms} adults.`);
  }
  if (u.children !== null) {
    if (Number.isInteger(u.children) && u.children >= 0 && u.children <= 10) {
      if (u.children !== children) childAges = undefined;
      children = u.children;
    } else problems.push("I couldn't read the number of children.");
  }
  if (u.childAges !== null && u.childAges.length) {
    const ages = u.childAges.filter((a) => Number.isInteger(a) && a >= 0 && a <= 17);
    if (ages.length !== u.childAges.length) problems.push("Children's ages should be between 0 and 17.");
    else {
      childAges = ages;
      if (children === undefined || children < ages.length) children = ages.length;
    }
  }
  if (u.rooms !== null) {
    if (Number.isInteger(u.rooms) && u.rooms >= 1 && u.rooms <= limits.maxRooms) rooms = u.rooms;
    else problems.push(`Online, I can book 1 to ${limits.maxRooms} rooms at a time.`);
  }

  const before = s;
  s = { ...s, ...defined({ checkIn, checkOut, adults, children, childAges, rooms }) };
  if (checkOut === undefined) delete s.checkOut;
  if (childAges === undefined) delete s.childAges;
  const stayChanged = !sameStay(before, s);
  if (stayChanged) s = invalidate(s, "stay");

  // ---- room and plan: only ids from the rooms we offered
  if (u.roomTypeId !== null) {
    const room = s.availableRooms?.find((r) => r.roomTypeId === u.roomTypeId);
    // a new stay in the same message: the room is checked against the new search (select_room)
    if (!room && stayChanged && before.availableRooms?.some((r) => r.roomTypeId === u.roomTypeId)) {
      s = { ...s, selectedRoomId: u.roomTypeId };
      delete s.selectedRatePlanId;
    } else if (!room) problems.push("That room isn't one of the options for these dates.");
    else if (room.roomTypeId !== s.selectedRoomId) {
      s = invalidate({ ...s, selectedRoomId: room.roomTypeId }, "selection");
      delete s.selectedRatePlanId;
    }
  }
  if (u.ratePlanId !== null) {
    const room = s.availableRooms?.find((r) => r.roomTypeId === s.selectedRoomId);
    if (room?.ratePlans.some((p) => p.ratePlanId === u.ratePlanId)) {
      if (u.ratePlanId !== s.selectedRatePlanId) s = invalidate({ ...s, selectedRatePlanId: u.ratePlanId }, "selection");
    } else if (room) problems.push("That plan isn't offered for this room.");
  }

  // ---- coupon and payment
  if (u.promoCode !== null) {
    const code = u.promoCode.trim().toUpperCase().slice(0, 30);
    if (!/^[A-Z0-9_-]{2,30}$/.test(code)) problems.push("That coupon code doesn't look right.");
    else if (!hotel.promoEnabled) problems.push("This hotel doesn't offer coupon codes.");
    else if (code !== s.promoCode) s = invalidate({ ...s, promoCode: code }, "selection");
  }
  if (u.paymentOption !== null && u.paymentOption !== s.paymentOption) {
    if (hotel.paymentOptions.includes(u.paymentOption)) s = invalidate({ ...s, paymentOption: u.paymentOption }, "guest");
    else problems.push("That way of paying isn't available at this hotel.");
  }

  // ---- guest details
  const guest: Partial<GuestContact> = { ...s.guestDetails };
  const fields: [keyof GuestContact, string | null, (v: string) => string | null, string][] = [
    ["fullName", u.fullName, normalizeName, "Please share your full name."],
    ["phone", u.phone, normalizePhone, "Please share a 10-digit Indian mobile number."],
    ["email", u.email, normalizeEmail, "That email address doesn't look right."],
  ];
  let guestChanged = false;
  for (const [field, raw, normalize, problem] of fields) {
    if (raw === null) continue;
    const value = normalize(raw);
    if (!value) {
      problems.push(problem);
      continue;
    }
    if (value !== guest[field]) guestChanged = true;
    guest[field] = value;
  }
  if (guestChanged) s = invalidate({ ...s, guestDetails: guest }, "guest");
  if (u.specialRequests !== null && u.specialRequests.trim()) s = { ...s, specialRequests: u.specialRequests.trim().slice(0, 500) };

  return { state: s, problems };
}

function defined<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** What is still needed before rooms can be searched. */
export function missingStayFields(s: BookingState): ("check-in date" | "check-out date" | "number of adults" | "children's ages")[] {
  const missing: ("check-in date" | "check-out date" | "number of adults" | "children's ages")[] = [];
  if (!s.checkIn) missing.push("check-in date");
  if (!s.checkOut) missing.push("check-out date");
  if (!s.adults) missing.push("number of adults");
  if ((s.children ?? 0) > 0 && (s.childAges?.length ?? 0) < (s.children ?? 0)) missing.push("children's ages");
  return missing;
}

export function missingGuestFields(s: BookingState): ("full name" | "mobile number" | "email address")[] {
  const g = s.guestDetails ?? {};
  const missing: ("full name" | "mobile number" | "email address")[] = [];
  if (!g.fullName) missing.push("full name");
  if (!g.phone) missing.push("mobile number");
  if (!g.email) missing.push("email address");
  return missing;
}

/** Rooms needed for the party: the guest's number, else what the hotel's per-room limits allow. */
export function roomsNeeded(s: BookingState, limits: HotelInfo["limits"]): number {
  const adults = s.adults ?? 1;
  const kids = (s.childAges ?? []).filter((a) => a >= limits.childAgeMin && a <= limits.childAgeMax).length;
  const byLimits = Math.max(Math.ceil(adults / Math.max(1, limits.maxAdultsPerRoom)), Math.ceil(kids / Math.max(1, limits.maxChildrenPerRoom)));
  // every room needs an adult
  return Math.min(Math.max(1, s.rooms ?? byLimits), limits.maxRooms, adults);
}

/**
 * The party split over rooms, round robin. Children younger than the hotel's child age are
 * infants; older ones count as adults (the hotel's own age rules).
 */
export function buildStay(s: BookingState, limits: HotelInfo["limits"]): StayRequest | null {
  if (missingStayFields(s).length || !s.checkIn || !s.checkOut || !s.adults) return null;
  const count = roomsNeeded(s, limits);
  const rooms: GuestsPerRoom[] = Array.from({ length: count }, () => ({ adults: 0, children: 0, childAges: [], infants: 0 }));
  const at = (i: number) => rooms[i % count]!;
  let extraAdults = 0;
  const kids: number[] = [];
  let infants = 0;
  for (const age of s.childAges ?? []) {
    if (age < limits.childAgeMin) infants++;
    else if (age > limits.childAgeMax) extraAdults++;
    else kids.push(age);
  }
  for (let i = 0; i < s.adults + extraAdults; i++) at(i).adults++;
  kids.forEach((age, i) => {
    const room = at(i);
    room.children++;
    room.childAges.push(age);
  });
  for (let i = 0; i < infants; i++) at(i).infants++;
  return { checkIn: s.checkIn, checkOut: s.checkOut, rooms };
}

export const searchKeyOf = (stay: StayRequest): string =>
  `${stay.checkIn}|${stay.checkOut}|${stay.rooms.map((r) => `${r.adults}-${r.childAges.join(".")}-${r.infants}`).join("_")}`;

/** Whether one room of this type holds the biggest group of the party. */
export function roomFits(room: Pick<RoomOption, "maxOccupancy" | "maxAdults">, stay: StayRequest): boolean {
  return stay.rooms.every((g) => g.adults + g.children <= room.maxOccupancy && g.adults <= room.maxAdults);
}

export function quoteIsFresh(s: BookingState, key: string, now: Date): boolean {
  const q = s.quote;
  return Boolean(
    q &&
      q.searchKey === key &&
      q.roomTypeId === s.selectedRoomId &&
      q.ratePlanId === s.selectedRatePlanId &&
      (q.promoCode ?? null) === (s.promoCode ?? null) &&
      Date.parse(q.expiresAt) - now.getTime() > QUOTE_SAFETY_MS,
  );
}

/** The only payment option there is, or the guest's choice when it is still offered. */
export function paymentOptionFor(s: BookingState): PaymentOption | null {
  const plans = s.quote?.paymentPlans ?? [];
  if (s.paymentOption && plans.some((p) => p.option === s.paymentOption)) return s.paymentOption;
  return plans.length === 1 ? plans[0]!.option : null;
}

export function guestsLabel(s: BookingState): string {
  const adults = s.adults ?? 0;
  const children = s.children ?? 0;
  return [`${adults} ${adults === 1 ? "adult" : "adults"}`, children ? `${children} ${children === 1 ? "child" : "children"}` : ""]
    .filter(Boolean)
    .join(", ");
}

/** ₹12,400 (or ₹12,400.50): the guest-facing price of an amount in paise. */
export function money(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: paise % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(rupees);
}
