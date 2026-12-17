import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { App } from "../../../app.js";
import { testConfig } from "../../auth/__tests__/fakes.js";
import { HotelBookingModule } from "../hotel-booking.module.js";
import { MemoryChatbotLookSource } from "../repositories/chatbot-look.repository.js";
import { MemorySessionStore } from "../repositories/session.repository.js";
import { config, FakeEngine, NOW, ScriptedLlm, silentLogger } from "./fakes.js";

// The chat over HTTP through the real Express app: routes, validation, open CORS, errors.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

describe("POST /api/v1/public/booking-agent/chat", () => {
  const llm = new ScriptedLlm();
  let base = "";
  let server: ReturnType<App["express"]["listen"]>;

  before(async () => {
    const module = new HotelBookingModule({
      config,
      openAiKey: undefined,
      logger: silentLogger,
      engine: new FakeEngine(),
      chatbotEnabled: async (ndid) => ndid !== "switched-off",
      overrides: {
        store: new MemorySessionStore(),
        llm,
        now: () => NOW,
        looks: new MemoryChatbotLookSource({ "acct-1|56369483": { bot_name: "Sparv", theme: { bg_color: "#0a3d62" } } }),
      },
    });
    const app = new App({ config: testConfig().app, logger: silentLogger, modules: [module] });
    server = app.express.listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/public/booking-agent`;
  });
  after(() => server.close());

  const post = async (query: string, body: unknown, origin = "https://hotel-site.test") => {
    const res = await fetch(`${base}/chat${query}`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Json, headers: res.headers };
  };

  it("answers any hotel's domain (open CORS) and issues a session token", async () => {
    llm.next({ intent: "search_rooms", checkIn: "2026-12-10", checkOut: "2026-12-11", adults: 2 });
    const r = await post("?ndid=acct-1&hid=56369483", { message: "Room for 2, 10-11 Dec" });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.match(r.body.data.sessionToken, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(r.body.data.reply.cards[0].type, "rooms");

    const history = await fetch(`${base}/session?ndid=acct-1&hid=56369483`, { headers: { "x-agent-session": r.body.data.sessionToken } });
    const h = (await history.json()) as Json;
    assert.deepEqual(h.data.messages.map((m: Json) => m.role), ["guest", "agent"]);
  });

  it("validates the request: hotel ids, message or action, token shape, action shape", async () => {
    assert.equal((await post("?hid=56369483", { message: "hi" })).status, 400);
    assert.equal((await post("?ndid=acct-1&hid=56369483", {})).status, 400);
    assert.equal((await post("?ndid=acct-1&hid=56369483", { message: "hi", sessionToken: "short" })).status, 400);
    const bad = await post("?ndid=acct-1&hid=56369483", { action: { type: "confirm_booking", confirmationId: "not-a-uuid" } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, "VALIDATION_FAILED");
  });

  it("GET /profile: the hotel's chatbot look, cacheable, open CORS; switched off → not available", async () => {
    const res = await fetch(`${base}/profile?ndid=acct-1&hid=56369483`, { headers: { origin: "https://engine.test" } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
    assert.equal(res.headers.get("cache-control"), "public, max-age=120");
    const body = (await res.json()) as Json;
    assert.equal(body.data.available, true);
    assert.equal(body.data.botName, "Sparv");
    assert.deepEqual(body.data.theme, { primary: "#0a3d62", onPrimary: "#ffffff", accent: "#0a3d62", onAccent: "#ffffff" });

    const off = (await (await fetch(`${base}/profile?ndid=switched-off&hid=56369483`)).json()) as Json;
    assert.equal(off.data.available, false);
    assert.equal(off.data.theme, null);
    assert.equal((await fetch(`${base}/profile?hid=56369483`)).status, 400);
  });

  it("answers the stable error codes", async () => {
    const off = await post("?ndid=switched-off&hid=56369483", { message: "hi" });
    assert.equal(off.status, 403);
    assert.equal(off.body.error.code, "AGENT_OFF");
    const missing = await post("?ndid=acct-1&hid=missing", { message: "hi" });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, "PROPERTY_NOT_FOUND");
  });
});
