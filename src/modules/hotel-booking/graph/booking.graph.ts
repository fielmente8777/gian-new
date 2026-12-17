import { Annotation, END, START, StateGraph } from "@langchain/langgraph";

import type { Logger } from "../../../shared/logger/logger.js";
import {
  buildStay,
  guestsLabel,
  invalidate,
  mergeUnderstanding,
  missingGuestFields,
  missingStayFields,
  money,
  paymentOptionFor,
  quoteIsFresh,
  roomFits,
  searchKeyOf,
} from "../domain/booking-rules.js";
import { StayDates } from "../domain/stay-dates.js";
import { isModelOutage, type AgentLlm } from "../services/agent-llm.js";
import { AgentError } from "../errors/hotel-booking.errors.js";
import { invokeTool, readOnlyTools, type BookingTools } from "../tools/booking.tools.js";
import type {
  AvailabilityResult,
  BookingDetails,
  BookingResult,
  HotelInfo,
  PaymentOrder,
  PaymentVerification,
  PriceQuote,
  ProviderCapabilities,
  StayRequest,
  Tenant,
} from "../types/booking-provider.types.js";
import {
  emptyUnderstanding,
  initialBookingState,
  type BookingState,
  type ChatAction,
  type ChatCard,
  type ChatMessage,
  type Understanding,
} from "../types/booking-state.types.js";

/**
 * The booking conversation as a LangGraph state machine. One run = one guest message.
 *
 *   preprocess_message → intent_classifier → extract_booking_entities → validate_booking_details
 *     → (by intent and what is known)
 *        collect_missing_information · check_availability → present_room_options · select_room
 *        · fetch_pricing · collect_guest_details · generate_booking_summary (asks to confirm)
 *        · [confirm] revalidate_availability → create_booking → initiate_payment | booking_confirmation
 *        · verify_payment → booking_confirmation · reject_booking · answer_question (read-only tools)
 *        · cancel_booking · modify_booking · human_handover
 *     → compose_reply → END
 *
 * The AI model only (1) reads the message into structured data, (2) words the reply from the
 * facts the nodes established and (3) answers hotel questions with read-only tools. It never
 * decides that a booking is made, a price, or a payment status: those come from the tools.
 */

export interface BookingGraphDeps {
  tools: BookingTools;
  llm: AgentLlm;
  hotel: HotelInfo;
  tenant: Tenant;
  capabilities: ProviderCapabilities;
  /** today at the hotel, YYYY-MM-DD */
  today: string;
  now: () => Date;
  logger: Logger;
  newId: () => string;
  /** the same confirmation always books with the same key, so a repeat can't book twice */
  idempotencyKey: (confirmationId: string) => string;
  /** the booking engine for this hotel, e.g. https://engine.eazotel.com/?id=…&hid=… */
  engineLink: (path: string) => string;
  /** told the booking state before and after every node, so the tools read this chat's booking */
  track?: (state: BookingState) => void;
}

const replace = <T>(fallback: () => T) => Annotation<T>({ reducer: (_old, next) => next, default: fallback });
const append = <T>() => Annotation<T[]>({ reducer: (old, next) => old.concat(next), default: () => [] });

export const TurnState = Annotation.Root({
  message: replace<string>(() => ""),
  action: replace<ChatAction | null>(() => null),
  history: replace<Pick<ChatMessage, "role" | "text">[]>(() => []),
  booking: replace<BookingState>(initialBookingState),
  understanding: replace<Understanding | null>(() => null),
  /** guest-facing sentences the reply must say (the AI words them, never adds to them) */
  facts: append<string>(),
  cards: append<ChatCard>(),
  next: replace<string>(() => ""),
  reply: replace<string>(() => ""),
  /** the nodes this turn went through (logs and tests) */
  visited: append<string>(),
});
export type TurnStateValue = typeof TurnState.State;
type Update = Partial<TurnStateValue>;

export const NODES = [
  "preprocess_message",
  "intent_classifier",
  "extract_booking_entities",
  "validate_booking_details",
  "plan_next",
  "collect_missing_information",
  "check_availability",
  "present_room_options",
  "select_room",
  "fetch_pricing",
  "collect_guest_details",
  "generate_booking_summary",
  "reject_booking",
  "revalidate_availability",
  "create_booking",
  "initiate_payment",
  "verify_payment",
  "booking_confirmation",
  "answer_question",
  "cancel_booking",
  "modify_booking",
  "human_handover",
  "compose_reply",
] as const;
export type NodeName = (typeof NODES)[number];

/** A safety stop: a turn that loops this often answers with what it has. */
const MAX_PLANS_PER_TURN = 6;
const FLOW_INTENTS = new Set([
  "search_rooms",
  "check_availability",
  "get_room_price",
  "select_room",
  "select_rate_plan",
  "apply_coupon",
  "initiate_booking",
  "provide_guest_details",
]);

export const sanitizeMessage = (text: string) =>
  text
    .normalize("NFC")
    .replace(/[​-‏‪-‮⁠-⁤﻿]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t]+/g, " ")
    .trim()
    .slice(0, 1000);

/** A button press is an exact choice: no AI reading needed. */
export function understandingFromAction(action: ChatAction): Understanding {
  switch (action.type) {
    case "select_room":
      return { ...emptyUnderstanding("select_room"), roomTypeId: action.roomTypeId, ratePlanId: action.ratePlanId };
    case "choose_payment":
      return { ...emptyUnderstanding("initiate_booking"), paymentOption: action.paymentOption };
    case "confirm_booking":
      return { ...emptyUnderstanding("confirm_booking"), confirmation: "yes" };
    case "reject_booking":
      return { ...emptyUnderstanding("reject_booking"), confirmation: "no" };
    case "payment_submitted":
    case "payment_dismissed":
    case "retry_payment":
      return emptyUnderstanding("payment_status");
    case "new_search":
      return emptyUnderstanding("search_rooms");
  }
}

/** What is known so far, one line per detail, for the AI model's context (no tokens, no contact details). */
export function summarizeState(b: BookingState): string {
  const lines: string[] = [];
  if (b.checkIn) lines.push(`check-in: ${b.checkIn}`);
  if (b.checkOut) lines.push(`check-out: ${b.checkOut}`);
  if (b.adults) lines.push(`guests: ${guestsLabel(b)}${b.childAges?.length ? ` (children's ages ${b.childAges.join(", ")})` : ""}`);
  if (b.rooms) lines.push(`rooms asked for: ${b.rooms}`);
  const room = b.availableRooms?.find((r) => r.roomTypeId === b.selectedRoomId);
  if (room) lines.push(`chosen room: ${room.name}${b.selectedRatePlanId ? `, plan ${room.ratePlans.find((p) => p.ratePlanId === b.selectedRatePlanId)?.name ?? ""}` : ""}`);
  if (b.quote) lines.push(`latest price: ${money(b.quote.total)} total incl. ${b.quote.taxLabel}`);
  if (b.promoCode) lines.push(`coupon: ${b.promoCode}`);
  if (b.guestDetails?.fullName) lines.push("guest name: given");
  if (b.guestDetails?.phone) lines.push("mobile: given");
  if (b.guestDetails?.email) lines.push("email: given");
  if (b.paymentOption) lines.push(`payment: ${b.paymentOption}`);
  if (b.pendingConfirmation) lines.push("waiting for the guest to confirm the booking summary");
  if (b.booking) lines.push(`booking ${b.booking.bookingRef}: ${b.booking.status}`);
  return lines.join("\n");
}

const PAYMENT_LABEL = { full: "Pay the full amount now", part: "Pay part now, the rest at the hotel", hotel: "Pay at the hotel" } as const;

export function buildBookingGraph(deps: BookingGraphDeps) {
  const { tools, llm, hotel, tenant, logger } = deps;
  const limits = hotel.limits;
  const stayOf = (b: BookingState): StayRequest | null => buildStay(b, limits);
  const dates = (s: { checkIn: string; checkOut: string }) => `${StayDates.label(s.checkIn)} to ${StayDates.label(s.checkOut)}`;
  const contactCard = (): ChatCard => ({ type: "handover", contact: { ...hotel.contact } });
  const go = (next: NodeName | typeof END, update: Update = {}): Update => ({ ...update, next });
  const stayArgs = (b: BookingState) => ({
    checkIn: b.checkIn,
    checkOut: b.checkOut,
    adults: b.adults,
    children: b.children ?? 0,
    childAges: b.childAges ?? [],
    ...(b.rooms ? { rooms: b.rooms } : {}),
  });
  /** pricing from the graph keeps the quote token (the AI model's calls never see it) */
  const priceWithToken = (b: BookingState) =>
    invokeTool<PriceQuote>(
      tools.get_room_pricing,
      { ...stayArgs(b), roomTypeId: b.selectedRoomId, ratePlanId: b.selectedRatePlanId, ...(b.promoCode ? { promoCode: b.promoCode } : {}) },
      { includeQuoteToken: true },
    );

  // ------------------------------------------------------------------ understanding

  const preprocess_message = async (s: TurnStateValue): Promise<Update> => {
    let booking: BookingState = { ...s.booking, turn: s.booking.turn + 1 };
    if (s.action) {
      if (s.action.type === "new_search") {
        // a fresh search keeps the guest's details and any booking already made
        booking = { ...initialBookingState(), turn: booking.turn, ...(booking.guestDetails ? { guestDetails: booking.guestDetails } : {}), ...(booking.booking ? { booking: booking.booking } : {}) };
      }
      return go("extract_booking_entities", { booking, message: sanitizeMessage(s.message), understanding: understandingFromAction(s.action) });
    }
    return go("intent_classifier", { booking, message: sanitizeMessage(s.message) });
  };

  const intent_classifier = async (s: TurnStateValue): Promise<Update> => {
    let understanding: Understanding;
    try {
      understanding = await llm.understand({
        message: s.message,
        history: s.history,
        today: `${StayDates.label(deps.today)} (${deps.today})`,
        hotelName: hotel.name,
        stateSummary: summarizeState(s.booking),
        offeredRooms: (s.booking.availableRooms ?? []).map((r) => ({
          roomTypeId: r.roomTypeId,
          name: r.name,
          ratePlans: r.ratePlans.map((p) => ({ ratePlanId: p.ratePlanId, name: p.name, mealLabel: p.mealLabel })),
        })),
        awaitingConfirmation: Boolean(s.booking.pendingConfirmation),
      });
    } catch (err) {
      // nothing has changed yet: a broken key or an OpenAI outage ends the turn as "unavailable"
      if (isModelOutage(err)) {
        logger.error({ agent: "booking", requestId: tenant.requestId, err: (err as Error).message }, "[BOOKING AGENT] AI model unavailable");
        throw AgentError.unavailable();
      }
      logger.warn({ agent: "booking", requestId: tenant.requestId, err: (err as Error).message }, "[BOOKING AGENT] could not read the message");
      understanding = emptyUnderstanding("other");
    }
    logger.info(
      {
        agent: "booking",
        requestId: tenant.requestId,
        hotel: tenant.hid,
        intent: understanding.intent,
        checkIn: understanding.checkIn ?? s.booking.checkIn ?? null,
        checkOut: understanding.checkOut ?? s.booking.checkOut ?? null,
        adults: understanding.adults ?? s.booking.adults ?? null,
        children: understanding.children ?? s.booking.children ?? 0,
      },
      "[BOOKING AGENT]",
    );
    return go("extract_booking_entities", { understanding });
  };

  const extract_booking_entities = async (s: TurnStateValue): Promise<Update> => {
    const { state, problems } = mergeUnderstanding(s.booking, s.understanding ?? emptyUnderstanding(), hotel, deps.today);
    return go("validate_booking_details", { booking: state, facts: problems });
  };

  const validate_booking_details = async (s: TurnStateValue): Promise<Update> => {
    const u = s.understanding ?? emptyUnderstanding();
    const b = s.booking;
    const action = s.action?.type;
    if (action === "payment_submitted" || action === "payment_dismissed") return go("verify_payment");
    if (action === "retry_payment") return go("initiate_payment");
    if (u.intent === "human_handover") return go("human_handover");
    if (u.intent === "modify_booking") return go("modify_booking");
    if (u.intent === "cancel_booking") return go("cancel_booking");
    if (u.intent === "payment_status" || u.intent === "booking_status") return go(b.booking ? "verify_payment" : "answer_question");

    const pending = b.pendingConfirmation;
    if (u.intent === "reject_booking" || (pending && u.confirmation === "no")) return go("reject_booking");
    if (u.intent === "confirm_booking" || (pending && u.confirmation === "yes")) {
      if (!pending) return go("plan_next", { facts: ["Nothing is ready to confirm yet. Let's finish the details first."] });
      if (s.action?.type === "confirm_booking" && s.action.confirmationId !== pending.id) {
        return go("plan_next", { facts: ["That summary is out of date. Here is the latest one."], booking: invalidate(b, "guest") });
      }
      // a summary is only confirmed by a later message than the one that showed it
      if (pending.turn >= b.turn) return go("compose_reply", { facts: ["Please check the summary and confirm when you're ready."] });
      return go("revalidate_availability");
    }

    if (FLOW_INTENTS.has(u.intent)) {
      if (!hotel.bookingsEnabled) return go("human_handover", { facts: ["Online booking is paused at this hotel right now."] });
      return go("plan_next");
    }
    if (u.intent === "greeting" && !b.checkIn) return go("collect_missing_information");
    // a question, or details given while answering one: answer, the details are kept
    return go("answer_question");
  };

  // ------------------------------------------------------------------ the booking flow

  const plan_next = async (s: TurnStateValue): Promise<Update> => {
    if (s.visited.filter((n) => n === "plan_next").length >= MAX_PLANS_PER_TURN) {
      return go("compose_reply", { facts: ["Sorry, something went wrong on my side. Could you tell me again what you'd like?"] });
    }
    const b = s.booking;
    if (missingStayFields(b).length) return go("collect_missing_information");
    const stay = stayOf(b)!;
    const key = searchKeyOf(stay);
    if (b.searchKey !== key || !b.availableRooms) return go("check_availability");
    if (!b.selectedRoomId) return go("present_room_options");
    const room = b.availableRooms.find((r) => r.roomTypeId === b.selectedRoomId);
    const planOk = room?.ratePlans.some((p) => p.ratePlanId === b.selectedRatePlanId);
    if (!room || !planOk || room.unitsLeft < stay.rooms.length || !roomFits(room, stay)) return go("select_room");
    if (!quoteIsFresh(b, key, deps.now())) return go("fetch_pricing");
    if (missingGuestFields(b).length || !paymentOptionFor(b)) return go("collect_guest_details");
    return go("generate_booking_summary");
  };

  const collect_missing_information = async (s: TurnStateValue): Promise<Update> => {
    const b = s.booking;
    const missing = missingStayFields(b);
    const facts: string[] = [];
    if (s.understanding?.intent === "greeting") facts.push(`Welcome to ${hotel.name}! I can check rooms and book your stay here in the chat.`);
    if (missing.includes("check-in date") && missing.includes("check-out date")) facts.push("Which dates would you like to stay (check-in and check-out)?");
    else if (missing.includes("check-in date")) facts.push("Which date would you like to check in?");
    else if (missing.includes("check-out date")) facts.push(`What date would you like to check out? (Check-in: ${StayDates.label(b.checkIn!)}.)`);
    if (missing.includes("number of adults")) facts.push("How many adults (and any children) will be staying?");
    if (missing.includes("children's ages")) facts.push("How old is each child? Prices for children depend on their age.");
    return go("compose_reply", { facts, booking: { ...b, step: "collecting_stay" } });
  };

  const check_availability = async (s: TurnStateValue): Promise<Update> => {
    const b = s.booking;
    const stay = stayOf(b)!;
    const res = await invokeTool<AvailabilityResult>(tools.check_room_availability, stayArgs(b));
    if (!res.success) {
      if (res.error.code === "BOOKINGS_OFF") return go("human_handover", { facts: [res.error.message] });
      if (res.error.code === "INVALID_DATES" || res.error.code === "INVALID_GUESTS") return go("compose_reply", { facts: [res.error.message] });
      return go("compose_reply", { facts: [`I couldn't check rooms just now: ${res.error.message} Please try again in a minute, or contact the hotel.`], cards: [contactCard()] });
    }
    const data = res.data;
    let next: BookingState = { ...b, searchKey: searchKeyOf(stay), availableRooms: data.rooms, alternatives: data.alternatives, step: "choosing_room" };
    if (next.selectedRoomId && !data.rooms.some((r) => r.roomTypeId === next.selectedRoomId)) {
      next = invalidate(next, "selection");
      delete next.selectedRoomId;
      delete next.selectedRatePlanId;
    }
    const usable = data.rooms.filter((r) => r.unitsLeft >= stay.rooms.length && roomFits(r, stay));
    if (!usable.length) {
      const facts = [`Sorry, no rooms are free for ${guestsLabel(b)} from ${dates(data)}.`];
      const cards: ChatCard[] = [];
      if (data.alternatives.length) {
        facts.push("These nearby dates have rooms. Would one of them work?");
        cards.push({ type: "alternatives", dates: data.alternatives });
      } else {
        const soonest = data.rooms.map((r) => r.nextAvailable).filter((d): d is string => Boolean(d)).sort()[0];
        facts.push(soonest ? `The next date with rooms is ${StayDates.label(soonest)}. Would other dates work?` : "Would other dates work for you?");
      }
      return go("compose_reply", { booking: next, facts, cards });
    }
    return go(next.selectedRoomId ? "plan_next" : "present_room_options", { booking: next });
  };

  const present_room_options = async (s: TurnStateValue): Promise<Update> => {
    const b = s.booking;
    const stay = stayOf(b)!;
    const needed = stay.rooms.length;
    const rooms = (b.availableRooms ?? [])
      .filter((r) => r.unitsLeft > 0)
      .map((r) => ({ r, fits: roomFits(r, stay) && r.unitsLeft >= needed }))
      .sort((x, y) => Number(y.fits) - Number(x.fits) || (x.r.ratePlans[0]?.stayPrice ?? 0) - (y.r.ratePlans[0]?.stayPrice ?? 0));
    const cheapest = Math.min(...rooms.filter((x) => x.fits).flatMap((x) => x.r.ratePlans.map((p) => p.stayPrice)));
    const card: ChatCard = {
      type: "rooms",
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      nights: StayDates.nights(stay.checkIn, stay.checkOut),
      roomsNeeded: needed,
      rooms: rooms.map(({ r, fits }) => ({
        roomTypeId: r.roomTypeId,
        name: r.name,
        beds: r.beds,
        maxOccupancy: r.maxOccupancy,
        ...(r.photos[0] ? { photo: r.photos[0] } : {}),
        highlights: r.highlights.slice(0, 4),
        unitsLeft: r.unitsLeft,
        fits,
        ratePlans: r.ratePlans.map((p) => ({ ratePlanId: p.ratePlanId, name: p.name, mealLabel: p.mealLabel, stayPrice: p.stayPrice, refundable: p.refundable, cancellationText: p.cancellationText })),
      })),
    };
    const count = rooms.filter((x) => x.fits).length;
    const facts = [
      `${count} room ${count === 1 ? "type is" : "types are"} free from ${dates(stay)} for ${guestsLabel(b)}${needed > 1 ? ` (${needed} rooms)` : ""}.`,
      Number.isFinite(cheapest) ? `Prices start at ${money(cheapest)} per room for the whole stay, before tax.` : "",
      "Which room would you like? The final price with taxes comes next.",
    ].filter(Boolean);
    return go("compose_reply", { facts, cards: [card], booking: { ...b, step: "choosing_room" } });
  };

  const select_room = async (s: TurnStateValue): Promise<Update> => {
    let b = s.booking;
    const stay = stayOf(b)!;
    const room = b.availableRooms?.find((r) => r.roomTypeId === b.selectedRoomId);
    const drop = (fact: string): Update => {
      const cleared = invalidate(b, "selection");
      delete cleared.selectedRoomId;
      delete cleared.selectedRatePlanId;
      return go("present_room_options", { booking: cleared, facts: [fact] });
    };
    if (!room) return drop("That room isn't free for these dates.");
    if (room.unitsLeft < stay.rooms.length) return drop(`Only ${room.unitsLeft} ${room.name} ${room.unitsLeft === 1 ? "is" : "are"} left for these dates.`);
    if (!roomFits(room, stay)) return drop(`The ${room.name} can't hold your group (up to ${room.maxOccupancy} guests, ${room.maxAdults} adults per room). Choose a larger room or more rooms.`);
    if (!room.ratePlans.some((p) => p.ratePlanId === b.selectedRatePlanId)) {
      if (room.ratePlans.length === 1) b = { ...b, selectedRatePlanId: room.ratePlans[0]!.ratePlanId };
      else {
        return go("compose_reply", {
          booking: b,
          facts: [`The ${room.name} has ${room.ratePlans.length} plans: ${room.ratePlans.map((p) => `${p.name} (${p.mealLabel}, ${money(p.stayPrice)} per room before tax)`).join("; ")}. Which one would you like?`],
          cards: [{ type: "quick_replies", options: room.ratePlans.map((p) => p.name).slice(0, 4) }],
        });
      }
    }
    logger.info({ agent: "booking", requestId: tenant.requestId, roomTypeId: b.selectedRoomId, ratePlanId: b.selectedRatePlanId }, "[BOOKING AGENT] room selected");
    return go("plan_next", { booking: b });
  };

  const fetch_pricing = async (s: TurnStateValue): Promise<Update> => {
    let b = s.booking;
    const stay = stayOf(b)!;
    const res = await priceWithToken(b);
    if (!res.success) {
      const code = res.error.code;
      if (code === "ROOMS_UNAVAILABLE" || code === "UNKNOWN_RATE") {
        const fresh = invalidate(b, "stay");
        delete fresh.selectedRoomId;
        delete fresh.selectedRatePlanId;
        return go("check_availability", { booking: fresh, facts: [`${res.error.message} Let me check again.`] });
      }
      if (code === "GUESTS_DONT_FIT" || code === "ROOM_COUNT") {
        const cleared = invalidate(b, "selection");
        delete cleared.selectedRoomId;
        return go("present_room_options", { booking: cleared, facts: [res.error.message] });
      }
      if (code === "BOOKINGS_OFF") return go("human_handover", { facts: [res.error.message] });
      return go("compose_reply", { facts: [`I couldn't get the price just now: ${res.error.message}`], cards: [contactCard()] });
    }
    const q = res.data;
    const facts: string[] = [];
    if (b.promoCode && q.promo && !q.promo.applied) {
      facts.push(`The coupon ${b.promoCode} didn't apply: ${q.promo.message}`);
      b = { ...b };
      delete b.promoCode;
    } else if (q.promo?.applied) facts.push(`Coupon ${q.promo.code} applied: ${q.promo.message}`);
    b = {
      ...b,
      quote: {
        quoteToken: q.quoteToken,
        expiresAt: q.expiresAt,
        roomTypeId: b.selectedRoomId!,
        ratePlanId: b.selectedRatePlanId!,
        qty: stay.rooms.length,
        ...(b.promoCode ? { promoCode: b.promoCode } : {}),
        lines: q.lines,
        subtotal: q.subtotal,
        discount: q.discount,
        tax: q.tax,
        taxLabel: q.taxLabel,
        total: q.total,
        paymentPlans: q.paymentPlans,
        cancellationText: q.cancellationText,
        searchKey: searchKeyOf(stay),
      },
    };
    return go("plan_next", { booking: b, facts });
  };

  const collect_guest_details = async (s: TurnStateValue): Promise<Update> => {
    const b = s.booking;
    const missing = missingGuestFields(b);
    const facts: string[] = [];
    const cards: ChatCard[] = [];
    const room = b.availableRooms?.find((r) => r.roomTypeId === b.selectedRoomId);
    if (b.quote && room) facts.push(`The ${room.name} comes to ${money(b.quote.total)} in total, including ${money(b.quote.tax)} ${b.quote.taxLabel}.`);
    if (missing.length) {
      facts.push(`To book it, please share your ${missing.join(", ").replace(/, ([^,]*)$/, " and $1")}.${missing.includes("email address") ? " The confirmation is sent by email." : ""}`);
    } else if (!paymentOptionFor(b)) {
      const plans = b.quote?.paymentPlans ?? [];
      facts.push(`How would you like to pay? ${plans.map((p) => `${PAYMENT_LABEL[p.option]}${p.payNow ? ` (${money(p.payNow)} now)` : ""}`).join("; ")}.`);
      cards.push({ type: "payment_options", options: plans.map((p) => ({ option: p.option, payNow: p.payNow, dueAtHotel: p.dueAtHotel })) });
    }
    return go("compose_reply", { facts, cards, booking: { ...b, step: "collecting_guest" } });
  };

  const generate_booking_summary = async (s: TurnStateValue): Promise<Update> => {
    const b = s.booking;
    const q = b.quote!;
    const option = paymentOptionFor(b)!;
    const plan = q.paymentPlans.find((p) => p.option === option)!;
    const room = b.availableRooms?.find((r) => r.roomTypeId === b.selectedRoomId);
    const ratePlan = room?.ratePlans.find((p) => p.ratePlanId === b.selectedRatePlanId);
    const g = b.guestDetails!;
    const pending = { id: deps.newId(), turn: b.turn, quoteToken: q.quoteToken, total: q.total, paymentOption: option, createdAt: deps.now().toISOString() };
    const card: ChatCard = {
      type: "summary",
      confirmationId: pending.id,
      hotelName: hotel.name,
      checkIn: b.checkIn!,
      checkOut: b.checkOut!,
      nights: StayDates.nights(b.checkIn!, b.checkOut!),
      guestsLabel: guestsLabel(b),
      roomName: room?.name ?? "",
      ratePlanName: ratePlan ? `${ratePlan.name} · ${ratePlan.mealLabel}` : "",
      roomsCount: q.qty,
      lines: q.lines,
      subtotal: q.subtotal,
      discount: q.discount,
      tax: q.tax,
      taxLabel: q.taxLabel,
      total: q.total,
      paymentOption: option,
      payNow: plan.payNow,
      dueAtHotel: plan.dueAtHotel,
      cancellationText: q.cancellationText,
      guest: { fullName: g.fullName!, phone: g.phone!, email: g.email! },
      expiresAt: q.expiresAt,
    };
    const facts = [
      `Here is your booking summary: ${money(q.total)} in total for ${dates(b as { checkIn: string; checkOut: string })}.`,
      plan.payNow ? `${money(plan.payNow)} is paid now${plan.dueAtHotel ? `, ${money(plan.dueAtHotel)} at the hotel` : ""}.` : "You pay at the hotel.",
      "Nothing is booked yet. Shall I confirm this booking? Reply \"confirm\" or press Confirm booking.",
    ];
    return go("compose_reply", {
      booking: { ...b, pendingConfirmation: pending, customerConfirmation: false, step: "awaiting_confirmation" },
      facts,
      cards: [card],
    });
  };

  const reject_booking = async (s: TurnStateValue): Promise<Update> => {
    const b = { ...s.booking, customerConfirmation: false, step: "choosing_room" as const };
    delete b.pendingConfirmation;
    return go("compose_reply", { booking: b, facts: ["No problem, nothing has been booked. What would you like to change: dates, room, guests or your details?"] });
  };

  // ------------------------------------------------------------------ confirm → book → pay

  const revalidate_availability = async (s: TurnStateValue): Promise<Update> => {
    let b = s.booking;
    const pending = b.pendingConfirmation!;
    const res = await priceWithToken(b);
    if (!res.success) {
      if (res.error.code === "ROOMS_UNAVAILABLE" || res.error.code === "UNKNOWN_RATE") {
        const fresh = invalidate(b, "stay");
        delete fresh.selectedRoomId;
        delete fresh.selectedRatePlanId;
        return go("check_availability", { booking: fresh, facts: [`Sorry, the room was just taken: ${res.error.message} Nothing was booked.`] });
      }
      return go("compose_reply", {
        facts: [`I couldn't confirm the booking just now: ${res.error.message} Nothing was booked. Please press Confirm again in a minute.`],
        cards: [contactCard()],
      });
    }
    const q = res.data;
    if (q.total !== pending.total) {
      b = invalidate({ ...b, quote: { ...b.quote!, quoteToken: q.quoteToken, expiresAt: q.expiresAt, lines: q.lines, subtotal: q.subtotal, discount: q.discount, tax: q.tax, taxLabel: q.taxLabel, total: q.total, paymentPlans: q.paymentPlans, cancellationText: q.cancellationText } }, "guest");
      logger.info({ agent: "booking", requestId: tenant.requestId, code: "PRICE_CHANGED" }, "[BOOKING AGENT] price changed before booking");
      return go("generate_booking_summary", { booking: b, facts: [`The price changed from ${money(pending.total)} to ${money(q.total)} since the summary. Nothing was booked.`] });
    }
    b = {
      ...b,
      quote: { ...b.quote!, quoteToken: q.quoteToken, expiresAt: q.expiresAt },
      pendingConfirmation: { ...pending, quoteToken: q.quoteToken },
    };
    return go("create_booking", { booking: b });
  };

  const create_booking = async (s: TurnStateValue): Promise<Update> => {
    const b = s.booking;
    const pending = b.pendingConfirmation!;
    const g = b.guestDetails!;
    const res = await invokeTool<BookingResult>(tools.create_booking, {
      quoteToken: pending.quoteToken,
      paymentOption: pending.paymentOption,
      guest: { fullName: g.fullName, phone: g.phone, email: g.email },
      ...(b.specialRequests ? { specialRequests: b.specialRequests } : {}),
      idempotencyKey: deps.idempotencyKey(pending.id),
    });
    if (!res.success) {
      const { code, message } = res.error;
      logger.info({ agent: "booking", requestId: tenant.requestId, code }, "[BOOKING AGENT] booking refused");
      if (code === "PRICE_CHANGED" || code === "QUOTE_EXPIRED") {
        return go("plan_next", { booking: invalidate(b, "selection"), facts: [`${message} Nothing was booked; here is the latest price.`] });
      }
      if (code === "ROOMS_UNAVAILABLE") {
        const fresh = invalidate(b, "stay");
        delete fresh.selectedRoomId;
        delete fresh.selectedRatePlanId;
        return go("check_availability", { booking: fresh, facts: [`${message} Nothing was booked.`] });
      }
      if (code === "INVALID_GUEST" || code === "INVALID_INPUT") return go("collect_guest_details", { booking: invalidate({ ...b, guestDetails: {} }, "guest"), facts: [message] });
      if (code === "PAYMENT_OPTION") {
        const next = invalidate(b, "guest");
        delete next.paymentOption;
        return go("collect_guest_details", { booking: next, facts: [message] });
      }
      if (code === "BOOKINGS_OFF") return go("human_handover", { facts: [message] });
      // timeouts and outages: the confirmation stays, and the same key can't book twice
      return go("compose_reply", { facts: [`${message} Nothing was charged. Please press Confirm again in a minute, or contact the hotel.`], cards: [contactCard()] });
    }
    const r = res.data;
    const plan = b.quote?.paymentPlans.find((p) => p.option === pending.paymentOption);
    const booking: BookingState = {
      ...b,
      customerConfirmation: true,
      booking: {
        bookingRef: r.bookingRef,
        accessToken: r.accessToken,
        status: r.status,
        paymentOption: pending.paymentOption,
        payNow: plan?.payNow ?? 0,
        total: pending.total,
        ...(r.payment ? { order: r.payment } : {}),
        createdAt: deps.now().toISOString(),
      },
      bookingStatus: r.status,
      paymentStatus: r.status === "confirmed" ? "not_required" : "pending",
    };
    delete booking.pendingConfirmation;
    logger.info({ agent: "booking", requestId: tenant.requestId, bookingRef: r.bookingRef, status: r.status }, "[BOOKING AGENT] booking created");
    return go(r.status === "confirmed" ? "booking_confirmation" : "initiate_payment", { booking });
  };

  const initiate_payment = async (s: TurnStateValue): Promise<Update> => {
    let b = s.booking;
    if (!b.booking) return go("compose_reply", { facts: ["There's no booking waiting for payment in this chat."] });
    let order: PaymentOrder | undefined = b.booking.order;
    if (s.action?.type === "retry_payment" || !order) {
      const res = await invokeTool<PaymentOrder>(tools.get_payment_link, {});
      if (!res.success) {
        if (res.error.code === "ALREADY_PAID") return go("verify_payment");
        return go("compose_reply", { facts: [res.error.message], cards: [contactCard()] });
      }
      order = res.data;
      b = { ...b, booking: { ...b.booking, order } };
    }
    const g = b.guestDetails ?? {};
    return go("compose_reply", {
      booking: { ...b, step: "awaiting_payment", paymentStatus: "pending" },
      facts: [
        `Your booking ${b.booking!.bookingRef} is held. Please pay ${money(order.amount)} in the secure payment window (button below) to confirm it.`,
        "I'll confirm the booking as soon as the hotel's payment system confirms the payment. Unpaid bookings are released after 45 minutes.",
      ],
      cards: [{ type: "payment", bookingRef: b.booking!.bookingRef, order, guest: { name: g.fullName ?? "", email: g.email ?? "", phone: g.phone ?? "" }, hotelName: hotel.name }],
    });
  };

  const verify_payment = async (s: TurnStateValue): Promise<Update> => {
    const b = s.booking;
    if (!b.booking) {
      return go("compose_reply", {
        facts: ["I can only see bookings made in this chat. For earlier bookings, open My bookings on this page and log in with your mobile number."],
      });
    }
    const res = await invokeTool<PaymentVerification>(tools.verify_payment, {});
    if (!res.success) return go("compose_reply", { facts: [`I couldn't check the payment just now: ${res.error.message} Please ask me again in a minute.`] });
    const v = res.data;
    const booking: BookingState = { ...b, booking: { ...b.booking, status: v.status }, bookingStatus: v.status };
    switch (v.status) {
      case "confirmed":
        return go("booking_confirmation", { booking: { ...booking, paymentStatus: v.paid ? "paid" : "not_required" } });
      case "payment_failed":
        return go("compose_reply", {
          booking: { ...booking, paymentStatus: "failed" },
          facts: ["The payment didn't go through, so the booking isn't confirmed yet. You can try paying again."],
          cards: [{ type: "quick_replies", options: ["Try payment again"] }],
        });
      case "expired":
        return go("compose_reply", { booking, facts: ["The booking wasn't paid in time, so it was released. I can check rooms again for you."] });
      case "cancelled":
        return go("compose_reply", { booking, facts: [`Booking ${v.bookingRef} is cancelled.`] });
      default: {
        const facts =
          s.action?.type === "payment_dismissed"
            ? ["The payment window was closed before paying. Your booking is still held for a little while: you can pay below."]
            : ["The hotel's payment system hasn't confirmed your payment yet. It can take a minute: ask me again shortly."];
        const g = b.guestDetails ?? {};
        const cards: ChatCard[] = b.booking.order
          ? [{ type: "payment", bookingRef: b.booking.bookingRef, order: b.booking.order, guest: { name: g.fullName ?? "", email: g.email ?? "", phone: g.phone ?? "" }, hotelName: hotel.name }]
          : [];
        return go("compose_reply", { booking, facts, cards: [...cards, { type: "quick_replies", options: ["Check payment status"] }] });
      }
    }
  };

  const booking_confirmation = async (s: TurnStateValue): Promise<Update> => {
    const b = s.booking;
    const res = await invokeTool<BookingDetails>(tools.get_booking_details, {});
    const ref = b.booking!.bookingRef;
    if (!res.success) {
      return go("compose_reply", {
        booking: { ...b, step: "confirmed" },
        facts: [`Your booking ${ref} is confirmed. The confirmation has been emailed to you.`],
      });
    }
    const d = res.data;
    return go("compose_reply", {
      booking: { ...b, step: "confirmed", bookingStatus: d.status },
      facts: [
        `Your booking is confirmed! Reference: ${d.bookingRef}.`,
        `${d.roomsLabel}, ${dates(d)}. Total ${money(d.total)}${d.paid ? `, paid ${money(d.paid)}` : ""}${d.due ? `, ${money(d.due)} to pay at the hotel` : ""}.`,
        `Check-in from ${d.checkInTime}. The confirmation has been emailed to you.`,
      ],
      cards: [{ type: "booking", bookingRef: d.bookingRef, status: d.status, checkIn: d.checkIn, checkOut: d.checkOut, total: d.total, paid: d.paid, due: d.due, ...(d.paid > 0 && deps.capabilities.invoice ? { invoice: true } : {}) }],
    });
  };

  // ------------------------------------------------------------------ questions, cancel, change, people

  const answer_question = async (s: TurnStateValue): Promise<Update> => {
    try {
      const reply = await llm.answer({
        message: s.message,
        history: s.history,
        language: s.understanding?.language ?? "english",
        hotel,
        stateSummary: summarizeState(s.booking),
        tools: readOnlyTools(tools),
      });
      if (reply) return go(END, { reply });
    } catch (err) {
      // read-only tools only: stopping here changes nothing
      if (isModelOutage(err)) {
        logger.error({ agent: "booking", requestId: tenant.requestId, err: (err as Error).message }, "[BOOKING AGENT] AI model unavailable");
        throw AgentError.unavailable();
      }
      logger.warn({ agent: "booking", requestId: tenant.requestId, err: (err as Error).message }, "[BOOKING AGENT] answer failed");
    }
    return go("compose_reply", { facts: ["I'm not sure about that one. The hotel team can help you."], cards: [contactCard()] });
  };

  const cancel_booking = async (s: TurnStateValue): Promise<Update> => {
    const facts: string[] = [];
    if (s.booking.booking) {
      const res = await invokeTool<BookingDetails>(tools.get_booking_details, {});
      if (res.success) facts.push(`Cancellation terms for ${res.data.bookingRef}: ${res.data.cancellationText}`);
    }
    if (!deps.capabilities.cancel) {
      facts.push(
        `To cancel, open My bookings (${deps.engineLink("/bookings/")}), log in with your mobile number and confirm with the code we email you. Or contact the hotel.`,
      );
    }
    return go("compose_reply", { facts, cards: [contactCard()] });
  };

  const modify_booking = async (_s: TurnStateValue): Promise<Update> =>
    go("human_handover", { facts: ["Changes to an existing booking are made by the hotel team."] });

  const human_handover = async (s: TurnStateValue): Promise<Update> => {
    const reason = s.understanding?.intent ?? "handover";
    logger.info({ agent: "booking", requestId: tenant.requestId, reason }, "[BOOKING AGENT] handed over");
    const c = hotel.contact;
    const ways = [c.phone && `call ${c.phone}`, c.whatsapp && `WhatsApp ${c.whatsapp}`, c.email && `email ${c.email}`].filter(Boolean).join(", ");
    return go("compose_reply", {
      booking: { ...s.booking, step: "handed_over", handover: { reason, at: deps.now().toISOString() } },
      facts: [ways ? `The hotel team will be happy to help: ${ways}.` : "The hotel team will be happy to help."],
      cards: [contactCard()],
    });
  };

  // ------------------------------------------------------------------ the reply

  const compose_reply = async (s: TurnStateValue): Promise<Update> => {
    if (s.reply) return go(END);
    const facts = s.facts.length ? s.facts : ["How can I help with your stay?"];
    try {
      const text = await llm.compose({ message: s.message, facts, language: s.understanding?.language ?? "english", hotelName: hotel.name });
      if (text) return go(END, { reply: text });
    } catch (err) {
      logger.warn({ agent: "booking", requestId: tenant.requestId, err: (err as Error).message }, "[BOOKING AGENT] compose failed, using the plain facts");
    }
    return go(END, { reply: facts.join(" ") });
  };

  const handlers: Record<NodeName, (s: TurnStateValue) => Promise<Update>> = {
    preprocess_message,
    intent_classifier,
    extract_booking_entities,
    validate_booking_details,
    plan_next,
    collect_missing_information,
    check_availability,
    present_room_options,
    select_room,
    fetch_pricing,
    collect_guest_details,
    generate_booking_summary,
    reject_booking,
    revalidate_availability,
    create_booking,
    initiate_payment,
    verify_payment,
    booking_confirmation,
    answer_question,
    cancel_booking,
    modify_booking,
    human_handover,
    compose_reply,
  };

  // every node names the next one in `next`; the graph follows it
  const graph = new StateGraph(TurnState);
  for (const name of NODES) {
    const handler = handlers[name];
    graph.addNode(name, async (s: TurnStateValue) => {
      deps.track?.(s.booking);
      const out = await handler(s);
      if (out.booking) deps.track?.(out.booking);
      return { ...out, visited: [name] };
    });
  }
  const g = graph as unknown as {
    addEdge(from: string, to: string): void;
    addConditionalEdges(from: string, route: (s: TurnStateValue) => string, ends: string[]): void;
    compile(): { invoke(input: Partial<TurnStateValue>, config?: { recursionLimit?: number }): Promise<TurnStateValue> };
  };
  g.addEdge(START, "preprocess_message");
  for (const name of NODES) g.addConditionalEdges(name, (s) => s.next || END, [...NODES, END]);
  return g.compile();
}

export type BookingGraph = ReturnType<typeof buildBookingGraph>;
