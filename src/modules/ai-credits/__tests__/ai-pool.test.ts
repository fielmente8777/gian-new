import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { CostSyncBusyError, OpenAiNotConfiguredError } from "../errors/ai-credits.errors.js";
import { UtcDays } from "../services/utc-days.js";
import { TestAiCredits } from "./fakes.js";

const NOW = new Date("2026-11-11T09:30:00Z");
const TODAY = "2026-11-11";
const day = (offset: number) => UtcDays.add(TODAY, offset);

describe("UtcDays", () => {
  it("counts whole UTC days", () => {
    assert.equal(UtcDays.of(new Date("2026-11-11T23:59:59Z")), "2026-11-11");
    assert.equal(UtcDays.add("2026-03-01", -1), "2026-02-28");
    assert.deepEqual(UtcDays.range("2026-12-30", "2027-01-01"), ["2026-12-30", "2026-12-31", "2027-01-01"]);
    assert.equal(UtcDays.unix("1970-01-02"), 86_400);
    assert.ok(UtcDays.isDate("2026-02-28"));
    assert.ok(!UtcDays.isDate("2026-02-30"));
  });
});

describe("OpenAI pool", () => {
  let t: TestAiCredits;
  beforeEach(() => {
    t = TestAiCredits.create();
  });

  it("is unknown until a top-up is recorded", async () => {
    t.costs.rows.push({ date: day(-1), lineItem: "x", projectId: null, amountUsd: 3 });
    const o = await t.port.pool.overview(NOW);
    assert.equal(o.openai.trackedSince, null);
    assert.equal(o.openai.remainingUsd, null);
    assert.equal(o.openai.runwayDays, null);
    assert.deepEqual(o.alerts, []);
  });

  it("remaining = top-ups - spend since the first top-up; runway from the last 7 full days", async () => {
    await t.topUps.create({ amountUsd: 100, paidOn: day(-10), note: "opening balance" }, "boss@eazotel.com", NOW);
    await t.topUps.create({ amountUsd: 50, paidOn: day(-2), note: null }, "boss@eazotel.com", NOW);
    // spend before tracking started is not counted
    t.costs.rows.push({ date: day(-20), lineItem: "x", projectId: null, amountUsd: 999 });
    for (let i = 1; i <= 7; i++) t.costs.rows.push({ date: day(-i), lineItem: "x", projectId: null, amountUsd: 2 });
    t.costs.rows.push({ date: TODAY, lineItem: "x", projectId: null, amountUsd: 1 });

    const o = await t.port.pool.overview(NOW);
    assert.equal(o.openai.topUpsUsd, 150);
    assert.equal(o.openai.trackedSince, day(-10));
    assert.equal(o.openai.spentUsd, 15);
    assert.equal(o.openai.remainingUsd, 135);
    assert.equal(o.openai.avgDailyUsd, 2);
    assert.equal(o.openai.runwayDays, 67.5);
    assert.equal(o.openai.spend.todayUsd, 1);
    assert.equal(o.openai.spend.last7Usd, 13);
  });

  it("works out what unused client credits would cost at OpenAI", async () => {
    t.wallets.seed("a", 3000, 1000);
    t.wallets.seed("b", 5000);
    await t.catalogue.createPricing(
      {
        provider: "openai",
        model: "m1",
        inputPrice: 1,
        outputPrice: 1,
        embeddingPrice: 0,
        requestPrice: 0,
        currency: "USD",
        creditConversionRate: 1000,
        status: "active",
      },
      { email: "x", ip: null },
    );
    await t.catalogue.createPricing(
      {
        provider: "openai",
        model: "m2",
        inputPrice: 1,
        outputPrice: 1,
        embeddingPrice: 0,
        requestPrice: 0,
        currency: "USD",
        creditConversionRate: 3000,
        status: "active",
      },
      { email: "x", ip: null },
    );
    await t.topUps.create({ amountUsd: 5, paidOn: TODAY, note: null }, "x", NOW);
    const o = await t.port.pool.overview(NOW);
    assert.equal(o.credits.available, 7000);
    assert.equal(o.coverage.creditsPerUsd, 2000);
    assert.equal(o.coverage.liabilityUsd, 3.5);
    assert.equal(o.coverage.ratio, 1.43);
  });

  it("flags low pool and short runway against the settings", async () => {
    await t.topUps.create({ amountUsd: 30, paidOn: day(-7), note: null }, "x", NOW);
    for (let i = 1; i <= 7; i++) t.costs.rows.push({ date: day(-i), lineItem: "x", projectId: null, amountUsd: 2 });
    const o = await t.port.pool.overview(NOW);
    assert.equal(o.openai.remainingUsd, 16);
    assert.deepEqual(o.alerts, ["low_pool"]);
    t.state.settings.lowPoolUsd = 10;
    t.state.settings.lowRunwayDays = 10;
    assert.deepEqual((await t.port.pool.overview(NOW)).alerts, ["low_runway"]);
  });

  it("reconciles OpenAI's bill with what gian tracked, day by day", async () => {
    t.costs.rows.push({ date: day(-1), lineItem: "gpt-5-mini, input", projectId: null, amountUsd: 4 });
    t.costs.rows.push({ date: day(-1), lineItem: "embeddings", projectId: null, amountUsd: 1 });
    t.tracked.days.push({ date: day(-1), trackedUsd: 3.5, billedUsd: 3, calls: 40 });
    const r = await t.port.pool.reconcile(7, NOW);
    assert.equal(r.days.length, 7);
    assert.equal(r.from, day(-6));
    const y = r.days.find((d) => d.date === day(-1))!;
    assert.deepEqual(y, { date: day(-1), openaiUsd: 5, trackedUsd: 3.5, billedUsd: 3, gapUsd: 1.5, calls: 40 });
    assert.equal(r.totals.gapUsd, 1.5);
    assert.equal(r.lineItems.length, 2);
  });
});

describe("OpenAI cost sync", () => {
  let t: TestAiCredits;
  beforeEach(() => {
    t = TestAiCredits.create();
  });

  it("backfills 30 days on the first run, then re-fetches the last 3", async () => {
    t.openai.add(day(-40), 9);
    t.openai.add(day(-29), 1);
    t.openai.add(day(-1), 2);
    const first = await t.port.sync.run(NOW);
    assert.equal(first.from, day(-29));
    assert.equal(first.to, TODAY);
    assert.equal(first.rows, 2);
    assert.equal(t.openai.calls[0]!.startTime, UtcDays.unix(day(-29)));
    assert.equal(t.openai.calls[0]!.endTime, UtcDays.unix(day(1)));

    const second = await t.port.sync.run(new Date("2026-11-12T01:00:00Z"));
    // latest saved day is 2026-11-10 (day -1): fetch from two days before it
    assert.equal(second.from, day(-3));
  });

  it("is idempotent: running twice leaves the same rows, and revised days replace old ones", async () => {
    t.openai.add(day(-1), 2);
    t.openai.add(day(-1), 0.5, "embeddings");
    await t.port.sync.run(NOW);
    await t.port.sync.run(NOW);
    assert.equal(t.costs.rows.length, 2);
    assert.equal(await t.costs.sumSince(day(-1)), 2.5);

    // OpenAI revises yesterday: the embeddings line is gone, the model line grew
    t.openai.lines = [];
    t.openai.add(day(-1), 3);
    await t.port.sync.run(NOW);
    assert.equal(t.costs.rows.length, 1);
    assert.equal(await t.costs.sumSince(day(-1)), 3);
  });

  it("adds up lines OpenAI split for the same day, item and project", async () => {
    t.openai.add(day(-1), 1);
    t.openai.add(day(-1), 2);
    await t.port.sync.run(NOW);
    assert.equal(t.costs.rows.length, 1);
    assert.equal(t.costs.rows[0]!.amountUsd, 3);
  });

  it("only one server syncs at a time", async () => {
    await t.state.acquireLock("cost-sync", "other-server", new Date(NOW.getTime() + 60_000), NOW);
    await assert.rejects(t.port.sync.run(NOW), CostSyncBusyError);
    // an expired lock is taken over
    await t.port.sync.run(new Date(NOW.getTime() + 120_000));
    assert.equal(t.state.locks.size, 0, "released after the run");
  });

  it("records a failed sync and releases the lock", async () => {
    t.openai.fail = Object.assign(new Error("boom"), { code: "OPENAI_ADMIN_KEY_REJECTED" });
    await assert.rejects(t.port.sync.run(NOW));
    assert.equal(t.state.sync?.ok, false);
    assert.equal(t.state.sync?.error, "OPENAI_ADMIN_KEY_REJECTED");
    assert.equal(t.state.locks.size, 0);
  });

  it("says so when the admin key is not set", async () => {
    const off = TestAiCredits.create({ openai: false });
    await assert.rejects(off.port.sync.run(NOW), OpenAiNotConfiguredError);
    assert.equal((await off.port.pool.overview(NOW)).openai.configured, false);
  });
});

describe("low pool alerts", () => {
  it("emails super admins and extra addresses once per 24 hours per condition", async () => {
    const t = TestAiCredits.create({ recipients: ["boss@eazotel.com", "cto@eazotel.com"] });
    t.state.settings.alertEmails = ["finance@eazotel.com", "boss@eazotel.com"];
    await t.topUps.create({ amountUsd: 10, paidOn: day(-5), note: null }, "x", NOW);
    t.openai.add(day(-1), 2);

    await t.port.sync.run(NOW);
    assert.deepEqual(t.mailer.sent.map((m) => m.to).sort(), [
      "boss@eazotel.com",
      "cto@eazotel.com",
      "finance@eazotel.com",
    ]);
    assert.match(t.mailer.sent[0]!.text, /Remaining \(recorded balance and top-ups minus spend\): \$8\.00/);
    assert.match(t.mailer.sent[0]!.text, /https:\/\/admin\.example\.test\/ai-credits/);

    // six hours later: still low, but already sent today
    await t.port.sync.run(new Date(NOW.getTime() + 6 * 3_600_000));
    assert.equal(t.mailer.sent.length, 3);

    // a day later it goes again
    await t.port.sync.run(new Date(NOW.getTime() + 25 * 3_600_000));
    assert.equal(t.mailer.sent.length, 6);
  });

  it("out of credit: tells support, super admins and the WhatsApp numbers at once, once a day, 3 times at most", async () => {
    const t = TestAiCredits.create({ recipients: ["boss@eazotel.com"], supportEmail: "support@eazotel.com" });
    t.state.settings.alertWhatsappNumbers = ["98765 43210", "+1 555-847-6687", "98765-43210"];
    // no top-up recorded at all: the refusals alone are enough
    t.tracked.failureRows = [
      {
        provider: "openai",
        service: "whatsapp_ai",
        model: "gpt-5-mini",
        httpStatus: 429,
        errorType: "credit_balance_exhausted",
        count: 7,
        firstAt: new Date(NOW.getTime() - 50 * 60_000),
        lastAt: new Date(NOW.getTime() - 5 * 60_000),
      },
      // other failures are not "out of credit"
      { provider: "openai", service: "website_chatbot", model: "x", httpStatus: 404, errorType: "model_not_found", count: 3, firstAt: NOW, lastAt: NOW },
    ];

    const overview = await t.port.pool.overview(NOW);
    assert.equal(overview.openai.outOfCredit?.calls, 7);
    assert.deepEqual(overview.alerts, ["out_of_credit"]);

    assert.deepEqual(await t.port.alerts.check(NOW), ["out_of_credit"]);
    assert.deepEqual(t.mailer.sent.map((m) => m.to).sort(), ["boss@eazotel.com", "support@eazotel.com"]);
    assert.match(t.mailer.sent[0]!.subject, /out of credit/);
    assert.match(t.mailer.sent[0]!.text, /Features affected: whatsapp_ai/);
    assert.deepEqual(
      t.whatsapp.sent.map((w) => w.to),
      ["919876543210", "15558476687"],
      "each number once, with its country code",
    );
    assert.equal(t.whatsapp.sent[0]!.template, "openai_balance_low", "the OpenAI-only template");
    assert.match(t.whatsapp.sent[0]!.params[0]!, /run out of credit: 7 AI replies failed/);
    assert.match(t.whatsapp.sent[0]!.params[1]!, /recharge the OpenAI account \(https:\/\/platform\.openai\.com/);

    const HOUR = 3_600_000;
    const checkAfter = (hours: number) => {
      const at = new Date(NOW.getTime() + hours * HOUR);
      t.tracked.failureRows[0]!.lastAt = at; // still refusing
      return t.port.alerts.check(at);
    };
    assert.deepEqual(await checkAfter(6.5), [], "one message a day");
    assert.deepEqual(await checkAfter(23.9), []);
    assert.deepEqual(await checkAfter(24.1), ["out_of_credit"]);
    assert.match(t.whatsapp.sent.at(-1)!.params[0]!, /\(message 2 of 3\)/);
    assert.deepEqual(await checkAfter(49), ["out_of_credit"]);
    assert.match(t.mailer.sent.at(-1)!.text, /message 3 of 3, the last one/);
    const sent = t.whatsapp.sent.length;
    assert.deepEqual(await checkAfter(74), [], "after 3 messages it stays silent");
    assert.deepEqual(await checkAfter(24 * 30), []);
    assert.equal(t.whatsapp.sent.length, sent);

    // recharged (OpenAI answered again), then it ran out once more: a new problem
    t.tracked.lastAnswer = new Date(NOW.getTime() + 24 * 31 * HOUR);
    assert.deepEqual(await checkAfter(24 * 40), ["out_of_credit"]);
    assert.match(t.whatsapp.sent.at(-1)!.params[0]!, /\(message 1 of 3\)/);
  });

  it("low balance: silent after the limit until money is recorded; running out is told the same day", async () => {
    const t = TestAiCredits.create({ recipients: ["boss@eazotel.com"] });
    t.state.settings.alertMaxReminders = 2;
    await t.topUps.create({ amountUsd: 10, paidOn: day(-5), note: null }, "x", NOW);
    const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);
    assert.deepEqual(await t.port.alerts.check(NOW), ["low_pool"]);

    // it runs out two hours later: told at once, though "low" already went out today
    t.tracked.failureRows = [
      { provider: "openai", service: "whatsapp_ai", model: "m", httpStatus: 429, errorType: "insufficient_quota", count: 1, firstAt: at(2), lastAt: at(2) },
    ];
    assert.deepEqual(await t.port.alerts.check(at(2)), ["out_of_credit"]);
    assert.deepEqual(await t.port.alerts.check(at(3)), []);
    t.tracked.failureRows = [];

    assert.deepEqual(await t.port.alerts.check(at(25)), [], "the last message was 23 hours ago");
    assert.deepEqual(await t.port.alerts.check(at(27)), ["low_pool"]);
    assert.deepEqual(await t.port.alerts.check(at(60)), [], "2 of 2 sent");
    await t.topUps.create({ amountUsd: 5, paidOn: day(0), note: null }, "x", at(61));
    assert.deepEqual(await t.port.alerts.check(at(62)), ["low_pool"], "money came in and it is low again");
  });

  it("two checks at once send one message", async () => {
    const t = TestAiCredits.create({ recipients: ["boss@eazotel.com"] });
    await t.topUps.create({ amountUsd: 10, paidOn: day(-5), note: null }, "x", NOW);
    await Promise.all([t.port.alerts.check(NOW), t.port.alerts.check(NOW)]);
    assert.equal(t.mailer.sent.length, 1);
  });

  it("sends nothing while the pool is healthy", async () => {
    const t = TestAiCredits.create();
    await t.topUps.create({ amountUsd: 500, paidOn: day(-5), note: null }, "x", NOW);
    t.openai.add(day(-1), 2);
    await t.port.sync.run(NOW);
    assert.equal(t.mailer.sent.length, 0);
  });
});

describe("balance from OpenAI's billing page", () => {
  it("the latest balance restarts the count: later top-ups added, spend after its day taken off", async () => {
    const t = TestAiCredits.create();
    await t.topUps.create({ amountUsd: 10, paidOn: day(-10), note: null }, "x", NOW);
    await t.topUps.create({ amountUsd: 40, paidOn: day(-6), note: null, kind: "balance" }, "x", NOW);
    await t.topUps.create({ amountUsd: 50, paidOn: day(-3), note: "as OpenAI shows", kind: "balance" }, "x", NOW);
    await t.topUps.create({ amountUsd: 20, paidOn: day(-1), note: null }, "x", NOW);
    t.costs.rows.push(
      { date: day(-3), lineItem: "gpt-5-mini, input", projectId: null, amountUsd: 5 }, // already in the balance
      { date: day(-2), lineItem: "gpt-5-mini, input", projectId: null, amountUsd: 2 },
      { date: day(-1), lineItem: "gpt-5-mini, output", projectId: null, amountUsd: 1 },
    );

    const { openai } = await t.port.pool.overview(NOW);
    assert.equal(openai.remainingUsd, 67);
    assert.equal(openai.topUpsUsd, 70);
    assert.equal(openai.spentUsd, 3);
    assert.deepEqual(openai.balance, { amountUsd: 50, on: day(-3) });
    assert.equal(openai.trackedSince, day(-3));
  });
});

describe("OpenAI usage screen", () => {
  it("spend per day and model, requests per API key and project, Eazotel features and failures", async () => {
    const t = TestAiCredits.create();
    t.costs.rows.push(
      { date: day(-1), lineItem: "gpt-5-mini, input", projectId: "proj_a", amountUsd: 1.5 },
      { date: day(-1), lineItem: "gpt-5-mini, output", projectId: "proj_a", amountUsd: 0.5 },
      { date: day(0), lineItem: "text-embedding-3-small", projectId: "proj_b", amountUsd: 0.25 },
    );
    const at = UtcDays.unix(day(-1));
    t.usageApi.usageRows = [
      { startTime: at, model: "gpt-5-mini-2025-08-07", apiKeyId: "key_1", projectId: "proj_a", requests: 40, inputTokens: 9000, outputTokens: 1000, cachedTokens: 3000 },
      { startTime: at, model: "gpt-5-mini", apiKeyId: "key_gone", projectId: "proj_a", requests: 2, inputTokens: 10, outputTokens: 5, cachedTokens: 0 },
    ];
    t.usageApi.projectRows = [
      { id: "proj_a", name: "Eazotel production", status: "active" },
      { id: "proj_b", name: "Old", status: "archived" },
    ];
    t.usageApi.keyRows = [
      { id: "key_1", name: "gian", redactedValue: "sk-proj-***abcd", projectId: "proj_a", createdAt: NOW, lastUsedAt: NOW, owner: "support@eazotel.com" },
    ];
    t.tracked.serviceRows = [
      { service: "whatsapp_ai", provider: "openai", model: "gpt-5-mini", calls: 42, failed: 2, inputTokens: 9010, outputTokens: 1005, costUsd: 1.9, lastAt: NOW },
    ];

    const view = await t.port.usage.view(7, NOW);
    assert.equal(view.totals.spendUsd, 2.25);
    assert.equal(view.totals.requests, 42);
    assert.equal(view.totals.cachedTokens, 3000);
    assert.equal(view.daily.find((d) => d.date === day(-1))?.spendByModel["gpt-5-mini"], 2);
    const mini = view.models.find((m) => m.model === "gpt-5-mini");
    assert.equal(mini?.requests, 42, "the dated snapshot counts under its model");
    assert.deepEqual(
      view.apiKeys.map((k) => [k.name, k.project, k.requests]),
      [
        ["gian", "Eazotel production", 40],
        ["Deleted or unknown key", "-", 2],
      ],
    );
    assert.deepEqual(view.projects.map((p) => [p.name, p.spendUsd]), [
      ["Eazotel production", 2],
      ["Old", 0.25],
    ]);
    assert.equal(view.services[0]?.service, "whatsapp_ai");

    await t.port.usage.view(7, NOW);
    assert.equal(t.usageApi.calls, 1, "OpenAI is asked once per 10 minutes");
  });

  it("OpenAI failing still shows the synced spend and says why", async () => {
    const t = TestAiCredits.create();
    t.costs.rows.push({ date: day(0), lineItem: "gpt-5-mini, input", projectId: null, amountUsd: 1 });
    t.usageApi.usage = async () => {
      throw Object.assign(new Error("no"), { code: "OPENAI_ADMIN_KEY_REJECTED" });
    };
    const view = await t.port.usage.view(7, NOW);
    assert.equal(view.usageError, "OPENAI_ADMIN_KEY_REJECTED");
    assert.equal(view.totals.spendUsd, 1);
  });
});

describe("test WhatsApp alert", () => {
  it("sends the template to one number now, says how OpenAI looks, and marks nothing as sent", async () => {
    const t = TestAiCredits.create();
    await t.topUps.create({ amountUsd: 3, paidOn: day(-1), note: null, kind: "balance" }, "x", NOW);
    const sent = await t.port.alerts.sendTest("98765 43210", NOW);
    assert.equal(sent.to, "919876543210");
    assert.equal(t.whatsapp.sent[0]!.template, "openai_balance_low");
    assert.match(t.whatsapp.sent[0]!.params[0]!, /OpenAI balance is low: about \$3\.00 left/);
    assert.deepEqual(await t.state.lastAlert("low_pool"), null, "a test doesn't stop the real alert");
    await assert.rejects(t.port.alerts.sendTest("12", NOW), { code: "BAD_PHONE" });
  });
});
