import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import mongoose from "mongoose";

import { HistoryQueryDto } from "../dtos/live-chat.dto.js";
import { LiveChatsRepository } from "../repositories/live-chats.repository.js";
import type { ChatRecord } from "../types/history.types.js";

// The live_chats collection against a real local MongoDB (see auth.mongo.test.ts for how to start
// one). Skipped when AUTH_TEST_MONGO_URI is not set or not localhost.
const URI = process.env.AUTH_TEST_MONGO_URI ?? "";
const skip = !/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(URI) ? "AUTH_TEST_MONGO_URI is not a local MongoDB" : false;

const record = (over: Partial<ChatRecord> = {}): ChatRecord => ({
  id: randomUUID(), ndid: "a", hid: "h1", status: "accepted",
  visitor: { name: "Riya", phone: "9090090001", email: "", checkIn: "", checkOut: "", guests: "" },
  acceptedBy: "me@a.test", messages: [{ seq: 1, from: "visitor", text: "Hi", at: new Date() }],
  createdAt: new Date(1_800_000_000_000), lastActivityAt: new Date(), endedAt: null, endedBy: null, ...over,
});

describe("live_chats", { skip }, () => {
  const repository = new LiveChatsRepository();
  before(async () => {
    await mongoose.connect(URI, { dbName: `live_chat_test_${randomUUID().slice(0, 8)}` });
    await repository.ensureIndexes();
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("replaces a chat saved again, sets its delete date, and keeps accounts apart", async () => {
    const chat = record({ hid: "h9" });
    await repository.save([chat]);
    await repository.save([{ ...chat, endedBy: "visitor", messages: [...chat.messages, { seq: 2, from: "executive", text: "Hello", at: new Date() }] }]);
    const list = await repository.list("a", { hid: "h9", limit: 5 });
    assert.equal(list.length, 1);
    assert.equal(list[0]?.messageCount, 2);
    assert.ok(!("messages" in (list[0] ?? {})));
    assert.equal((await repository.find("a", chat.id))?.messages[1]?.text, "Hello");
    assert.equal(await repository.find("b", chat.id), null);
    const doc = await mongoose.connection.collection<{ _id: string; expiresAt: Date }>("live_chats").findOne({ _id: chat.id });
    assert.equal(+(doc?.expiresAt ?? 0) - +chat.createdAt, 180 * 86_400_000);
    const indexes = await mongoose.connection.collection("live_chats").indexes();
    assert.ok(indexes.some((i) => i.expireAfterSeconds === 0));
  });

  it("pages through chats made at the same moment without losing one, and filters missed", async () => {
    const all = Array.from({ length: 5 }, (_, i) => record({ status: i === 0 ? "missed" : "accepted" }));
    await repository.save(all);
    const seen: string[] = [];
    let before: string | undefined;
    for (let page = 0; page < 3; page++) {
      const query = HistoryQueryDto.schema.parse({ hid: "h1", limit: 2, before });
      const rows = await repository.list("a", query);
      seen.push(...rows.map((r) => r.id));
      const last = rows.at(-1);
      before = last && `${last.createdAt.getTime()}_${last.id}`;
    }
    assert.deepEqual([...seen].sort(), all.map((r) => r.id).sort());
    assert.equal((await repository.list("a", { hid: "h1", status: "missed", limit: 5 })).length, 1);
  });
});
