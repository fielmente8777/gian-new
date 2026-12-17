import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buildStay,
  mergeUnderstanding,
  missingGuestFields,
  missingStayFields,
  money,
  normalizePhone,
  quoteIsFresh,
  roomsNeeded,
  searchKeyOf,
} from "../domain/booking-rules.js";
import { StayDates } from "../domain/stay-dates.js";
import type { HotelInfo, RoomOption } from "../types/booking-provider.types.js";
import { emptyUnderstanding, initialBookingState, type BookingState } from "../types/booking-state.types.js";

const TODAY = "2026-12-09";
const hotel: HotelInfo = {
  name: "Test Hotel",
  city: "Udaipur",
  address: "Lake road",
  timezone: "Asia/Kolkata",
  currency: "INR",
  bookingsEnabled: true,
  checkInTime: "14:00",
  checkOutTime: "11:00",
  policyLines: [],
  highlights: [],
  contact: { phone: "+91 90000 00000" },
  paymentOptions: ["hotel", "full"],
  promoEnabled: true,
  offers: [],
  limits: { maxRooms: 5, maxAdultsPerRoom: 2, maxChildrenPerRoom: 1, maxInfantsPerRoom: 1, childAgeMin: 2, childAgeMax: 12, maxNights: 30 },
};
const room = (id: string): RoomOption => ({
  roomTypeId: id,
  name: `Room ${id}`,
  beds: "1 king",
  maxOccupancy: 3,
  maxAdults: 2,
  highlights: [],
  amenities: [],
  photos: [],
  unitsLeft: 3,
  ratePlans: [{ ratePlanId: "standard", name: "Standard", mealPlan: "EP", mealLabel: "Room only", nightly: [500000], stayPrice: 500000, refundable: true, cancellationText: "" }],
});
const u = (over: Partial<ReturnType<typeof emptyUnderstanding>>) => ({ ...emptyUnderstanding("search_rooms"), ...over });

describe("booking rules", () => {
  it("reads Indian mobiles like the engine (10 digits, +91 or 0 prefix) and refuses others", () => {
    assert.equal(normalizePhone("+91 98765-43210"), "+91 9876543210");
    assert.equal(normalizePhone("09876543210"), "+91 9876543210");
    assert.equal(normalizePhone("12345"), null);
    assert.equal(normalizePhone("1234567890"), null);
  });

  it("asks only for what is missing", () => {
    const { state } = mergeUnderstanding(initialBookingState(), u({ checkIn: "2026-12-10", adults: 2 }), hotel, TODAY);
    assert.deepEqual(missingStayFields(state), ["check-out date"]);
    assert.deepEqual(missingGuestFields(state), ["full name", "mobile number", "email address"]);
  });

  it("turns nights into a check-out date", () => {
    const { state } = mergeUnderstanding(initialBookingState(), u({ checkIn: "2026-12-10", nights: 3, adults: 2 }), hotel, TODAY);
    assert.equal(state.checkOut, "2026-12-13");
  });

  it("refuses a past check-in, a check-out before check-in and a stay over the hotel's longest", () => {
    const past = mergeUnderstanding(initialBookingState(), u({ checkIn: "2026-12-01" }), hotel, TODAY);
    assert.equal(past.state.checkIn, undefined);
    assert.match(past.problems[0]!, /past/);
    const backwards = mergeUnderstanding(initialBookingState(), u({ checkIn: "2026-12-10", checkOut: "2026-12-09" }), hotel, TODAY);
    assert.equal(backwards.state.checkOut, undefined);
    const long = mergeUnderstanding(initialBookingState(), u({ checkIn: "2026-12-10", checkOut: "2027-02-10" }), hotel, TODAY);
    assert.equal(long.state.checkOut, undefined);
    assert.match(long.problems.join(" "), /30 nights/);
  });

  it("a changed stay drops the old search, quote and pending confirmation", () => {
    const searched: BookingState = {
      ...initialBookingState(),
      checkIn: "2026-12-10",
      checkOut: "2026-12-11",
      adults: 2,
      searchKey: "x",
      availableRooms: [room("1")],
      selectedRoomId: "1",
      pendingConfirmation: { id: "p", turn: 1, quoteToken: "t", total: 1, paymentOption: "hotel", createdAt: "" },
      quote: { quoteToken: "t" } as BookingState["quote"],
    };
    const { state } = mergeUnderstanding(searched, u({ checkIn: "2026-12-12", checkOut: "2026-12-13" }), hotel, TODAY);
    assert.equal(state.searchKey, undefined);
    assert.equal(state.availableRooms, undefined);
    assert.equal(state.quote, undefined);
    assert.equal(state.pendingConfirmation, undefined);
  });

  it("accepts only a room id that was offered", () => {
    const base: BookingState = { ...initialBookingState(), availableRooms: [room("1")] };
    assert.equal(mergeUnderstanding(base, u({ roomTypeId: "1" }), hotel, TODAY).state.selectedRoomId, "1");
    const invented = mergeUnderstanding(base, u({ roomTypeId: "99" }), hotel, TODAY);
    assert.equal(invented.state.selectedRoomId, undefined);
    assert.equal(invented.problems.length, 1);
  });

  it("splits a party over rooms by the hotel's limits; young children are infants", () => {
    const s: BookingState = { ...initialBookingState(), checkIn: "2026-12-10", checkOut: "2026-12-11", adults: 3, children: 2, childAges: [1, 8] };
    assert.equal(roomsNeeded(s, hotel.limits), 2);
    const stay = buildStay(s, hotel.limits)!;
    assert.deepEqual(stay.rooms, [
      { adults: 2, children: 1, childAges: [8], infants: 1 },
      { adults: 1, children: 0, childAges: [], infants: 0 },
    ]);
    assert.equal(searchKeyOf(stay), "2026-12-10|2026-12-11|2-8-1_1--0");
  });

  it("needs every child's age before searching", () => {
    const s: BookingState = { ...initialBookingState(), checkIn: "2026-12-10", checkOut: "2026-12-11", adults: 2, children: 1 };
    assert.deepEqual(missingStayFields(s), ["children's ages"]);
    assert.equal(buildStay(s, hotel.limits), null);
  });

  it("a quote is stale near its expiry or when the choice changed", () => {
    const now = new Date("2026-12-09T10:00:00Z");
    const s: BookingState = {
      ...initialBookingState(),
      selectedRoomId: "1",
      selectedRatePlanId: "standard",
      quote: { searchKey: "k", roomTypeId: "1", ratePlanId: "standard", expiresAt: "2026-12-09T10:10:00Z" } as BookingState["quote"],
    };
    assert.equal(quoteIsFresh(s, "k", now), true);
    assert.equal(quoteIsFresh(s, "other", now), false);
    assert.equal(quoteIsFresh({ ...s, selectedRoomId: "2" }, "k", now), false);
    assert.equal(quoteIsFresh(s, "k", new Date("2026-12-09T10:09:30Z")), false);
  });

  it("formats paise as rupees and dates for people", () => {
    assert.equal(money(1240000), "₹12,400");
    assert.equal(money(1240050), "₹12,400.50");
    assert.equal(StayDates.label("2026-12-09"), "Wed, 9 Dec 2026");
    assert.equal(StayDates.today("Asia/Kolkata", new Date("2026-12-08T20:00:00Z")), "2026-12-09");
  });
});
