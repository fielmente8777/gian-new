import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { pino } from "pino";

import { AuthContext } from "../../auth/index.js";
import { LiveChatDesk } from "../services/live-chat-desk.js";
import { LiveChatHistoryService } from "../services/live-chat-history.service.js";
import { LiveChatSaver } from "../services/live-chat-saver.js";
import type { ChatRecord, HistoryQuery, LiveChatStore } from "../types/history.types.js";
import type { LiveChatRequest } from "../types/live-chat.types.js";

const visitor = { name: "Riya", phone: "9090090001", email: "", checkIn: "", checkOut: "", guests: "" };

class FakeStore implements LiveChatStore {
  readonly saved = new Map<string, ChatRecord>();
  writes = 0;
  down = false;
  async save(records: ChatRecord[]) {
    this.writes += 1;
    if (this.down) throw new Error("no database");
    for (const r of records) this.saved.set(r.id, r);
  }
  async list(ndid: string, { hid, status, before, limit }: HistoryQuery) {
    return [...this.saved.values()]
      .filter((r) => r.ndid === ndid && r.hid === hid && (!status || r.status === status))
      .filter((r) => !before || r.createdAt < before.createdAt)
      .sort((a, b) => +b.createdAt - +a.createdAt)
      .slice(0, limit)
      .map(({ messages, ...r }) => ({ ...r, messageCount: messages.length }));
  }
  async find(ndid: string, id: string) {
    const r = this.saved.get(id);
    return r?.ndid === ndid ? r : null;
  }
}

const person = (ndid: string, user: string, hids?: string[]) =>
  new AuthContext({
    userId: user, ndid, email: `${user}@${ndid}.test`, role: null, isAdmin: !hids, perms: [],
    props: (hids ?? []).map((hid) => ({ hid, perms: [] })), isStaff: false, actor: null, source: "access", sessionId: null,
  });

const setup = (maxWaiting?: number) => {
  const store = new FakeStore();
  const clock = { now: 1_000_000 };
  const saver = new LiveChatSaver(store, pino({ level: "silent" }), maxWaiting);
  const desk = new LiveChatDesk((_event, request) => saver.changed(request), 60_000, () => clock.now);
  const history = new LiveChatHistoryService(store, desk);
  const ring = (sessionId = "session-1") => desk.ask({ ndid: "a", hid: "h1", sessionId, visitor }) as LiveChatRequest;
  const open = (sessionId?: string) => desk.accept(ring(sessionId), "me", "me@a.test") as LiveChatRequest;
  return { store, clock, saver, desk, history, ring, open };
};

describe("live chat saving", () => {
  it("writes a whole conversation once, without the visitor's key", async () => {
    const { store, saver, desk, open } = setup();
    const chat = open();
    desk.say(chat, "executive", "Hello", "d1");
    desk.say(chat, "visitor", "Hi", "v1");
    desk.end(chat, "visitor");
    await saver.flush();
    assert.equal(store.writes, 1);
    const saved = store.saved.get(chat.id);
    assert.deepEqual(saved?.messages.map((m) => [m.from, m.text]), [["executive", "Hello"], ["visitor", "Hi"]]);
    assert.equal(saved?.acceptedBy, "me@a.test");
    assert.equal(saved?.endedBy, "visitor");
    assert.ok(!JSON.stringify(saved).includes(chat.visitorKey));
    await saver.flush();
    assert.equal(store.writes, 1);
  });

  it("saves a missed request, but not one that still rings", async () => {
    const { store, saver, desk, ring } = setup();
    const request = ring();
    await saver.flush();
    assert.equal(store.saved.size, 0);
    desk.leave(request.id, request.visitorKey);
    await saver.flush();
    assert.equal(store.saved.get(request.id)?.status, "missed");
  });

  it("the chat goes on while the database is down, and is saved after", async () => {
    const { store, saver, desk, open } = setup();
    const chat = open();
    store.down = true;
    await saver.flush();
    assert.ok(desk.say(chat, "visitor", "Still here", "v1"));
    store.down = false;
    await saver.stop();
    assert.equal(store.saved.get(chat.id)?.messages.length, 1);
  });

  it("keeps a limited number waiting", async () => {
    const { store, saver, open } = setup(2);
    const [first] = ["session-1", "session-2", "session-3"].map((s) => open(s));
    await saver.flush();
    assert.equal(store.saved.size, 2);
    assert.ok(!store.saved.has(first?.id ?? ""));
  });
});

describe("live chat history", () => {
  it("is for everyone at the property, and nobody else", async () => {
    const { saver, history, open } = setup();
    const chat = open();
    await saver.flush();
    const query = { hid: "h1", limit: 20 };
    for (const who of [person("a", "owner"), person("a", "colleague", ["h1"])]) {
      assert.equal((await history.list(who, query)).items[0]?.acceptedBy, "me@a.test");
      assert.equal((await history.read(who, chat.id)).requestId, chat.id);
    }
    await assert.rejects(history.list(person("a", "lodge", ["h2"]), query), { code: "PROPERTY_NOT_FOUND" });
    await assert.rejects(history.read(person("a", "lodge", ["h2"]), chat.id), { code: "CHAT_NOT_FOUND" });
    await assert.rejects(history.read(person("b", "owner"), chat.id), { code: "CHAT_NOT_FOUND" });
    assert.deepEqual((await history.list(person("b", "owner"), query)).items, []);
  });

  it("shows a chat cut off by a restart as ended", async () => {
    const { store, saver, history, open } = setup();
    open();
    await saver.flush();
    const owner = person("a", "owner");
    assert.equal((await history.list(owner, { hid: "h1", limit: 20 })).items[0]?.status, "open");
    const restarted = new LiveChatHistoryService(store, new LiveChatDesk(() => undefined));
    assert.equal((await restarted.list(owner, { hid: "h1", limit: 20 })).items[0]?.status, "ended");
  });

  it("gives `next` only when there is more", async () => {
    const { clock, saver, history, open } = setup();
    for (const s of ["session-1", "session-2", "session-3"]) {
      clock.now += 1000;
      open(s);
    }
    await saver.flush();
    const owner = person("a", "owner");
    const first = await history.list(owner, { hid: "h1", limit: 2 });
    assert.equal(first.items.length, 2);
    assert.equal(first.next, `${first.items[1]?.createdAt}_${first.items[1]?.requestId}`);
    assert.equal((await history.list(owner, { hid: "h1", limit: 3 })).next, null);
  });
});
