import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import type { RequestHandler } from "express";
import { pino } from "pino";

import { App } from "../../../app.js";
import { AuthContext, type AuthenticateMiddleware } from "../../auth/index.js";
import { testConfig } from "../../auth/__tests__/fakes.js";
import { LiveChatModule } from "../live-chat.module.js";

// token "<ndid>:<user>:<hids or *>"
const auth = {
  require: (): RequestHandler => (req, _res, next) => {
    const [ndid = "", user = "", hids = ""] = (req.get("authorization") ?? "").replace("Bearer ", "").split(":");
    req.auth = new AuthContext({
      userId: user, ndid, email: `${user}@${ndid}.test`, role: null, isAdmin: hids === "*", perms: [],
      props: hids.split(",").map((hid) => ({ hid, perms: [] })), isStaff: false, actor: null, source: "access", sessionId: null,
    });
    next();
  },
} as unknown as AuthenticateMiddleware;

const OWNER = "a:owner:*";
const VILLA = "a:villa:h1";
const LODGE = "a:lodge:h2";
const OTHER = "b:owner:*";

describe("live chat over HTTP", () => {
  const logger = pino({ level: "silent" });
  const module = new LiveChatModule({
    logger,
    auth,
    hotels: { chatbotEnabled: async (ndid) => ndid !== "off", hasProperty: async (_ndid, hid) => hid.startsWith("h") },
  });
  const server = new App({ config: testConfig({}).app, logger, modules: [module] }).express.listen(0);
  let base = "";

  before(async () => {
    if (!server.listening) await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  });
  after(() => {
    module.stopping();
    server.close();
  });

  const call = async (path: string, { token = "", body }: { token?: string; body?: unknown } = {}) => {
    const res = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: body ? JSON.stringify(body) : undefined,
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
  const ask = (ndid: string, hid: string) =>
    call("/public/live-chat", { body: { ndid, hid, sessionId: "session-1", visitor: { name: "Riya", phone: 12, checkIn: "soon" } } });
  const listen = async (token: string) => {
    const res = await fetch(`${base}/live-chat/stream`, { headers: { authorization: `Bearer ${token}` } });
    const heard = { text: "" };
    void (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) heard.text += decoder.decode(chunk);
    })().catch(() => undefined);
    return heard;
  };

  it("refuses unknown properties and accounts with the chatbot off", async () => {
    assert.equal((await ask("a", "x9")).body.error.code, "PROPERTY_NOT_FOUND");
    assert.equal((await ask("off", "h1")).body.error.code, "LIVE_CHAT_OFF");
  });

  it("only the visitor's property hears, sees and can accept; then both sides chat", async () => {
    const [owner, villa, lodge, other] = await Promise.all([OWNER, VILLA, LODGE, OTHER].map(listen));
    const asked = (await ask("a", "h1")).body.data;
    const id = asked.requestId;
    await new Promise((r) => setTimeout(r, 100));

    assert.match(owner?.text ?? "", new RegExp(`event: ring\ndata: .*${id}`));
    assert.match(villa?.text ?? "", /event: ring/);
    assert.doesNotMatch(villa?.text ?? "", /Riya/);
    assert.doesNotMatch(lodge?.text ?? "", /event/);
    assert.doesNotMatch(other?.text ?? "", /event/);

    const waiting = (await call("/live-chat/ringing", { token: VILLA })).body.data;
    // a badly typed detail is left out, it never blocks the visitor
    assert.deepEqual(waiting[0].visitor, { name: "Riya", phone: "", email: "", checkIn: "", checkOut: "", guests: "" });
    for (const token of [LODGE, OTHER]) {
      assert.deepEqual((await call("/live-chat/ringing", { token })).body.data, []);
      assert.equal((await call(`/live-chat/${id}/accept`, { token, body: {} })).status, 404);
    }

    assert.equal((await call(`/live-chat/${id}/accept`, { token: VILLA, body: {} })).status, 200);
    assert.equal((await call(`/live-chat/${id}/accept`, { token: OWNER, body: {} })).status, 409);
    assert.equal((await call(`/public/live-chat/${id}`)).body.data.status, "accepted");

    const key = { visitorKey: asked.visitorKey };
    await call(`/live-chat/${id}/reply`, { token: VILLA, body: { text: "Hello", clientId: "d1" } });
    await call(`/public/live-chat/${id}/messages`, { body: { ...key, text: "Hi", clientId: "v1" } });
    const read = (await call(`/public/live-chat/${id}/messages/read`, { body: { ...key, after: 1 } })).body.data;
    assert.deepEqual(read.messages.map((m: { text: string }) => m.text), ["Hi"]);
    assert.equal((await call(`/public/live-chat/${id}/messages/read`, { body: { visitorKey: "wrong" } })).status, 404);
    assert.equal((await call(`/live-chat/${id}`, { token: OWNER })).status, 404);
    assert.equal((await call("/live-chat/chats", { token: VILLA })).body.data.length, 1);

    assert.equal((await call(`/public/live-chat/${id}/leave`, { body: key })).status, 200);
    assert.equal((await call(`/live-chat/${id}`, { token: VILLA })).body.data.endedBy, "visitor");
    assert.equal((await call(`/live-chat/${id}/reply`, { token: VILLA, body: { text: "?", clientId: "d2" } })).status, 410);
  });
});
