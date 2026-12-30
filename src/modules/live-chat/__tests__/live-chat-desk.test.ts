import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  CHAT_IDLE_MS,
  LiveChatDesk,
  MAX_CHAT_CHARS,
  MAX_CHAT_MESSAGES,
  MAX_RINGING_PER_PROPERTY,
  VISITOR_AWAY_MS,
} from "../services/live-chat-desk.js";
import type { LiveChatEvent, LiveChatRequest } from "../types/live-chat.types.js";

const visitor = { name: "Riya", phone: "9090090001", email: "", checkIn: "", checkOut: "", guests: "" };

const setup = (ringMs = 1000) => {
  const events: LiveChatEvent[] = [];
  const clock = { now: 1_000_000 };
  const desk = new LiveChatDesk((e) => events.push(e), ringMs, () => clock.now);
  const ask = (sessionId = "session-1", hid = "h1", ndid = "a") => desk.ask({ ndid, hid, sessionId, visitor });
  const ring = (sessionId?: string) => ask(sessionId) as LiveChatRequest;
  const open = (sessionId?: string) => desk.accept(ring(sessionId), "me") as LiveChatRequest;
  return { events, clock, desk, ask, ring, open };
};

describe("live chat desk", () => {
  it("rings once for a double click, and tells only ids", () => {
    const { events, ring } = setup();
    assert.equal(ring().id, ring().id);
    assert.deepEqual(events, [{ name: "ring", ndid: "a", hid: "h1", requestId: ring().id }]);
  });

  it("is missed when nobody accepts in time", async () => {
    const { desk, ring, events } = setup(20);
    const request = ring();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(request.status, "missed");
    assert.equal(events.at(-1)?.name, "closed");
    assert.equal(desk.accept(request, "me"), "missed");
  });

  it("the first Accept wins; the same person again gets the chat", () => {
    const { desk, ring } = setup();
    const request = ring();
    assert.equal(desk.accept(request, "me"), request);
    assert.equal(desk.accept(request, "colleague"), "taken");
    assert.equal(desk.accept(request, "me"), request);
  });

  it("caps what rings per property, not the other properties", () => {
    const { ask } = setup();
    for (let i = 0; i < MAX_RINGING_PER_PROPERTY; i++) ask(`session-${i}`);
    assert.equal(ask("one-more"), null);
    assert.ok(ask("one-more", "h2"));
  });

  it("the visitor needs their key, and only the person who accepted reads the chat", () => {
    const { desk, ring } = setup();
    const request = ring();
    assert.equal(desk.forVisitor(request.id, request.visitorKey), undefined);
    desk.accept(request, "me");
    assert.equal(desk.forVisitor(request.id, "wrong"), undefined);
    assert.equal(desk.forVisitor(request.id, request.visitorKey), request);
    assert.equal(desk.forExecutive(request.id, "a", "colleague"), undefined);
    assert.equal(desk.forExecutive(request.id, "b", "me"), undefined);
    assert.deepEqual(desk.openChats("a", "me"), [request]);
  });

  it("a retried message is added once; an ended chat takes no more", () => {
    const { desk, open } = setup();
    const chat = open();
    desk.say(chat, "visitor", "Hi", "v1");
    desk.say(chat, "visitor", "Hi", "v1");
    assert.equal(chat.messages.length, 1);
    desk.end(chat, "executive");
    assert.equal(desk.say(chat, "visitor", "Hello?", "v2"), null);
    assert.deepEqual(desk.openChats("a", "me"), []);
  });

  it("leaving stops the ring, or ends the chat, only with the key", () => {
    const { desk, ring, open } = setup();
    const request = ring();
    assert.equal(desk.leave(request.id, "wrong"), false);
    assert.equal(desk.leave(request.id, request.visitorKey), true);
    assert.equal(request.status, "missed");
    const chat = open("session-2");
    desk.leave(chat.id, chat.visitorKey);
    assert.equal(chat.endedBy, "visitor");
  });

  it("shows a silent visitor as away; ends and forgets an idle chat", () => {
    const { desk, open, clock, ask } = setup();
    const chat = open();
    clock.now += VISITOR_AWAY_MS;
    assert.equal(desk.isVisitorAway(chat), true);
    desk.forVisitor(chat.id, chat.visitorKey);
    assert.equal(desk.isVisitorAway(chat), false);
    clock.now += CHAT_IDLE_MS;
    assert.equal(desk.get(chat.id)?.endedBy, "idle");
    clock.now += 6 * 60_000;
    ask("session-2");
    assert.equal(desk.get(chat.id), undefined);
  });

  it("keeps only the newest messages", () => {
    const { desk, open } = setup();
    const many = open("session-many");
    for (let i = 0; i < MAX_CHAT_MESSAGES + 5; i++) desk.say(many, "visitor", "x", `v${i}`);
    assert.equal(many.messages.length, MAX_CHAT_MESSAGES);
    const long = open("session-long");
    for (let i = 0; i < 60; i++) desk.say(long, "visitor", "x".repeat(1000), `v${i}`);
    assert.ok(long.messages.reduce((n, m) => n + m.text.length, 0) <= MAX_CHAT_CHARS);
  });
});
