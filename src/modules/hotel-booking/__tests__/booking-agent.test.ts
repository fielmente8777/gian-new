import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AppError } from "../../../shared/errors/app-error.js";
import { createBookingTools, READ_ONLY_TOOLS } from "../tools/booking.tools.js";
import { HotelBookingService } from "../services/hotel-booking.service.js";
import { EazotelBookingProvider } from "../providers/eazotel.provider.js";
import type { ChatAction, ChatCard, Understanding } from "../types/booking-state.types.js";
import type { ChatResult } from "../services/agent-chat.service.js";
import { FakeEngine, NOW, setup, silentLogger } from "./fakes.js";

// The whole booking conversation: chat service → LangGraph → tools → Eazotel provider →
// a fake booking engine (mocked rooms and prices, tests only) and a scripted AI.

const NDID = "acct-1";
const HID = "56369483";

type Env = ReturnType<typeof setup>;

/** One guest. `say` scripts what the AI "understood", then sends the message. */
function guest(env: Env, hid = HID) {
  let token: string | undefined;
  const send = async (message: string, u: Partial<Understanding> | null, action?: ChatAction): Promise<ChatResult> => {
    if (u) env.llm.next(u);
    const r = await env.chats.chat({ ndid: NDID, hid, requestId: "test", ...(token ? { sessionToken: token } : {}), ...(message ? { message } : {}), ...(action ? { action } : {}) });
    token = r.sessionToken;
    return r;
  };
  return {
    say: (message: string, u: Partial<Understanding> = {}) => send(message, u),
    press: (action: ChatAction) => send("", null, action),
    get token() {
      return token;
    },
  };
}

const card = <T extends ChatCard["type"]>(r: ChatResult, type: T) => r.reply.cards?.find((c): c is Extract<ChatCard, { type: T }> => c.type === type);
const STAY = { intent: "search_rooms" as const, checkIn: "2026-12-10", checkOut: "2026-12-11", adults: 2 };
const DETAILS = { intent: "provide_guest_details" as const, fullName: "Aditi Sharma", phone: "+91 98765 43210", email: "aditi@example.com" };

/** dates → rooms → Deluxe → details: a summary waiting for confirmation */
async function toSummary(env: Env, g = guest(env)) {
  await g.say("Room for two, 10 to 11 December", STAY);
  await g.say("Deluxe please", { intent: "select_room", roomTypeId: "1" });
  const summary = await g.say("Aditi Sharma, 9876543210, aditi@example.com", DETAILS);
  return { g, summary };
}

describe("AI booking agent", () => {
  it("1, 5: shows the live rooms for a complete request (several room types)", async () => {
    const env = setup();
    const r = await guest(env).say("Room for two people tomorrow, one night", STAY);
    const rooms = card(r, "rooms")!;
    assert.equal(rooms.rooms.length, 2);
    assert.equal(rooms.rooms[0]!.name, "Deluxe Room");
    assert.equal(rooms.rooms[0]!.ratePlans[0]!.stayPrice, 500000);
    assert.deepEqual(env.engine.calls.availability, ["2026-12-10>2026-12-11"]);
    assert.equal(r.state.step, "choosing_room");
    assert.match(r.reply.text, /₹5,000/);
  });

  it("2: asks for the missing check-out date before searching", async () => {
    const env = setup();
    const r = await guest(env).say("I want to book a room for two people tomorrow", { intent: "search_rooms", checkIn: "2026-12-10", adults: 2 });
    assert.match(r.reply.text, /check out/i);
    assert.equal(env.engine.calls.availability.length, 0);
  });

  it("3: a new check-in date searches again and drops the old price", async () => {
    const env = setup();
    const g = guest(env);
    await g.say("rooms 10-11 Dec for 2", STAY);
    await g.say("Deluxe", { intent: "select_room", roomTypeId: "1" });
    const r = await g.say("Actually 12 to 13 December", { intent: "check_availability", checkIn: "2026-12-12", checkOut: "2026-12-13" });
    assert.deepEqual(env.engine.calls.availability, ["2026-12-10>2026-12-11", "2026-12-12>2026-12-13"]);
    assert.equal(r.state.checkIn, "2026-12-12");
    // the Deluxe is still offered for the new dates: priced again for them, details asked next
    assert.match(r.reply.text, /full name/);
  });

  it("4: nothing free → offers the engine's nearby dates", async () => {
    const env = setup();
    env.engine.rooms.forEach((r) => (r.units = 0));
    env.engine.alternatives = [{ checkIn: "2026-12-12", checkOut: "2026-12-13" }];
    const r = await guest(env).say("10 to 11 Dec for 2", STAY);
    assert.deepEqual(card(r, "alternatives")?.dates, [{ checkIn: "2026-12-12", checkOut: "2026-12-13" }]);
    assert.match(r.reply.text, /no rooms are free/i);
  });

  it("6: a comparison question is answered with the read-only tools only", async () => {
    const env = setup();
    const g = guest(env);
    await g.say("10-11 Dec for 2", STAY);
    const r = await g.say("What's the difference between the suite and the deluxe?", { intent: "compare_rooms" });
    assert.equal(r.reply.text, "ANSWER: What's the difference between the suite and the deluxe?");
    const offered: string[] = env.llm.answered[0]!.tools.map((t) => t.name).sort();
    for (const writer of ["create_booking", "get_payment_link", "cancel_booking", "modify_booking"]) assert.ok(!offered.includes(writer), writer);
    assert.deepEqual(offered, [...READ_ONLY_TOOLS].sort());
  });

  it("7, 8: choosing a room prices it on the server; changing it prices again", async () => {
    const env = setup();
    const g = guest(env);
    await g.say("10-11 Dec for 2", STAY);
    const deluxe = await g.say("Deluxe", { intent: "select_room", roomTypeId: "1" });
    assert.match(deluxe.reply.text, /₹5,900 in total/); // 5,000 + 18% from the engine's quote
    const suite = await g.say("No, the suite", { intent: "select_room", roomTypeId: "2" });
    assert.match(suite.reply.text, /₹10,620 in total/);
    assert.equal(env.engine.calls.quote, 2);
  });

  it("refuses a room id the hotel didn't offer (an invented id is never booked)", async () => {
    const env = setup();
    const g = guest(env);
    await g.say("10-11 Dec for 2", STAY);
    const r = await g.say("Presidential suite", { intent: "select_room", roomTypeId: "99" });
    assert.match(r.reply.text, /isn't one of the options/);
    assert.equal(env.engine.calls.quote, 0);
  });

  it("9: guest details → a summary waiting for an explicit yes; nothing booked yet", async () => {
    const env = setup();
    const { summary } = await toSummary(env);
    const s = card(summary, "summary")!;
    assert.equal(s.total, 590000);
    assert.equal(s.guest.phone, "+91 9876543210");
    assert.equal(s.paymentOption, "hotel");
    assert.equal(summary.state.step, "awaiting_confirmation");
    assert.equal(env.engine.calls.create, 0);
    assert.match(summary.reply.text, /Nothing is booked yet/);
  });

  it("10: declining the summary books nothing", async () => {
    const env = setup();
    const { g } = await toSummary(env);
    const r = await g.say("No wait", { intent: "reject_booking", confirmation: "no" });
    assert.equal(env.engine.calls.create, 0);
    assert.match(r.reply.text, /nothing has been booked/);
    const again = await g.say("yes", { intent: "confirm_booking", confirmation: "yes" });
    assert.match(again.reply.text, /Nothing is ready to confirm/);
    assert.equal(env.engine.calls.create, 0);
  });

  it("11: confirming books once, re-checking the price first (pay at hotel → confirmed)", async () => {
    const env = setup();
    const { g } = await toSummary(env);
    const quotesBefore = env.engine.calls.quote;
    const r = await g.say("Yes, confirm", { intent: "confirm_booking", confirmation: "yes" });
    assert.equal(env.engine.calls.quote, quotesBefore + 1, "re-priced right before booking");
    assert.equal(env.engine.bookings.length, 1);
    assert.equal(card(r, "booking")?.bookingRef, "B2026120900001");
    assert.equal(r.state.bookingStatus, "confirmed");
    assert.match(r.reply.text, /confirmed! Reference: B2026120900001/);
    assert.ok(!JSON.stringify(r).includes("access-1"), "the booking's access token never reaches the browser");
  });

  it("the Confirm button works only for the summary it was shown with", async () => {
    const env = setup();
    const { g, summary } = await toSummary(env);
    const stale = await g.press({ type: "confirm_booking", confirmationId: "00000000-0000-4000-8000-000000000000" });
    assert.match(stale.reply.text, /out of date/);
    assert.equal(env.engine.bookings.length, 0);
    const fresh = card(stale, "summary")!;
    assert.notEqual(fresh.confirmationId, card(summary, "summary")!.confirmationId);
    const ok = await g.press({ type: "confirm_booking", confirmationId: fresh.confirmationId });
    assert.equal(ok.state.bookingStatus, "confirmed");
  });

  it("12: a room sold out between summary and confirm → no booking, rooms searched again", async () => {
    const env = setup();
    const { g } = await toSummary(env);
    env.engine.rooms[0]!.units = 0;
    const r = await g.say("confirm", { intent: "confirm_booking", confirmation: "yes" });
    assert.equal(env.engine.bookings.length, 0);
    assert.match(r.reply.text, /just taken.*Nothing was booked/);
    assert.ok(card(r, "rooms"), "the remaining rooms are offered");
  });

  it("13: a price change before booking shows a new summary and needs a new yes", async () => {
    const env = setup();
    const { g } = await toSummary(env);
    env.engine.priceBump = 50000;
    const r = await g.say("confirm", { intent: "confirm_booking", confirmation: "yes" });
    assert.equal(env.engine.bookings.length, 0);
    assert.match(r.reply.text, /changed from ₹5,900 to ₹6,490/);
    assert.equal(card(r, "summary")!.total, 649000);
    const ok = await g.say("ok, confirm", { intent: "confirm_booking", confirmation: "yes" });
    assert.equal(ok.state.bookingStatus, "confirmed");
    assert.equal(env.engine.bookings[0]!.total, 649000);
  });

  it("14: a repeated confirm books once; the same chat can't run two messages at once", async () => {
    const env = setup();
    const { g, summary } = await toSummary(env);
    const id = card(summary, "summary")!.confirmationId;
    await g.press({ type: "confirm_booking", confirmationId: id });
    const second = await g.press({ type: "confirm_booking", confirmationId: id });
    assert.equal(env.engine.bookings.length, 1);
    assert.match(second.reply.text, /Nothing is ready to confirm/);

    const env2 = setup();
    const { g: g2 } = await toSummary(env2);
    env2.llm.next({ intent: "confirm_booking", confirmation: "yes" }).next({ intent: "confirm_booking", confirmation: "yes" });
    const both = await Promise.allSettled([
      env2.chats.chat({ ndid: NDID, hid: HID, requestId: "a", sessionToken: g2.token!, message: "yes" }),
      env2.chats.chat({ ndid: NDID, hid: HID, requestId: "b", sessionToken: g2.token!, message: "yes" }),
    ]);
    const busy = both.filter((x) => x.status === "rejected").map((x) => ((x as PromiseRejectedResult).reason as AppError).code);
    assert.deepEqual(busy, ["AGENT_BUSY"]);
    assert.equal(env2.engine.bookings.length, 1);
  });

  it("15: a booking call that times out after booking: confirming again returns the same booking", async () => {
    const env = setup();
    const { g } = await toSummary(env);
    env.engine.failAfterCreate = true;
    const r = await g.say("confirm", { intent: "confirm_booking", confirmation: "yes" });
    assert.match(r.reply.text, /Nothing was charged.*Confirm again/);
    assert.equal(r.state.bookingRef, null);
    const again = await g.say("confirm", { intent: "confirm_booking", confirmation: "yes" });
    assert.equal(env.engine.bookings.length, 1, "the idempotency key replays, never books twice");
    assert.equal(again.state.bookingRef, "B2026120900001");
  });

  it("16, 17: online payment: never 'paid' until the engine says so; failure offers a retry", async () => {
    const env = setup();
    env.engine.paymentOptions = ["full"];
    const { g } = await toSummary(env);
    const booked = await g.say("confirm", { intent: "confirm_booking", confirmation: "yes" });
    const pay = card(booked, "payment")!;
    assert.equal(pay.order.amount, 590000);
    assert.equal(booked.state.bookingStatus, "pending_payment");
    assert.doesNotMatch(booked.reply.text, /confirmed!/);

    // the browser says it paid, the engine doesn't (yet): still pending
    const early = await g.press({ type: "payment_submitted" });
    assert.match(early.reply.text, /hasn't confirmed your payment yet/);

    env.engine.settle(booked.state.bookingRef!, "failed");
    const failed = await g.press({ type: "payment_submitted" });
    assert.equal(failed.state.paymentStatus, "failed");
    const retry = await g.press({ type: "retry_payment" });
    assert.equal(card(retry, "payment")!.order.orderId, `order_${booked.state.bookingRef}_1`);

    env.engine.settle(booked.state.bookingRef!, "paid");
    const paid = await g.press({ type: "payment_submitted" });
    assert.equal(paid.state.bookingStatus, "confirmed");
    assert.equal(paid.state.paymentStatus, "paid");
    assert.match(paid.reply.text, /confirmed!/);
    assert.equal(card(paid, "booking")!.invoice, true, "a paid booking offers its invoice");
    assert.ok(!JSON.stringify(paid).includes("access-"), "still no access token in the answer");

    // the invoice, asked with the chat's own session token only
    const file = await env.chats.invoice(NDID, HID, g.token, "test");
    assert.equal(file.filename, `invoice-${booked.state.bookingRef}.pdf`);
    await assert.rejects(env.chats.invoice(NDID, "11111111", g.token, "test"), { code: "INVOICE_NOT_FOUND" }, "never another hotel's chat");
    await assert.rejects(env.chats.invoice(NDID, HID, undefined, "test"), { code: "INVOICE_NOT_FOUND" });
  });

  it("offers no invoice for a pay-at-hotel booking", async () => {
    const env = setup();
    env.engine.paymentOptions = ["hotel"];
    const { g } = await toSummary(env);
    const booked = await g.say("confirm", { intent: "confirm_booking", confirmation: "yes" });
    assert.equal(card(booked, "booking")?.invoice, undefined);
    await assert.rejects(env.chats.invoice(NDID, HID, g.token, "test"), { code: "INVOICE_NOT_FOUND" });
  });

  it("asks how to pay when the hotel offers several ways", async () => {
    const env = setup();
    env.engine.paymentOptions = ["full", "hotel"];
    const { summary, g } = await toSummary(env);
    assert.ok(card(summary, "payment_options"));
    const r = await g.press({ type: "choose_payment", paymentOption: "hotel" });
    assert.equal(card(r, "summary")!.paymentOption, "hotel");
  });

  it("18: cancelling points to My bookings (the engine's code-confirmed cancel) and the hotel", async () => {
    const env = setup();
    const { g } = await toSummary(env);
    await g.say("confirm", { intent: "confirm_booking", confirmation: "yes" });
    const r = await g.say("Cancel my booking", { intent: "cancel_booking" });
    assert.match(r.reply.text, /https:\/\/engine\.test\/bookings\/\?id=acct-1&hid=56369483/);
    assert.match(r.reply.text, /Free cancellation until 2 days before/);
    assert.ok(card(r, "handover"));
    assert.equal(env.engine.bookings[0]!.status, "confirmed");
  });

  it("19: a session token never opens another hotel's chat", async () => {
    const env = setup();
    const a = guest(env, HID);
    await a.say("10-11 Dec for 2", STAY);
    const r = await env.chats.chat({ ndid: NDID, hid: "11111111", requestId: "x", sessionToken: a.token!, message: "hi" });
    assert.notEqual(r.sessionToken, a.token);
    assert.equal(r.state.checkIn, null);
    const history = await env.chats.history(NDID, "11111111", a.token);
    assert.deepEqual(history.messages, []);
  });

  it("20: two guests at once keep their own bookings", async () => {
    const env = setup();
    const [one, two] = [guest(env), guest(env)];
    await one.say("10-11 Dec for 2", STAY);
    await two.say("20-22 Dec for 1", { intent: "search_rooms", checkIn: "2026-12-20", checkOut: "2026-12-22", adults: 1 });
    const back = await env.chats.history(NDID, HID, one.token);
    assert.equal(back.state.checkIn, "2026-12-10");
    assert.equal((await env.chats.history(NDID, HID, two.token)).state.checkIn, "2026-12-20");
  });

  it("hands over to the hotel when asked, and when online booking is paused", async () => {
    const env = setup();
    const r = await guest(env).say("Can I talk to someone?", { intent: "human_handover" });
    assert.ok(card(r, "handover"));
    assert.equal(r.state.step, "handed_over");
    env.engine.bookingsEnabled = false;
    const off = await guest(env).say("10-11 Dec for 2", STAY);
    assert.match(off.reply.text, /paused/);
  });

  it("an unreadable message never books and never crashes the chat", async () => {
    const env = setup();
    env.llm.understand = async () => {
      throw new Error("model down");
    };
    const r = await guest(env).say("asdf");
    assert.equal(r.reply.role, "agent");
    assert.equal(env.engine.calls.create, 0);
  });

  it("a broken OpenAI key or an outage answers AGENT_UNAVAILABLE (not 'I'm not sure'), and the chat works again after", async () => {
    const env = setup();
    const g = guest(env);
    const understand = env.llm.understand.bind(env.llm);
    env.llm.understand = async () => {
      throw Object.assign(new Error("401 Incorrect API key provided"), { status: 401 });
    };
    await assert.rejects(g.say("Rooms for 2 adults 18 to 20 Dec"), { code: "AGENT_UNAVAILABLE", status: 503 });
    assert.equal(env.engine.calls.create, 0);
    // the chat keeps working once the model is back
    env.llm.understand = understand;
    const r = await g.say("hi", { intent: "greeting" });
    assert.equal(r.reply.role, "agent");
  });

  it("obeys the staff switch, the daily limit and an empty message", async () => {
    await assert.rejects(setup({ chatbot: false }).chats.chat({ ndid: NDID, hid: HID, requestId: "x", message: "hi" }), { code: "AGENT_OFF" });
    const limited = setup({ config: { HOTEL_BOOKING_AGENT_DAILY_TURNS: 1 } });
    const g = guest(limited);
    await g.say("hi", { intent: "greeting" });
    await assert.rejects(g.say("hi", { intent: "greeting" }), { code: "AGENT_DAILY_LIMIT" });
    await assert.rejects(setup().chats.chat({ ndid: NDID, hid: HID, requestId: "x", message: "  " }), { code: "EMPTY_MESSAGE" });
  });

  it("keeps the quote token from the AI model: get_room_pricing hides it unless the graph asks", async () => {
    const engine = new FakeEngine();
    const service = new HotelBookingService(new EazotelBookingProvider({ engine, now: () => NOW }), silentLogger);
    const hotel = EazotelBookingProvider.hotel(await engine.property(NDID, HID));
    const tools = createBookingTools(service, { tenant: { ndid: NDID, hid: HID, requestId: "t" }, hotel, state: () => ({ step: "collecting_stay", intent: null, turn: 0, customerConfirmation: false }) });
    const args = { checkIn: "2026-12-10", checkOut: "2026-12-11", adults: 2, roomTypeId: "1", ratePlanId: "standard" };
    const forModel = JSON.parse(String(await tools.get_room_pricing.invoke(args)));
    assert.equal(forModel.success, true);
    assert.equal(forModel.data.quoteToken, undefined);
    const forGraph = JSON.parse(String(await tools.get_room_pricing.invoke(args, { configurable: { includeQuoteToken: true } })));
    assert.match(forGraph.data.quoteToken, /^quote-token-/);
    // bad input is refused by the tool's schema
    await assert.rejects(tools.check_room_availability.invoke({ checkIn: "tomorrow", checkOut: "2026-12-11", adults: 0 } as never));
  });
});
