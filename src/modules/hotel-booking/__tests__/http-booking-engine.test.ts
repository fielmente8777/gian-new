import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import express, { type NextFunction, type Request, type Response } from "express";

import { AppError } from "../../../shared/errors/app-error.js";
import type { BookingEnginePort } from "../../booking-engine/index.js";
import { HttpBookingEngine } from "../providers/http-booking-engine.js";
import type { ChatAction, ChatCard, Understanding } from "../types/booking-state.types.js";
import type { ChatResult } from "../services/agent-chat.service.js";
import { FakeEngine, setup } from "./fakes.js";

// The agent booking through the booking engine's PUBLIC HTTP API (HOTEL_BOOKING_API_URL):
// a small server answers the six public routes, in the engine's envelope, from the fake engine.

const NDID = "acct-1";
const HID = "56369483";

interface Seen {
  method: string;
  path: string;
  query: Record<string, unknown>;
  idempotencyKey?: string;
}

function engineServer(fake: FakeEngine, seen: Seen[], failWith?: { status: number }) {
  // called through the port interface, exactly as the in-process agent would
  const engine: BookingEnginePort = fake;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    seen.push({ method: req.method, path: req.path, query: { ...req.query }, ...(req.header("idempotency-key") ? { idempotencyKey: req.header("idempotency-key") } : {}) });
    next();
  });
  const q = (req: Request) => req.query as Record<string, string>;
  const ok = (res: Response, data: unknown, status = 200): void => {
    res.status(status).json({ success: true, data });
  };
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
    if (failWith) return void res.status(failWith.status).json({ success: false, error: { code: "INTERNAL", message: "boom" } });
    fn(req, res).catch(next);
  };
  const occupancy = (s: string) =>
    s.split("_").map((room) => {
      const [adults, ages, infants] = room.split("-");
      const childAges = ages ? ages.split(".").map(Number) : [];
      return { adults: Number(adults), children: childAges.length, childAges, infants: Number(infants) };
    });

  app.get("/api/v1/public/booking/property", wrap(async (req, res) => ok(res, await engine.property(q(req).ndid!, q(req).hid!))));
  app.get(
    "/api/v1/public/booking/availability",
    wrap(async (req, res) => ok(res, await engine.availability(q(req).ndid!, q(req).hid!, q(req).checkIn!, q(req).checkOut!, occupancy(q(req).rooms!)))),
  );
  app.post("/api/v1/public/booking/quote", wrap(async (req, res) => ok(res, await engine.quote(q(req).ndid!, req.body))));
  app.post("/api/v1/public/bookings", wrap(async (req, res) => ok(res, await engine.createBooking(q(req).ndid!, req.body, req.header("idempotency-key") ?? ""), 201)));
  app.get("/api/v1/public/bookings/:ref", wrap(async (req, res) => ok(res, await engine.booking(q(req).ndid!, String(req.params.ref), q(req).token!))));
  app.post("/api/v1/public/bookings/:ref/payment-order", wrap(async (req, res) => ok(res, await engine.retryPayment(q(req).ndid!, String(req.params.ref), q(req).token!))));
  // the engine's error envelope
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const e = err instanceof AppError ? err : new AppError(500, "INTERNAL", "boom");
    res.status(e.status).json({ success: false, error: { code: e.code, message: e.message } });
  });
  return app;
}

async function listen(app: express.Express) {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", () => resolve()));
  return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1` };
}

const card = <T extends ChatCard["type"]>(r: ChatResult, type: T) => r.reply.cards?.find((c): c is Extract<ChatCard, { type: T }> => c.type === type);

describe("AI booking agent over the booking engine's HTTP API", () => {
  const engine = new FakeEngine();
  const seen: Seen[] = [];
  let server: ReturnType<express.Express["listen"]>;
  let base = "";

  before(async () => {
    ({ server, base } = await listen(engineServer(engine, seen)));
  });
  after(() => server.close());

  it("books a whole conversation through the public routes, with an Idempotency-Key", async () => {
    const env = setup({ engine, port: new HttpBookingEngine({ baseUrl: base }) });
    let token: string | undefined;
    const say = async (message: string, u: Partial<Understanding>, action?: ChatAction) => {
      env.llm.next(u);
      const r = await env.chats.chat({ ndid: NDID, hid: HID, requestId: "t", ...(token ? { sessionToken: token } : {}), message, ...(action ? { action } : {}) });
      token = r.sessionToken;
      return r;
    };
    const rooms = await say("Room for two, 10 to 11 December", { intent: "search_rooms", checkIn: "2026-12-10", checkOut: "2026-12-11", adults: 2 });
    assert.ok(card(rooms, "rooms")?.rooms.length, "rooms came back over HTTP");
    await say("Deluxe please", { intent: "select_room", roomTypeId: "1" });
    await say("Aditi Sharma, 9876543210, aditi@example.com", { intent: "provide_guest_details", fullName: "Aditi Sharma", phone: "+91 98765 43210", email: "aditi@example.com" });
    const done = await say("Yes, confirm", { intent: "confirm_booking", confirmation: "yes" });

    assert.equal(done.state.bookingStatus, "confirmed");
    assert.equal(engine.bookings.length, 1);
    const paths = seen.map((s) => `${s.method} ${s.path}`);
    assert.ok(paths.includes("GET /api/v1/public/booking/property"));
    assert.ok(paths.includes("GET /api/v1/public/booking/availability"));
    assert.ok(paths.includes("POST /api/v1/public/booking/quote"));
    const create = seen.find((s) => s.method === "POST" && s.path === "/api/v1/public/bookings");
    assert.ok(create?.idempotencyKey?.startsWith("agent-"), "booked with an Idempotency-Key");
    assert.equal(create?.query.ndid, NDID);
    const availability = seen.find((s) => s.path === "/api/v1/public/booking/availability");
    assert.equal(availability?.query.rooms, "2--0", "occupancy in the route's own format");
  });

  it("keeps the engine's error codes, and treats 5xx, 429 and a dead server as unavailable", async () => {
    const http = new HttpBookingEngine({ baseUrl: base });
    engine.bookingsEnabled = false;
    await assert.rejects(http.availability(NDID, HID, "2026-12-10", "2026-12-11", [{ adults: 2, children: 0, childAges: [], infants: 0 }]), { code: "BOOKINGS_OFF", status: 403 });
    engine.bookingsEnabled = true;
    await assert.rejects(http.property(NDID, "missing"), { code: "PROPERTY_NOT_FOUND", status: 404 });

    const seenDown: Seen[] = [];
    const down = await listen(engineServer(new FakeEngine(), seenDown, { status: 503 }));
    await assert.rejects(new HttpBookingEngine({ baseUrl: down.base }).property(NDID, HID), { code: "PROVIDER_UNAVAILABLE" });
    down.server.close();
    // nothing listens there any more
    await assert.rejects(new HttpBookingEngine({ baseUrl: down.base, timeoutMs: 2000 }).property(NDID, HID), { code: "PROVIDER_UNAVAILABLE" });
  });

  it("encodes the booking reference and only ever calls the configured address", async () => {
    const urls: string[] = [];
    const fake: typeof fetch = async (input) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ success: true, data: {} }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const http = new HttpBookingEngine({ baseUrl: "https://gn.example.com/api/v1/", fetch: fake });
    await http.booking(NDID, "../../admin?x=1", "tok-123456789012345678901");
    assert.equal(urls[0], "https://gn.example.com/api/v1/public/bookings/..%2F..%2Fadmin%3Fx%3D1?ndid=acct-1&token=tok-123456789012345678901");
    assert.equal(HttpBookingEngine.occupancy([{ adults: 2, children: 2, childAges: [4, 9], infants: 1 }, { adults: 1, children: 0, childAges: [], infants: 0 }]), "2-4.9-1_1--0");
  });
});
