import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose from "mongoose";

import type { AdsItem, InsightRow } from "../../../integrations/openai-ads/openai-ads-api.client.js";
import { AdsDataRepository } from "../repositories/ads-data.repository.js";
import { LinksRepository } from "../repositories/links.repository.js";
import { SyncRunsRepository } from "../repositories/sync-runs.repository.js";
import type { NewLink, NewSyncRun } from "../types/chatgpt-ads.types.js";

// The real queries and unique indexes on a throwaway local MongoDB (never a shared one):
//   TEST_MONGO_URI="mongodb://127.0.0.1:27099" npm test
const URI = process.env.TEST_MONGO_URI;
const skip = !URI
  ? "TEST_MONGO_URI not set"
  : !/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URI)
    ? "TEST_MONGO_URI is not localhost"
    : false;

const system = { type: "system", id: null, email: null } as const;
const lake = { accountId: "adacct_lake", ndid: "lake" };
const WEEK = { start: "2026-12-24", end: "2026-12-30" };
const link = (over: Partial<NewLink> = {}): NewLink => ({
  ...lake,
  hid: "h1",
  name: "Lake hotel",
  currency: "INR",
  timezone: "Asia/Kolkata",
  keySealed: "v1.a.b.c",
  keyHint: "1234",
  linkedBy: system,
  linkedAt: new Date(),
  connectionId: "c1",
  ...over,
});
const run = (over: Partial<NewSyncRun> = {}): NewSyncRun => ({
  ...lake,
  connectionId: "c1",
  trigger: "manual",
  requestedBy: system,
  days: 90,
  ...over,
});
const item = (id: string, over: Partial<AdsItem> = {}): AdsItem => ({
  id,
  name: id,
  status: "active",
  title: null,
  url: null,
  ...over,
});
const day = (id: string, date: string, spend: number, over: Partial<InsightRow> = {}): InsightRow => ({
  id,
  date,
  name: `old ${id}`,
  campaignId: "cmpn_1",
  adGroupId: null,
  impressions: 100,
  clicks: 10,
  spend,
  conversions: null,
  conversionsValue: null,
  ...over,
});

describe("chatgpt ads repositories on MongoDB", { skip }, () => {
  const links = new LinksRepository();
  const runs = new SyncRunsRepository();
  const data = new AdsDataRepository();

  before(async () => {
    await mongoose.connect(URI!, { dbName: `chatgpt_ads_${Date.now()}`, serverSelectionTimeoutMS: 5000 });
  });
  beforeEach(async () => {
    await mongoose.connection.dropDatabase();
    await Promise.all([links.ensureIndexes(), runs.ensureIndexes(), data.ensureIndexes()]);
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("keeps one account to one property, and a new key keeps the connection", async () => {
    assert.equal((await links.save(link()))?.connectionId, "c1");
    assert.equal(await links.save(link({ ndid: "rival", hid: "r1" })), null);
    assert.equal(await links.save(link({ hid: "h2" })), null);

    await links.setBroken("adacct_lake", "v1.a.b.c", "refused");
    assert.deepEqual(await links.page(null, 10), []);
    const again = await links.save(link({ keySealed: "v1.new", keyHint: "5678", connectionId: "c2" }));
    assert.deepEqual(
      [again?.status, again?.problem, again?.connectionId, again?.keyHint],
      ["active", null, "c1", "5678"],
    );
    // a sync that still held the old key can't break the new one
    await links.setBroken("adacct_lake", "v1.a.b.c", "refused");
    assert.equal((await links.find("adacct_lake"))?.status, "active");

    assert.equal(await links.remove("adacct_lake", "rival"), false);
    assert.equal(await links.remove("adacct_lake", "lake"), true);
  });

  it("queues one run at a time and one per key, and hands each to one worker", async () => {
    const [a, b] = await Promise.all([runs.enqueue(run()), runs.enqueue(run())]);
    assert.equal(Number(a.created) + Number(b.created), 1);
    assert.equal(a.run.id, b.run.id);

    const stale = new Date(Date.now() - 180_000);
    const claimed = (await Promise.all([runs.claim("w1", stale), runs.claim("w2", stale)])).filter(Boolean);
    assert.equal(claimed.length, 1);
    await runs.finish(a.run.id, { status: "done", counts: null, error: null, errorCode: null });

    const daily = run({ trigger: "daily", onceKey: "2026-12-30" });
    const first = await runs.enqueue(daily);
    await runs.finish(first.run.id, { status: "done", counts: null, error: null, errorCode: null });
    assert.equal((await runs.enqueue(daily)).created, false);
    assert.equal(await runs.countManualSince("adacct_lake", new Date(0)), 1);
  });

  it("gives up a run whose server died three times", async () => {
    const { run: queued } = await runs.enqueue(run());
    const future = () => new Date(Date.now() + 1000);
    for (let i = 0; i < 3; i++) assert.equal((await runs.claim("w", future()))?.id, queued.id);
    assert.equal(await runs.claim("w", future()), null);
    const stalled = await mongoose.connection.collection("chatgpt_ads_sync_runs").findOne({ accountId: "adacct_lake" });
    assert.equal(stalled?.errorCode, "STALLED");
    assert.equal((await runs.enqueue(run())).created, true);
  });

  it("replaces a period without doubling it and leaves other days, levels and accounts alone", async () => {
    await data.saveNumbers(lake, "campaign", WEEK, [day("cmpn_1", "2026-12-24", 5), day("cmpn_1", "2026-12-29", 10)]);
    await data.saveNumbers(lake, "ad", WEEK, [day("ad_1", "2026-12-29", 10, { adGroupId: "adgrp_1" })]);
    await data.saveNumbers({ accountId: "adacct_x", ndid: "x" }, "campaign", WEEK, [day("cmpn_1", "2026-12-29", 999)]);
    // the last two days again: a corrected number, and a day that is gone
    await data.saveNumbers(lake, "campaign", { start: "2026-12-29", end: "2026-12-30" }, [
      day("cmpn_1", "2026-12-30", 7, { conversions: 2, conversionsValue: 500 }),
    ]);

    const own = { accountId: "adacct_lake", level: "campaign" } as const;
    assert.deepEqual(
      (await data.daily(own, WEEK)).map((d) => [d.date, d.cost]),
      [
        ["2026-12-24", 5],
        ["2026-12-30", 7],
      ],
    );
    const [total] = await data.perItem(own, WEEK);
    assert.deepEqual(total, {
      id: "cmpn_1",
      impressions: 200,
      clicks: 20,
      cost: 12,
      conversions: 2,
      conversionsValue: 500,
    });
    assert.equal(await data.lastActivity(own), "2026-12-30");
    assert.equal((await data.perItem({ accountId: "adacct_lake", level: "ad", adGroupId: "adgrp_1" }, WEEK)).length, 1);

    await data.purge("adacct_lake");
    assert.deepEqual(await data.daily(own, WEEK), []);
    assert.equal((await data.daily({ accountId: "adacct_x", level: "campaign" }, WEEK)).length, 1);
  });

  it("places ads in their ad group, keeps the listed name and marks what is gone", async () => {
    await data.saveItems(lake, "ad_group", [item("adgrp_1"), item("adgrp_2")], { campaignId: "cmpn_1" });
    await data.saveItems(lake, "ad_group", [item("adgrp_9")], { campaignId: "cmpn_2" });
    await data.saveItems(lake, "ad_group", [item("adgrp_1")], { campaignId: "cmpn_1" });
    const groups = await data.items({ accountId: "adacct_lake", level: "ad_group" });
    assert.deepEqual(groups.map((g) => [g.id, g.status, g.campaignId]).sort(), [
      ["adgrp_1", "active", "cmpn_1"],
      ["adgrp_2", "removed", "cmpn_1"],
      ["adgrp_9", "active", "cmpn_2"],
    ]);

    await data.saveItems(lake, "ad", [item("ad_1", { title: "Stay by the lake" })]);
    await data.placeItems(lake, "ad", [
      day("ad_1", "2026-12-29", 1, { adGroupId: "adgrp_1" }),
      day("ad_gone", "2026-12-29", 1, { adGroupId: "adgrp_1" }),
    ]);
    // the next sync's list must not take the place away again
    await data.saveItems(lake, "ad", [item("ad_1", { title: "Stay by the lake" })]);
    const ads = await data.items({ accountId: "adacct_lake", level: "ad", adGroupId: "adgrp_1" });
    assert.deepEqual(ads.map((a) => [a.id, a.name, a.status, a.title]).sort(), [
      ["ad_1", "ad_1", "active", "Stay by the lake"],
      ["ad_gone", "old ad_gone", "removed", null],
    ]);
  });
});
