import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { WelcomeEmailMessage } from "../services/welcome-email.mailer.js";
import { WelcomeEmailQueue } from "../services/welcome-email.queue.js";
import { InMemoryWelcomeEmails, RecordingMailer, silentLogger } from "./fakes.js";

const job = (userId: string) => ({
  userId,
  ndid: "n1",
  email: `${userId}@hotel.com`,
  name: null,
  hotelName: "Lake View",
  access: [],
});

function setup(options: { maxWaiting?: number; mode?: "send" | "hand_off"; link?: string } = {}) {
  const store = new InMemoryWelcomeEmails();
  const mailer = new RecordingMailer();
  let clock = new Date("2026-11-30T10:00:00Z");
  const pauses: number[] = [];
  const queue = new WelcomeEmailQueue(store, mailer, new WelcomeEmailMessage("https://dashboard.eazotel.com"), silentLogger, {
    gapMs: 1500,
    now: () => clock,
    sleep: async (ms) => {
      pauses.push(ms);
    },
    ...options,
  });
  return { store, mailer, queue, pauses, advance: (ms: number) => (clock = new Date(clock.getTime() + ms)) };
}

describe("WelcomeEmailQueue", () => {
  it("sends one at a time with the gap between emails (never a burst)", async () => {
    const { queue, mailer, pauses } = setup();
    for (let i = 0; i < 5; i += 1) assert.equal(await queue.request(job(`u${i}`), "ops@eazotel.com"), "queued");
    await queue.drain();
    assert.equal(mailer.sent.length, 5);
    assert.equal(pauses.filter((p) => p === 1500).length, 5);
  });

  it("claims first: a second request while one waits or after it was sent sends nothing", async () => {
    const { queue, mailer, advance } = setup();
    assert.equal(await queue.request(job("u1"), null), "queued");
    assert.equal(await queue.request(job("u1"), null), "already_queued");
    await queue.drain();
    assert.equal(await queue.request(job("u1"), null), "already_sent");
    assert.equal(await queue.request(job("u1"), null, true), "cooldown");
    advance(3 * 60_000);
    assert.equal(await queue.request(job("u1"), null, true), "queued");
    await queue.drain();
    assert.equal(mailer.sent.length, 2);
  });

  it("a failed send is recorded and can be asked for again", async () => {
    const { queue, mailer, store } = setup();
    mailer.failNext = 1;
    await queue.request(job("u1"), null);
    await queue.drain();
    assert.equal(store.rows.get("u1")!.status, "failed");
    assert.match(store.rows.get("u1")!.error!, /451/);
    assert.equal(await queue.request(job("u1"), null), "queued");
    await queue.drain();
    assert.equal(store.rows.get("u1")!.status, "sent");
  });

  it("refuses instead of holding an unbounded list", async () => {
    const { queue } = setup({ maxWaiting: 0 });
    assert.equal(await queue.request(job("u1"), null), "busy");
  });

  it("hand_off (gian sends): only queues it with what gian needs, sends nothing, still claims once", async () => {
    const { queue, mailer, store } = setup({ mode: "hand_off", link: "https://dashboard.eazotel.com" });
    assert.equal(await queue.request({ ...job("u1"), access: ["Lake View: Leads"] }, "ops@eazotel.com"), "queued");
    assert.equal(await queue.request(job("u1"), null), "already_queued");
    await queue.drain();
    assert.equal(mailer.sent.length, 0);
    assert.equal(store.rows.get("u1")!.status, "queued");
    assert.equal(store.jobs.get("u1")!.link, "https://dashboard.eazotel.com");
    assert.deepEqual(store.jobs.get("u1")!.access, ["Lake View: Leads"]);
  });
});
