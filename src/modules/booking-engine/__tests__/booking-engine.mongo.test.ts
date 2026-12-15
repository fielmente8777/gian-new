import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { writeFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import mongoose from "mongoose";
import { pino } from "pino";

import { App } from "../../../app.js";
import type { MailMessage, Mailer } from "../../../integrations/mail/mailer.js";
import { testConfig } from "../../auth/__tests__/fakes.js";
import { BookingEngineModule } from "../booking-engine.module.js";
import { BookingRepository } from "../repositories/booking.repository.js";
import type { RazorpayKeys } from "../domain/nexon-hotel.js";
import type { HotelPayments, OrderCheck } from "../services/hotel-payments.js";

// The whole public booking API over HTTP, on a real MongoDB holding nexon-shaped hotel data:
//   TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test   (localhost only, throwaway database)
const URI = process.env.TEST_MONGO_URI;
const isLocal = (uri: string) => /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(uri);
const skip = !URI ? "TEST_MONGO_URI not set" : !isLocal(URI) ? "TEST_MONGO_URI is not localhost" : false;

const NDID = "acct-1";
const HID = "56369483";
const SECOND = "77777777";
// 2026-12-08 11:30 IST
const NOW = new Date("2026-12-08T06:00:00Z");

class FakeMailer implements Mailer {
  readonly delivers = true;
  sent: MailMessage[] = [];
  async send(m: MailMessage) {
    this.sent.push(m);
  }
  lastCode(to: string): string {
    const m = [...this.sent].reverse().find((x) => x.to === to && /is your code/.test(x.subject));
    return m?.subject.slice(0, 6) ?? "";
  }
}

class FakePayments implements HotelPayments {
  orders = new Map<string, { amount: number; state: OrderCheck["state"]; keys: RazorpayKeys }>();
  private n = 0;
  async createOrder(keys: RazorpayKeys, input: { amountPaise: number }) {
    const id = `order_test${++this.n}`;
    this.orders.set(id, { amount: input.amountPaise, state: "open", keys });
    return { id, amount: input.amountPaise };
  }
  async checkOrder(_keys: RazorpayKeys, orderId: string): Promise<OrderCheck> {
    const o = this.orders.get(orderId)!;
    return { state: o.state, paymentId: o.state === "paid" ? `pay_${orderId}` : null, amountPaid: o.state === "paid" ? o.amount : 0 };
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

describe("public booking API on nexon data", { skip }, () => {
  const mailer = new FakeMailer();
  const payments = new FakePayments();
  let clock = NOW.getTime();
  let base = "";
  let server: ReturnType<App["express"]["listen"]>;
  let engine: BookingEngineModule;

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json; headers: Headers }> => {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  const q = (extra = "") => `?ndid=${NDID}&hid=${HID}${extra}`;
  const db = () => mongoose.connection.collection("Rooms");
  const stay = { checkIn: "2026-12-20", checkOut: "2026-12-22" }; // Sun + Mon nights
  const quoteBody = (qty = 1, slot = "1") => ({
    hid: HID,
    ...stay,
    rooms: Array.from({ length: qty }, () => ({ adults: 2, children: 0, childAges: [], infants: 0 })),
    selections: [{ roomTypeId: slot, ratePlanId: "standard", qty }],
    extras: [],
  });
  const guest = (email = "aditi@example.com", phone = "+91 98765 43210") => ({ fullName: "Aditi Sharma", email, phone, otherGuests: [] });

  before(async () => {
    await mongoose.connect(URI!, { dbName: `booking_engine_test_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
    const c = mongoose.connection;
    await c.collection("BookingEngineData").insertMany([
      {
        ndid: NDID,
        hId: HID,
        Details: {
          HotelName: "Sea View Resort",
          BgImage: "https://eazotel-client-images.s3.ap-south-1.amazonaws.com/x/bg.jpg",
          Colors: { ButtonColor: "#0A3A75" },
          Footer: { Address: "Beach Road", Phone: "7410112890", WhatsApp: "7410112895", City: "Mandrem, Goa", Email: "hotel@example.com", AboutText: "<p>A quiet resort by the sea with rooms that open to the garden.</p>", Logo: "https://eazotel-client-images.s3.ap-south-1.amazonaws.com/x/old-logo.png" },
          CancellationPolicy: "<p>Cancellation Policy - Non-Refundable</p>",
          PrivacyPolicy: "<p>We use your name, phone and email only to manage your booking.</p><ul><li>Payments are handled by Razorpay.</li></ul>",
          TermsConditions: "Terms and conditions of engine",
          Location: "https://www.google.com/maps/embed?pb=!1m18!1m12",
          Links: {
            InstagramRequired: true,
            Instagram: "https://instagram.com/seaview",
            FacebookRequired: false,
            Facebook: "https://facebook.com/seaview",
            TwitterRequired: true,
            Twitter: "https://www.twitter.com/Sea View Resort",
          },
          isOnlinePayment: true,
          isPayatHotel: true,
          isSemiPayment: true,
          addTax: true,
          Gateway: { Type: "Razorpay", API_KEY: "rzp_live_hotelkey", SECRET_KEY: "hotelsecret" },
        },
        // a second property kept as an override inside this document (multi-location)
        hotels: { [SECOND]: { HotelName: "Hill Retreat", Footer: { City: "Munnar" } } },
      },
      { ndid: "other-acct", hId: HID, Details: { HotelName: "Someone else's hotel" } },
    ]);
    // the CMS keeps the newest footer per property; an empty field there never hides a filled one
    await c.collection("WebsiteData").insertOne({ ndid: NDID, hotels: { [HID]: { Footer: { Logo: "https://media.eazotel.com/website/new-logo.webp", Phone: "" } } } });
    await c.collection("Zucks_profile").insertOne({ uId: NDID, hotelName: "Sea View", hotelEmail: "owner@example.com", currency: "INR", hoteladdress: { city: "Mandrem", State: "Goa" } });
    await c.collection("Rooms").insertMany([
      // nexon stores numbers as text; a date-price for the 20th, inventory set on the 21st
      { ndid: NDID, hId: HID, roomType: "1", roomNumbers: ["101", "102", "103"], inMaintanance: [{ roomNumber: "101", Message: "Paint", start: "2026-12-19", end: "2026-12-20" }], roomName: "Standard Room", roomSubheading: "Balcony with Sea View", adult: 2, child: 1, noOfRooms: "3", price: "4000", isWeekendFormat: false, changedPrice: { "2026-12-20": "4500" }, inventoryStatus: { "2026-12-21": 2 }, roomImage: [] },
      // weekend format: Sat/Sun 6000, weekdays 5000
      { ndid: NDID, hId: HID, roomType: "2", roomName: "Suite", adult: "3", child: "1", noOfRooms: "1", price: "5500", isWeekendFormat: true, changedPrice: { weekend: "6000", weekday: "5000" }, inventoryStatus: {}, roomImage: [] },
    ]);
    engine = new BookingEngineModule({
      logger: pino({ level: "silent" }),
      mailer,
      roomDisplays: async () => [
        { slot: "1", name: "Standard Room", subheading: "Balcony with Sea View", description: "", adults: 2, children: 1, photos: [], amenities: ["Wi-Fi", "Air Conditioning"], tag: "" },
        { slot: "2", name: "Suite", subheading: "", description: "", adults: 3, children: 1, photos: [], amenities: [], tag: "" },
      ],
      publicUrl: (l) => l.replace("eazotel-client-images.s3.ap-south-1.amazonaws.com", "media.eazotel.com"),
      overrides: { payments, now: () => new Date(clock) },
    });
    await engine.init();
    server = new App({ config: testConfig().app, logger: pino({ level: "silent" }), modules: [engine] }).express.listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/public`;
  });

  after(async () => {
    server?.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("serves the hotel from its nexon settings, never the gateway secret", async () => {
    const r = await call("GET", `/booking/property${q()}`);
    assert.equal(r.status, 200);
    const p = r.body.data;
    assert.equal(p.name, "Sea View Resort");
    assert.equal(p.bookingsEnabled, true);
    assert.deepEqual(p.payment.options, ["full", "part", "hotel"]);
    assert.equal(p.payment.partPercent, 25);
    assert.deepEqual(p.taxSlabs, [{ upTo: null, rate: 18 }]);
    assert.equal(p.photos[0].url, "https://media.eazotel.com/x/bg.jpg");
    assert.equal(p.hasOtherLocations, true);
    assert.doesNotMatch(JSON.stringify(r.body), /hotelsecret|rzp_live_hotelkey/);
    // the hotel's own texts, social pages it switched on with real links, and Google's map embed
    assert.equal(p.policyTexts.privacy, "We use your name, phone and email only to manage your booking.\n\n• Payments are handled by Razorpay.");
    assert.equal(p.policyTexts.terms, undefined);
    assert.deepEqual(p.social, [{ kind: "instagram", url: "https://instagram.com/seaview" }]);
    assert.equal(p.mapEmbedUrl, "https://www.google.com/maps/embed?pb=!1m18!1m12");
    // the logo uploaded in the CMS wins over the old one in Details
    assert.equal(p.logoUrl, "https://media.eazotel.com/website/new-logo.webp");
    assert.equal(p.contact.phone, "7410112890");
    // rules stay short: the cancellation policy is not cut into them
    assert.deepEqual(p.policies.lines, ["Valid government photo ID required at check-in."]);
  });

  it("finds a property kept as an override, and refuses another account's hid", async () => {
    assert.equal((await call("GET", `/booking/property?ndid=${NDID}&hid=${SECOND}`)).body.data.name, "Hill Retreat");
    const r = await call("GET", `/booking/property?ndid=nope&hid=${HID}`);
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, "PROPERTY_NOT_FOUND");
  });

  it("answers any website's CORS preflight (no cookies)", async () => {
    const res = await fetch(`${base}/bookings?ndid=${NDID}`, {
      method: "OPTIONS",
      headers: { origin: "https://engine.example.org", "access-control-request-method": "POST", "access-control-request-headers": "content-type,idempotency-key,authorization" },
    });
    assert.ok(res.status < 300);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
  });

  it("prices nights the nexon way and counts rooms left from inventoryStatus", async () => {
    const r = await call("GET", `/booking/availability${q(`&checkIn=${stay.checkIn}&checkOut=${stay.checkOut}&rooms=2--0`)}`);
    assert.equal(r.status, 200);
    const [std, suite] = r.body.data.rooms;
    assert.equal(std.unitsLeft, 2);
    assert.deepEqual(std.ratePlans[0].nightly, [450000, 400000]);
    // Sunday 20th is a weekend night, Monday 21st a weekday
    assert.deepEqual(suite.ratePlans[0].nightly, [600000, 500000]);
  });

  it("refuses past dates", async () => {
    const r = await call("GET", `/booking/availability${q("&checkIn=2026-12-01&checkOut=2026-12-02&rooms=2--0")}`);
    assert.equal(r.body.error.code, "INVALID_DATES");
  });

  it("quotes with 18% tax and payment plans", async () => {
    const r = await call("POST", `/booking/quote?ndid=${NDID}`, quoteBody());
    assert.equal(r.status, 200);
    const quote = r.body.data;
    assert.equal(quote.subtotal, 850000);
    assert.equal(quote.tax, 153000);
    assert.equal(quote.total, 1003000);
    assert.deepEqual(
      quote.paymentPlans.map((p: Json) => [p.option, p.payNow]),
      [["full", 1003000], ["part", 250750], ["hotel", 0]],
    );
    assert.equal(quote.cancellation.refundable, false);
    assert.ok(quote.quoteToken.length > 20);
  });

  it("refuses more rooms than are left, and guests who don't fit", async () => {
    assert.equal((await call("POST", `/booking/quote?ndid=${NDID}`, quoteBody(3))).body.error.code, "ROOMS_UNAVAILABLE");
    const crowd = { ...quoteBody(), rooms: [{ adults: 3, children: 1, childAges: [5], infants: 0 }] };
    assert.equal((await call("POST", `/booking/quote?ndid=${NDID}`, crowd)).body.error.code, "GUESTS_DONT_FIT");
  });

  let paid = { ref: "", token: "" };

  it("books online: pending until Razorpay says paid, then confirmed once, rooms taken, mails sent", async () => {
    const quote = (await call("POST", `/booking/quote?ndid=${NDID}`, quoteBody())).body.data;
    const key = "idem-key-0001";
    const r = await call("POST", `/bookings?ndid=${NDID}`, { hid: HID, quoteToken: quote.quoteToken, paymentOption: "full", guest: guest() }, { "idempotency-key": key });
    assert.equal(r.status, 201);
    const created = r.body.data;
    assert.match(created.bookingRef, /^B20261208\d{5}$/);
    assert.equal(created.status, "pending_payment");
    assert.equal(created.payment.keyId, "rzp_live_hotelkey");
    assert.equal(created.payment.amount, 1003000);
    paid = { ref: created.bookingRef, token: created.accessToken };

    // a double click answers the same booking
    const again = await call("POST", `/bookings?ndid=${NDID}`, { hid: HID, quoteToken: quote.quoteToken, paymentOption: "full", guest: guest() }, { "idempotency-key": key });
    assert.equal(again.body.data.bookingRef, created.bookingRef);

    // nexon's shape is in the database for the dashboard
    const doc = await mongoose.connection.collection("Bookings").findOne({ bookingId: created.bookingRef });
    assert.equal(doc?.payment.Status, "PENDING");
    assert.equal(doc?.payment.RefNo, created.payment.orderId);
    assert.deepEqual(doc?.Bookings.find((b: Json) => b.RoomType === "1"), { RoomType: "1", Qty: 1 });
    assert.equal(doc?.price.Total, 10030);

    const pending = await call("GET", `/bookings/${created.bookingRef}?ndid=${NDID}&token=${created.accessToken}`);
    assert.equal(pending.body.data.status, "pending_payment");

    payments.orders.get(created.payment.orderId)!.state = "paid";
    clock += 5000;
    const done = await call("GET", `/bookings/${created.bookingRef}?ndid=${NDID}&token=${created.accessToken}`);
    assert.equal(done.body.data.status, "confirmed");
    assert.equal(done.body.data.paid, 1003000);
    assert.equal(done.body.data.due, 0);

    const after = await mongoose.connection.collection("Bookings").findOne({ bookingId: created.bookingRef });
    assert.equal(after?.payment.Status, "SUCCESS");
    // on the front desk calendar: the first free room (101 is blocked that night)
    assert.deepEqual(after?.roomNumbers, ["102"]);
    const room = await db().findOne({ ndid: NDID, roomType: "1" });
    assert.deepEqual(room?.inventoryStatus, { "2026-12-20": 2, "2026-12-21": 1 });
    assert.equal(mailer.sent.filter((m) => /Booking confirmed/.test(m.subject)).length, 1);
    assert.equal(mailer.sent.filter((m) => /New booking/.test(m.subject) && m.to === "hotel@example.com").length, 1);

    // polling again changes nothing and mails nothing more
    clock += 5000;
    await call("GET", `/bookings/${created.bookingRef}?ndid=${NDID}&token=${created.accessToken}`);
    assert.equal(mailer.sent.filter((m) => /Booking confirmed/.test(m.subject)).length, 1);
  });

  it("never shows a booking without its token", async () => {
    const r = await call("GET", `/bookings/${paid.ref}?ndid=${NDID}&token=${"x".repeat(43)}`);
    assert.equal(r.status, 404);
    assert.equal(r.body.error.code, "BOOKING_NOT_FOUND");
  });

  it("refuses a booking when the price changed after the quote", async () => {
    const quote = (await call("POST", `/booking/quote?ndid=${NDID}`, quoteBody(1, "2"))).body.data;
    await db().updateOne({ ndid: NDID, roomType: "2" }, { $set: { "changedPrice.weekend": "6500" } });
    const r = await call("POST", `/bookings?ndid=${NDID}`, { hid: HID, quoteToken: quote.quoteToken, paymentOption: "full", guest: guest() });
    assert.equal(r.body.error.code, "PRICE_CHANGED");
    await db().updateOne({ ndid: NDID, roomType: "2" }, { $set: { "changedPrice.weekend": "6000" } });
  });

  it("pay at hotel confirms at once and takes the room; the last room can't be sold twice", async () => {
    const quote = async () => (await call("POST", `/booking/quote?ndid=${NDID}`, quoteBody(1, "2"))).body.data;
    const book = (token: string, phone: string) =>
      call("POST", `/bookings?ndid=${NDID}`, { hid: HID, quoteToken: token, paymentOption: "hotel", guest: guest("ravi@example.com", phone) });
    // two guests see the last suite at the same time
    const [q1, q2] = [await quote(), await quote()];
    const first = await book(q1.quoteToken, "9000000001");
    assert.equal(first.body.data.status, "confirmed");
    assert.equal(first.body.data.payment, undefined);
    const doc = await mongoose.connection.collection("Bookings").findOne({ bookingId: first.body.data.bookingRef });
    assert.equal(doc?.payment.Status, "PAY_AT_HOTEL");
    const second = await book(q2.quoteToken, "9000000002");
    assert.equal(second.status, 409);
    assert.match(second.body.error.code, /ROOMS_UNAVAILABLE|PRICE_CHANGED/);
    assert.equal((await mongoose.connection.collection("Rooms").findOne({ ndid: NDID, roomType: "2" }))?.inventoryStatus["2026-12-20"], 0);
  });

  it("an unpaid booking expires after the payment window, and a failed one can retry", async () => {
    const quote = (await call("POST", `/booking/quote?ndid=${NDID}`, quoteBody())).body.data;
    const r = (await call("POST", `/bookings?ndid=${NDID}`, { hid: HID, quoteToken: quote.quoteToken, paymentOption: "part", guest: guest() })).body.data;
    assert.equal(r.payment.amount, 250750);
    payments.orders.get(r.payment.orderId)!.state = "failed";
    clock += 5000;
    const failed = await call("GET", `/bookings/${r.bookingRef}?ndid=${NDID}&token=${r.accessToken}`);
    assert.equal(failed.body.data.status, "payment_failed");
    const retry = await call("POST", `/bookings/${r.bookingRef}/payment-order?ndid=${NDID}&token=${r.accessToken}`);
    assert.equal(retry.status, 200);
    assert.notEqual(retry.body.data.orderId, r.payment.orderId);
    clock += 50 * 60_000;
    const expired = await call("GET", `/bookings/${r.bookingRef}?ndid=${NDID}&token=${r.accessToken}`);
    assert.equal(expired.body.data.status, "expired");
  });

  it("takes 25% to confirm: the payment is stored, invoiced once, emailed, and downloaded only with the token", async () => {
    const rows = mongoose.connection.collection("booking_engine_payments");
    const quote = (await call("POST", `/booking/quote?ndid=${NDID}`, { ...quoteBody(), checkIn: "2026-12-26", checkOut: "2026-12-27" })).body.data;
    const body = { hid: HID, quoteToken: quote.quoteToken, paymentOption: "part", guest: guest("part@example.com", "9111111111") };
    const r = (await call("POST", `/bookings?ndid=${NDID}`, body)).body.data;
    const orderId = r.payment.orderId;
    const open = await rows.findOne({ orderId });
    assert.deepEqual([open?.status, open?.bookingRef, open?.amount, open?.total], ["created", r.bookingRef, quote.total / 4, quote.total]);
    const pdf = (token: string) => fetch(`${base}/bookings/${r.bookingRef}/invoice?ndid=${NDID}&token=${token}`);
    const early = await pdf(r.accessToken);
    assert.equal(early.status, 404);
    assert.equal(((await early.json()) as Json).error.code, "INVOICE_NOT_FOUND");

    payments.orders.get(orderId)!.state = "paid";
    clock += 5000;
    const done = (await call("GET", `/bookings/${r.bookingRef}?ndid=${NDID}&token=${r.accessToken}`)).body.data;
    assert.deepEqual([done.status, done.paid, done.due], ["confirmed", quote.total / 4, (quote.total * 3) / 4]);
    const row = await rows.findOne({ orderId });
    assert.deepEqual([row?.status, row?.paymentId], ["paid", `pay_${orderId}`]);
    assert.match(row?.invoice.number, /^INV\/26-27\/\d{5}$/);
    assert.deepEqual([row?.invoice.paid, row?.invoice.due], [done.paid, done.due]);

    const mail = mailer.sent.find((m) => m.to === "part@example.com" && /Booking confirmed/.test(m.subject))!;
    assert.equal(mail.attachments?.[0]?.contentType, "application/pdf");
    const res = await pdf(r.accessToken);
    assert.equal(res.headers.get("content-type"), "application/pdf");
    const bytes = Buffer.from(await res.arrayBuffer());
    // INVOICE_OUT=<file>: keep the PDF, to look at it
    if (process.env.INVOICE_OUT) writeFileSync(process.env.INVOICE_OUT, bytes);
    assert.match(bytes.toString("latin1"), /Standard Room - /);
    assert.match(bytes.toString("latin1"), /ADVANCE PAYMENT INVOICE/);
    assert.match(bytes.toString("latin1"), /Advance paid \\\(25%/);
    assert.equal((await pdf("x".repeat(43))).status, 404);
    assert.equal((await rows.findOne({ orderId }))?.invoice.number, row?.invoice.number);

    // the signed-in guest's download needs a session
    assert.equal((await fetch(`${base}/guest/bookings/${r.bookingRef}/invoice?ndid=${NDID}`)).status, 401);

    // paid before payments were recorded: the record and invoice are made on the first download, once
    await rows.deleteOne({ orderId });
    const both = await Promise.all([pdf(r.accessToken), pdf(r.accessToken)]);
    assert.deepEqual(both.map((x) => x.status), [200, 200]);
    assert.equal(await rows.countDocuments({ bookingRef: r.bookingRef, status: "paid" }), 1);
    await db().updateOne({ ndid: NDID, roomType: "1" }, { $unset: { "inventoryStatus.2026-12-26": "" } });
  });

  it("bookings confirmed at the same moment get different rooms; one too many stays without", async () => {
    const all = mongoose.connection.collection("Bookings");
    const refs = ["R1", "R2", "R3", "R4"];
    const docs = refs.map((bookingId) => ({ ndid: NDID, hId: HID, bookingId, checkIn: "2027-01-05", checkOut: "2027-01-07", roomNumbers: [] as string[], payment: { Status: "PAY_AT_HOTEL" }, engine: { status: "confirmed", slots: { "1": 1 } } }));
    await all.insertMany(docs.map((d) => ({ ...d })));
    const repo = new BookingRepository();
    await Promise.all(docs.map((d) => repo.assignRooms(d as never)));
    // whoever lost every race is given a room now, as long as there is one
    for (const d of docs) await repo.assignRooms(d as never);
    const rows = await all.find({ bookingId: { $in: refs } }).toArray();
    assert.deepEqual(rows.flatMap((r) => r.roomNumbers).sort(), ["101", "102", "103"]);
    // the next guest can have the room on the day this one leaves
    const next = { ...docs[0]!, bookingId: "R5", checkIn: "2027-01-07", checkOut: "2027-01-08" };
    await all.insertOne({ ...next });
    assert.deepEqual(await repo.assignRooms(next as never), ["101"]);
    await all.deleteMany({ bookingId: { $in: [...refs, "R5"] } });
  });

  let session = "";

  it("logs a guest in with a code emailed to their booking's address", async () => {
    const unknown = await call("POST", `/guest/otp${q()}`, { phone: "9999999999" });
    assert.equal(unknown.body.error.code, "GUEST_NOT_FOUND");
    const sent = await call("POST", `/guest/otp${q()}`, { phone: "9876543210" });
    assert.equal(sent.status, 200);
    assert.match(sent.body.data.sentTo, /^ad.+@example\.com$/);
    assert.equal((await call("POST", `/guest/otp${q()}`, { phone: "9876543210" })).body.error.code, "TOO_SOON");
    assert.equal((await call("POST", `/guest/verify?ndid=${NDID}`, { phone: "9876543210", code: "000000" })).body.error.code, "INVALID_CODE");
    const code = mailer.lastCode("aditi@example.com");
    const ok = await call("POST", `/guest/verify?ndid=${NDID}`, { phone: "+91 98765 43210", code });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.name, "Aditi Sharma");
    session = ok.body.data.token;
    // a code works once
    assert.equal((await call("POST", `/guest/verify?ndid=${NDID}`, { phone: "9876543210", code })).body.error.code, "INVALID_CODE");
  });

  it("a stranger registering someone's number gets no code: it goes to the booking's email", async () => {
    clock += 60_000;
    const r = await call("POST", `/guest/register${q()}`, { fullName: "Mallory", email: "mallory@evil.test", phone: "9876543210", marketing: false });
    assert.equal(r.status, 200);
    assert.match(r.body.data.sentTo, /@example\.com$/);
    assert.equal(mailer.sent.filter((m) => m.to === "mallory@evil.test").length, 0);
  });

  it("lists only the guest's own bookings and needs a session", async () => {
    assert.equal((await call("GET", `/guest/bookings?ndid=${NDID}`)).body.error.code, "SIGNED_OUT");
    const auth = { authorization: `Bearer ${session}` };
    const list = await call("GET", `/guest/bookings?ndid=${NDID}`, undefined, auth);
    assert.equal(list.status, 200);
    assert.ok(list.body.data.bookings.length >= 2);
    assert.ok(list.body.data.bookings.every((b: Json) => b.guestEmail === "aditi@example.com"));
    const detail = await call("GET", `/guest/bookings/${paid.ref}?ndid=${NDID}`, undefined, auth);
    assert.equal(detail.body.data.status, "confirmed");
  });

  it("cancels with a code: no refund promised, rooms given back, hotel told", async () => {
    const auth = { authorization: `Bearer ${session}` };
    const preview = await call("GET", `/guest/bookings/${paid.ref}/cancellation?ndid=${NDID}`, undefined, auth);
    assert.equal(preview.body.data.fee, 1003000);
    assert.equal(preview.body.data.refund, 0);
    assert.equal((await call("POST", `/guest/bookings/${paid.ref}/cancel?ndid=${NDID}`, { code: "123456" }, auth)).body.error.code, "OTP_REQUIRED");
    const sent = await call("POST", `/guest/bookings/${paid.ref}/cancel-otp?ndid=${NDID}`, undefined, auth);
    assert.equal(sent.status, 200);
    const code = mailer.lastCode("aditi@example.com");
    const done = await call("POST", `/guest/bookings/${paid.ref}/cancel?ndid=${NDID}`, { code, reason: "Plans changed" }, auth);
    assert.equal(done.status, 200);
    const doc = await mongoose.connection.collection("Bookings").findOne({ bookingId: paid.ref });
    assert.equal(doc?.payment.Status, "CANCELLED");
    assert.deepEqual(doc?.roomNumbers, []);
    const room = await db().findOne({ ndid: NDID, roomType: "1" });
    assert.deepEqual(room?.inventoryStatus, { "2026-12-20": 3, "2026-12-21": 2 });
    assert.ok(mailer.sent.some((m) => /cancelled by the guest/.test(m.subject) && m.to === "hotel@example.com"));
    assert.equal((await call("POST", `/guest/bookings/${paid.ref}/cancel?ndid=${NDID}`, { code }, auth)).body.error.code, "CANCELLED");
  });

  it("searches bookable hotels across Eazotel by name or city, safely", async () => {
    const byCity = await call("GET", "/booking/hotels?q=goa");
    assert.equal(byCity.status, 200);
    assert.deepEqual(byCity.body.data.hotels.map((h: Json) => [h.ndid, h.hid, h.name]), [[NDID, HID, "Sea View Resort"]]);
    // a hotel without rooms is not offered; odd characters are searched as text
    assert.equal((await call("GET", "/booking/hotels?q=Someone")).body.data.hotels.length, 0);
    assert.equal((await call("GET", "/booking/hotels?q=" + encodeURIComponent("(.*[")) ).status, 200);
  });

  it("an Eazotel-wide login (ndid=all) sees the guest's bookings at every hotel and works on a hotel's pages", async () => {
    clock += 120_000;
    const sent = await call("POST", "/guest/otp?ndid=all", { phone: "9876543210" });
    assert.equal(sent.status, 200);
    const code = mailer.lastCode("aditi@example.com");
    assert.match([...mailer.sent].reverse().find((m) => m.to === "aditi@example.com")!.subject, /Eazotel/);
    const ok = await call("POST", "/guest/verify?ndid=all", { phone: "9876543210", code });
    assert.equal(ok.status, 200);
    const auth = { authorization: `Bearer ${ok.body.data.token}` };
    const all = await call("GET", "/guest/bookings?ndid=all", undefined, auth);
    assert.ok(all.body.data.bookings.length >= 2);
    const atHotel = await call("GET", `/guest/bookings?ndid=${NDID}`, undefined, auth);
    assert.equal(atHotel.status, 200);
    // a hotel's own login does not work Eazotel-wide
    const hotelOnly = await call("GET", "/guest/bookings?ndid=all", undefined, { authorization: `Bearer ${session}` });
    assert.equal(hotelOnly.body.error.code, "SIGNED_OUT");
  });

  it("stores an enquiry where the dashboard reads them and mails the hotel", async () => {
    const r = await call("POST", `/booking/enquiries?ndid=${NDID}`, {
      hid: HID, type: "corporate", fullName: "Aditi Sharma", email: "aditi@example.com", phone: "9876543210", dates: "10–12 Jan", roomsGuests: "8 rooms",
    });
    assert.equal(r.status, 201);
    assert.match(r.body.data.enquiryId, /^ENQ-/);
    assert.equal(await mongoose.connection.collection("Query_Clients").countDocuments({ ndid: NDID, hId: HID }), 1);
  });

  /* ------------------------------------------------ settings (hotel dashboard + admin console) */

  it("settings: start as the old engine did, never show the secret", async () => {
    const v = await engine.settings.view(NDID, HID, "hotel");
    assert.equal(v.taxRate, 18);
    assert.equal(v.partPercent, 25);
    assert.equal(v.checkInTime, "14:00");
    assert.deepEqual([v.payFull, v.payPart, v.payAtHotel, v.addTax], [true, true, true, true]);
    assert.equal(v.razorpayKeyId, "rzp_live_hotelkey");
    assert.equal(v.hasRazorpaySecret, true);
    assert.doesNotMatch(JSON.stringify(v), /hotelsecret/);
    assert.equal(v.cancellationPolicy, "Cancellation Policy - Non-Refundable");
    assert.equal(v.updatedBy, null);
  });

  it("settings: refuse bad keys, foreign map links and repeated promo codes", async () => {
    const who = { kind: "hotel" as const, id: "u1", email: "owner@example.com" };
    const fails = async (patch: object, text: RegExp) =>
      assert.rejects(engine.settings.update(NDID, HID, patch, who, "hotel"), (e: Json) => e.code === "INVALID_SETTINGS" && text.test(e.message));
    await fails({ razorpayKeyId: "abc" }, /rzp_live_/);
    await fails({ mapEmbedUrl: "https://evil.example.com/map" }, /Embed a map/);
    const promo = { percent: 10, description: "", public: false, active: true, validFrom: null, validTo: null, minNights: 1 };
    await fails({ promoCodes: [{ ...promo, code: "x1y" }, { ...promo, code: "X1Y" }] }, /twice/);
    await fails({ payAtHotel: true, payFull: true, razorpayKeyId: "" }, /Razorpay keys/);
    assert.equal(await mongoose.connection.collection("booking_engine_settings").countDocuments({ ndid: NDID }), 0);
  });

  it("settings: a change reaches the engine and nexon's own record", async () => {
    const staff = { kind: "staff" as const, id: "a1", email: "ops@eazotel.com" };
    const { settings, changed } = await engine.settings.update(
      NDID,
      HID,
      {
        taxRate: 12,
        partPercent: 30,
        checkInTime: "13:00",
        checkOutTime: "10:30",
        houseRules: ["No smoking in rooms", " No smoking in rooms ", "Pets on request"],
        highlights: ["Beach access"],
        nearby: [{ name: "Mandrem Beach", time: "5 min" }],
        logoUrl: "https://media.eazotel.com/x/engine-logo.png",
        mapEmbedUrl: "Beach Road, Mandrem, Goa",
        brandColor: "#112233",
        cancellationPolicy: "Free cancellation until 2 days before.\n\nAfter that <b>one night</b> is charged.",
        promoCodes: [
          { id: "", code: "save10", percent: 10, description: "10% off 2+ nights", public: true, active: true, validFrom: null, validTo: null, minNights: 2 },
          { id: "", code: "LONG3", percent: 20, description: "", public: false, active: true, validFrom: null, validTo: null, minNights: 3 },
        ],
        extras: [
          { id: "", name: "Airport pickup", description: "Goa airport", pricing: "per_stay", price: 1500, needsFlightNumber: true, active: true },
          { id: "", name: "Old extra", description: "", pricing: "per_night", price: 100, needsFlightNumber: false, active: false },
        ],
      },
      staff,
      "hotel",
    );
    assert.ok(changed.includes("taxRate") && changed.includes("mapEmbedUrl") && changed.includes("cancellationPolicy"));
    assert.equal(settings.updatedBy, "Eazotel team");
    assert.equal((await engine.settings.view(NDID, HID, "staff")).updatedBy, "ops@eazotel.com");
    assert.deepEqual(settings.houseRules, ["No smoking in rooms", "Pets on request"]);
    assert.equal(settings.promoCodes[0]!.code, "SAVE10");
    assert.ok(settings.promoCodes[0]!.id && settings.extras[0]!.id);
    assert.equal(settings.mapEmbedUrl, "https://www.google.com/maps/embed?origin=mfe&pb=!1m2!2m1!1sBeach+Road%2C+Mandrem%2C+Goa");
    // nexon's record, which the old engine reads, says the same; the secret is untouched
    const doc = (await mongoose.connection.collection("BookingEngineData").findOne({ ndid: NDID, hId: HID }))!;
    assert.equal(doc.Details.Colors.ButtonColor, "#112233");
    assert.equal(doc.Details.Location, settings.mapEmbedUrl);
    assert.equal(doc.Details.CancellationPolicy, "<p>Free cancellation until 2 days before.</p><p>After that &lt;b&gt;one night&lt;/b&gt; is charged.</p>");
    assert.equal(doc.Details.Gateway.SECRET_KEY, "hotelsecret");
    // saving the same again changes nothing
    assert.deepEqual((await engine.settings.update(NDID, HID, { taxRate: 12 }, staff, "staff")).changed, []);

    const p = (await call("GET", `/booking/property${q()}`)).body.data;
    assert.equal(p.policies.checkInTime, "13:00");
    assert.deepEqual(p.policies.lines, ["No smoking in rooms", "Pets on request"]);
    assert.equal(p.payment.partPercent, 30);
    assert.deepEqual(p.taxSlabs, [{ upTo: null, rate: 12 }]);
    assert.equal(p.logoUrl, "https://media.eazotel.com/x/engine-logo.png");
    assert.equal(p.brandColor, "#112233");
    assert.equal(p.promoEnabled, true);
    assert.deepEqual(p.offers, [{ code: "SAVE10", text: "10% off 2+ nights" }]);
    assert.deepEqual(p.highlights, ["Beach access"]);
    assert.deepEqual(p.nearby, [{ name: "Mandrem Beach", time: "5 min" }]);
    const extras = (await call("GET", `/booking/extras${q()}`)).body.data.extras;
    assert.deepEqual(extras.map((e: Json) => [e.name, e.price, e.needs]), [["Airport pickup", 150000, "flight_number"]]);
  });

  it("settings: the promo code and add-ons are priced on the server", async () => {
    const pickup = (await engine.settings.view(NDID, HID, "hotel")).extras[0]!.id;
    const r = await call("POST", `/booking/quote?ndid=${NDID}`, { ...quoteBody(), extras: [pickup, "unknown"], promoCode: " save10 " });
    assert.equal(r.status, 200);
    const quote = r.body.data;
    // rooms 4,500 + 4,000; 10% off the rooms; 12% tax on what is charged; pickup 1,500 + 12%
    assert.equal(quote.subtotal, 1000000);
    assert.equal(quote.discount, 85000);
    assert.equal(quote.tax, 48600 + 43200 + 18000);
    assert.equal(quote.total, 1000000 - 85000 + 109800);
    assert.deepEqual(quote.promo, { code: "SAVE10", applied: true, message: "10% off 2+ nights" });
    assert.ok(quote.lines.some((l: Json) => l.kind === "extra" && l.label === "Airport pickup" && l.amount === 150000));
    assert.equal(quote.paymentPlans.find((p: Json) => p.option === "part").payNow, Math.round(quote.total * 0.3));
    const short = (await call("POST", `/booking/quote?ndid=${NDID}`, { ...quoteBody(), promoCode: "LONG3" })).body.data;
    assert.deepEqual([short.promo.applied, short.discount], [false, 0]);
    assert.match(short.promo.message, /at least 3 nights/);
    assert.equal((await call("POST", `/booking/quote?ndid=${NDID}`, { ...quoteBody(), promoCode: "NOPE" })).body.data.promo.message, "This code isn't valid.");
  });

  it("settings: bookings and enquiries can be switched off", async () => {
    const who = { kind: "hotel" as const, id: "u1", email: "owner@example.com" };
    await engine.settings.update(NDID, HID, { bookingsOpen: false, enquiriesOpen: false }, who, "hotel");
    const p = (await call("GET", `/booking/property${q()}`)).body.data;
    assert.deepEqual([p.bookingsEnabled, p.enquiriesEnabled], [false, false]);
    assert.equal((await call("GET", `/booking/availability${q("&checkIn=2026-12-20&checkOut=2026-12-22&rooms=2--0")}`)).body.error.code, "BOOKINGS_OFF");
    const enquiry = await call("POST", `/booking/enquiries?ndid=${NDID}`, {
      hid: HID, type: "corporate", fullName: "Aditi Sharma", email: "aditi@example.com", phone: "9876543210", dates: "10–12 Jan", roomsGuests: "8 rooms",
    });
    assert.equal(enquiry.body.error.code, "ENQUIRIES_OFF");
    await engine.settings.update(NDID, HID, { bookingsOpen: true, enquiriesOpen: true }, who, "hotel");
  });

  it("settings: a property kept inside another one's record is saved there", async () => {
    const who = { kind: "hotel" as const, id: "u1", email: "owner@example.com" };
    await engine.settings.update(NDID, SECOND, { brandColor: "#445566", checkInTime: "15:00" }, who, "hotel");
    const doc = (await mongoose.connection.collection("BookingEngineData").findOne({ ndid: NDID, hId: HID }))!;
    assert.equal(doc.hotels[SECOND].Colors.ButtonColor, "#445566");
    assert.notEqual(doc.Details.Colors.ButtonColor, "#445566");
    const p = (await call("GET", `/booking/property?ndid=${NDID}&hid=${SECOND}`)).body.data;
    assert.deepEqual([p.brandColor, p.policies.checkInTime], ["#445566", "15:00"]);
    await assert.rejects(engine.settings.view("other-acct", SECOND, "hotel"), (e: Json) => e.code === "PROPERTY_NOT_FOUND");
  });
});
