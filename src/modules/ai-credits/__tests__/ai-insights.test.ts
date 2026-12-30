import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { AiInsightsService } from "../services/ai-insights.service.js";
import type { CallDay, ChargeDay } from "../types/ai-insights.types.js";
import { TestAiCredits } from "./fakes.js";

const NOW = new Date("2026-12-29T10:00:00Z");
const DAY = "2026-12-28";
const call = (over: Partial<CallDay>): CallDay => ({
  date: DAY,
  tenantId: null,
  service: "whatsapp_ai",
  provider: "openai",
  model: "gpt-6.1-terra",
  calls: 1,
  failed: 0,
  tokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  cost: 0,
  costCurrency: "UNKNOWN",
  lastAt: NOW,
  ...over,
});
const charge = (over: Partial<ChargeDay>): ChargeDay => ({
  date: DAY,
  tenantId: "A",
  service: "whatsapp_ai",
  uses: 1,
  failed: 0,
  charged: 0,
  ...over,
});

describe("AI profit", () => {
  let t: TestAiCredits;
  beforeEach(() => {
    t = TestAiCredits.create();
    t.catalogue.settings = { ...t.catalogue.settings, usdInrRate: 88 };
    // OpenAI's bill: $10 for terra, $2 for gpt-5-mini (dated on the bill)
    t.insights.billed = [
      { date: DAY, model: "gpt-6.1-terra", usd: 10 },
      { date: DAY, model: "gpt-5-mini-2025-08-07", usd: 2 },
    ];
    t.insights.callRows = [
      call({ tenantId: "A", tokens: 750_000, calls: 100 }),
      call({ tenantId: "B", tokens: 250_000, calls: 50 }),
      call({ tenantId: "A", service: "website_chatbot", model: "gpt-5-mini", tokens: 100_000 }),
      // a background job: on the bill, no client
      call({ tenantId: null, service: "unattributed", model: "gpt-5-mini", tokens: 100_000 }),
      // another provider: what gian priced it at, in ₹
      call({ tenantId: "B", service: "chatbot", provider: "sarvam", model: "sarvam-105b", cost: 5, costCurrency: "INR" }),
    ];
    t.insights.chargeRows = [
      charge({ tenantId: "A", uses: 100, charged: 1000 }),
      charge({ tenantId: "B", uses: 50, charged: 100 }),
    ];
    t.insights.paidRows = [
      { ndid: "A", packageName: "Growth", count: 1, taxablePaise: 199_900, totalPaise: 235_882, credits: 1999 },
    ];
  });

  it("shares OpenAI's real bill out over clients by tokens, and adds up to the bill", async () => {
    const p = await t.port.insights.profit(30, NOW);
    const a = p.clients.find((c) => c.ndid === "A")!;
    const b = p.clients.find((c) => c.ndid === "B")!;
    // A: 75% of terra ($7.50) + half of gpt-5-mini ($1) = $8.50 x 88
    assert.equal(a.cost, 748);
    assert.equal(a.costUsd, 8.5);
    assert.equal(a.charged, 1000);
    assert.equal(a.profit, 252);
    assert.equal(a.marginPct, 25.2);
    assert.equal(a.paid, 1999);
    // B: 25% of terra ($2.50 = ₹220) + Sarvam ₹5, charged ₹100: a loss
    assert.equal(b.cost, 225);
    assert.equal(b.profit, -125);
    // the whole bill ($12 = ₹1,056) + Sarvam; the job's half of gpt-5-mini is nobody's
    assert.equal(p.totals.billed, 1056);
    assert.equal(p.totals.billedUsd, 12);
    assert.equal(p.totals.cost, 1061);
    assert.equal(p.totals.otherProviders, 5);
    assert.equal(p.totals.unattributed, 88);
    assert.equal(p.totals.charged, 1100);
    assert.equal(p.totals.profit, 39);
    assert.equal(p.totals.paid, 1999);
    assert.equal(p.totals.gstCollected, 359.82);
    // at the default margin of 1.5
    assert.equal(p.totals.atMargin, 1591.5);
    assert.equal(p.rateAssumed, false);
    assert.deepEqual(p.packages, [{ packageName: "Growth", count: 1, paid: 1999, credits: 1999 }]);
    // 30 Nov – 29 Dec: two months, all free (no charging day set)
    assert.deepEqual(
      p.monthly.map((m) => [m.month, m.phase, m.cost]),
      [
        ["2026-11", "free", 0],
        ["2026-12", "free", 1061],
      ],
    );
    assert.equal(p.daily.find((d) => d.date === DAY)!.cost, 1061);
  });

  it("uses a typical ₹ per $ when none is set, and says so", async () => {
    t.catalogue.settings = { ...t.catalogue.settings, usdInrRate: null };
    const p = await t.port.insights.profit(30, NOW);
    assert.equal(p.rateAssumed, true);
    assert.equal(p.usdInrRate, AiInsightsService.ASSUMED_USD_INR);
  });

  it("shares each day's bill over that day's calls only", async () => {
    t.insights.billed = [
      { date: "2026-12-27", model: "gpt-6.1-terra", usd: 1 },
      { date: DAY, model: "gpt-6.1-terra", usd: 9 },
    ];
    t.insights.callRows = [
      call({ date: "2026-12-27", tenantId: "A", tokens: 100 }),
      call({ date: DAY, tenantId: "B", tokens: 100 }),
    ];
    t.insights.chargeRows = [];
    const p = await t.port.insights.profit(30, NOW);
    // same tokens, but A's day cost $1 and B's $9
    assert.equal(p.clients.find((c) => c.ndid === "A")!.costUsd, 1);
    assert.equal(p.clients.find((c) => c.ndid === "B")!.costUsd, 9);
  });

  it("keeps the free trial apart from the profit of paid use", async () => {
    t.state.settings = { ...t.state.settings, chargingFrom: "2026-12-28" };
    t.insights.billed = [
      { date: "2026-12-20", model: "gpt-6.1-terra", usd: 5 },
      { date: DAY, model: "gpt-6.1-terra", usd: 1 },
    ];
    t.insights.callRows = [
      call({ date: "2026-12-20", tenantId: "A", tokens: 1000 }),
      call({ date: DAY, tenantId: "A", tokens: 1000 }),
    ];
    t.insights.chargeRows = [charge({ date: DAY, tenantId: "A", charged: 132 })];
    const p = await t.port.insights.profit(30, NOW);
    assert.equal(p.chargingFrom, "2026-12-28");
    // free trial: $5 = ₹440, nothing charged
    assert.equal(p.phases.free!.cost, 440);
    assert.equal(p.phases.free!.charged, 0);
    assert.equal(p.phases.free!.to, "2026-12-27");
    // paid use: $1 = ₹88, charged ₹132: ₹44 profit
    assert.equal(p.phases.charging!.cost, 88);
    assert.equal(p.phases.charging!.profit, 44);
    assert.equal(p.phases.charging!.from, "2026-12-28");
    const a = p.clients.find((c) => c.ndid === "A")!;
    assert.equal(a.freeCost, 440);
    assert.equal(a.chargingProfit, 44);
    // overall the free trial still shows
    assert.equal(p.totals.profit, -396);
    assert.equal(p.monthly.at(-1)!.phase, "mixed");
    assert.equal(p.daily.find((d) => d.date === "2026-12-20")!.phase, "free");
  });

  it("estimates calls on days OpenAI hasn't billed yet at the real price per token", async () => {
    t.insights.billed = [{ date: DAY, model: "gpt-6.1-terra", usd: 10 }];
    t.insights.callRows = [
      call({ date: DAY, tenantId: "A", tokens: 1000 }),
      // today: the bill syncs every 6 hours
      call({ date: "2026-12-29", tenantId: "A", tokens: 500 }),
    ];
    t.insights.chargeRows = [];
    const p = await t.port.insights.profit(30, NOW);
    assert.equal(p.clients[0]!.costUsd, 15);
    assert.equal(p.totals.estimated, 440);
    const f = await t.port.insights.featureCosts(30, NOW);
    assert.equal(f.models[0]!.source, "bill");
    assert.equal(f.models[0]!.estimated, true);
  });

  it("one client: its share of the bill, nobody else's leftovers", async () => {
    t.state.settings = { ...t.state.settings, chargingFrom: "2026-12-28" };
    const c = await t.port.insights.client("A", 30, NOW);
    assert.equal(c.totals.cost, 748);
    assert.equal(c.totals.charged, 1000);
    assert.equal(c.totals.paid, 1999);
    assert.equal(c.phases.charging!.profit, 252);
    assert.equal(c.phases.free!.cost, 0);
    assert.deepEqual(
      c.services.map((s) => [s.service, s.cost]),
      [
        ["whatsapp_ai", 660],
        ["website_chatbot", 88],
      ],
    );
    assert.deepEqual(
      c.models.map((m) => [m.model, m.source]),
      [
        ["gpt-6.1-terra", "bill"],
        ["gpt-5-mini", "bill"],
      ],
    );
  });

  it("labels a provider with no bill and no price as unpriced, not free", async () => {
    t.insights.callRows = [call({ tenantId: "A", provider: "sarvam", model: "saaras:v4", calls: 12 })];
    const f = await t.port.insights.featureCosts(30, NOW);
    assert.equal(f.models[0]!.source, "none");
    assert.equal(f.models[0]!.cost, 0);
  });

  it("real price per model: bill ÷ tokens, dated names joined", async () => {
    const rates = await t.port.insights.modelRates(30, NOW);
    const terra = rates.find((r) => r.model === "gpt-6.1-terra")!;
    const mini = rates.find((r) => r.model === "gpt-5-mini")!;
    assert.equal(terra.usdPer1M, 10);
    assert.equal(mini.usdPer1M, 10);
    assert.equal(mini.tokens, 200_000);
    assert.deepEqual(mini.names, ["gpt-5-mini"]);
  });

  it("what a WhatsApp reply really costs, for the packages' estimate", async () => {
    const r = await t.port.insights.replyCost(NOW);
    // (₹660 + ₹220) over 150 replies, 1M tokens over ₹880
    assert.deepEqual(r, { costPerReply: 5.8667, tokensPerCostRupee: 1136 });
  });
});

describe("AI adoption", () => {
  it("counts clients using AI, new ones and active ones, per feature, with what they cost", async () => {
    const t = TestAiCredits.create();
    t.catalogue.settings = { ...t.catalogue.settings, usdInrRate: 88 };
    t.insights.billed = [{ date: DAY, model: "gpt-6.1-terra", usd: 2 }];
    t.insights.callRows = [
      call({ tenantId: "A", calls: 10, failed: 2, tokens: 300, lastAt: new Date("2026-12-28T00:00:00Z") }),
      call({ tenantId: "A", service: "instagram_ai", calls: 3, tokens: 100 }),
      call({ date: "2026-12-10", tenantId: "B", calls: 4, lastAt: new Date("2026-12-10T00:00:00Z") }),
    ];
    t.insights.chargeRows = [charge({ tenantId: "A", charged: 50 })];
    t.insights.first = new Map([
      ["A", new Date("2026-12-20T00:00:00Z")],
      ["B", new Date("2026-10-01T00:00:00Z")],
    ]);
    const v = await t.port.insights.adoption(30, NOW, 10);
    assert.equal(v.totals.usingAi, 2);
    assert.equal(v.totals.adoptionPct, 20);
    assert.equal(v.totals.newInPeriod, 1);
    assert.equal(v.totals.active7, 1);
    assert.equal(v.totals.calls, 17);
    assert.equal(v.totals.failed, 2);
    assert.equal(v.totals.cost, 176);
    assert.equal(v.totals.charged, 50);
    assert.deepEqual(
      v.features.map((f) => [f.service, f.clients, f.calls, f.cost]),
      [
        ["whatsapp_ai", 2, 14, 132],
        ["instagram_ai", 1, 3, 44],
      ],
    );
    const a = v.clients[0]!;
    assert.deepEqual(a.services, ["instagram_ai", "whatsapp_ai"]);
    assert.equal(a.cost, 176);
    assert.equal(a.costUsd, 2);
    assert.equal(a.atMargin, 264);
  });
});
