import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import mongoose from "mongoose";

import { InsightsRepository } from "../repositories/insights.repository.js";
import type { InsightRow } from "../types/insights.types.js";

// The real aggregations of InsightsRepository on a throwaway local MongoDB (never a shared one):
//   TEST_MONGO_URI="mongodb://127.0.0.1:27099" npm test
const URI = process.env.TEST_MONGO_URI;
const skip = !URI
  ? "TEST_MONGO_URI not set"
  : !/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URI)
    ? "TEST_MONGO_URI is not localhost"
    : false;

const ACCOUNT = "5579949329";
const scope = { ndid: "spa", accountIds: [ACCOUNT] };
const row = (r: Partial<InsightRow> & Pick<InsightRow, "report" | "date" | "key">): InsightRow => ({
  campaignId: "11",
  adGroupId: null,
  label: null,
  impressions: 0,
  clicks: 0,
  cost: 0,
  conversions: 0,
  conversionsValue: 0,
  ...r,
});

describe("google ads insights repository on MongoDB", { skip }, () => {
  const repo = new InsightsRepository();

  before(async () => {
    await mongoose.connect(URI!, { dbName: `gads_insights_${Date.now()}`, serverSelectionTimeoutMS: 5000 });
    await repo.ensureIndexes();
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("adds days up per key, most spend first, and keeps other clients out", async () => {
    await repo.replace("spa", ACCOUNT, "keyword", { start: "2026-12-01", end: "2026-12-31", campaignId: null }, [
      row({ report: "keyword", date: "2026-12-01", key: "22~1", label: "spa", adGroupId: "22", clicks: 2, cost: 10, impressions: 50 }),
      row({ report: "keyword", date: "2026-12-02", key: "22~1", label: "spa", adGroupId: "22", clicks: 3, cost: 5, impressions: 50 }),
      row({ report: "keyword", date: "2026-12-02", key: "22~2", label: "resort", adGroupId: "22", clicks: 1, cost: 20, impressions: 10 }),
    ]);
    await repo.replace("other", ACCOUNT, "keyword", { start: "2026-12-01", end: "2026-12-31", campaignId: null }, [
      row({ report: "keyword", date: "2026-12-01", key: "22~9", label: "theirs", cost: 999 }),
    ]);
    const t = await repo.table(scope, "keyword", { level: "account", entityId: ACCOUNT, start: "2026-12-01", end: "2026-12-31" }, 10);
    assert.deepEqual(t.rows.map((r) => [r.label, r.cost, r.clicks]), [["resort", 20, 1], ["spa", 15, 5]]);
    assert.equal(t.rows[1]!.ctr, 0.05);
    const one = await repo.table(scope, "keyword", { level: "adgroup", entityId: "22", start: "2026-12-02", end: "2026-12-02" }, 1);
    assert.equal(one.rows.length, 1);
    assert.equal(one.truncated, true);
    assert.equal(await repo.synced(scope, "keyword"), true);
    assert.equal(await repo.synced(scope, "searchTerm"), false);
  });

  it("replace drops the old days of the range only", async () => {
    await repo.replace("spa", ACCOUNT, "keyword", { start: "2026-12-02", end: "2026-12-02", campaignId: null }, []);
    const t = await repo.table(scope, "keyword", { level: "campaign", entityId: "11", start: "2026-12-01", end: "2026-12-31" }, 10);
    assert.deepEqual(t.rows.map((r) => [r.label, r.cost]), [["spa", 10]]);
  });

  it("hours and days of the week", async () => {
    await repo.replace("spa", ACCOUNT, "hour", { start: "2026-12-01", end: "2026-12-31", campaignId: null }, [
      // 2026-12-07 is a Monday
      row({ report: "hour", date: "2026-12-07", key: "9", clicks: 4 }),
      row({ report: "hour", date: "2026-12-13", key: "9", clicks: 1 }),
      row({ report: "hour", date: "2026-12-13", key: "21", clicks: 2 }),
    ]);
    const h = await repo.hours(scope, { level: "account", entityId: ACCOUNT, start: "2026-12-01", end: "2026-12-31" });
    assert.equal(h.hours.length, 24);
    assert.equal(h.hours[9]!.clicks, 5);
    assert.equal(h.hours[21]!.clicks, 2);
    assert.equal(h.days[0]!.clicks, 4, "Monday");
    assert.equal(h.days[6]!.clicks, 3, "Sunday");
  });

  it("overview: all conversions, top rates and the impression share over days", async () => {
    const range = { start: "2026-12-01", end: "2026-12-31", campaignId: null };
    await repo.replace("spa", ACCOUNT, "extras", range, [
      row({ report: "extras", date: "2026-12-01", key: "11", impressions: 100, allConversions: 3, topImpressions: 60, interactions: 9 }),
      row({ report: "extras", date: "2026-12-02", key: "11", impressions: 100, allConversions: 1, topImpressions: 20 }),
    ]);
    await repo.replace("spa", ACCOUNT, "share", range, [
      row({ report: "share", date: "2026-12-01", key: "11", impressions: 40, shareImpressions: 40, eligibleImpressions: 100, lostToBudget: 10, lostToRank: 50 }),
      row({ report: "share", date: "2026-12-02", key: "11", impressions: 60, shareImpressions: 60, eligibleImpressions: 100, lostToBudget: 0, lostToRank: 40 }),
    ]);
    const o = await repo.overview(scope, { level: "account", entityId: ACCOUNT, start: "2026-12-01", end: "2026-12-31" });
    assert.equal(o.allConversions, 4);
    assert.equal(o.interactions, 9);
    assert.equal(o.topImpressionRate, 0.4);
    assert.equal(o.absoluteTopImpressionRate, null);
    assert.deepEqual(o.impressionShare, { search: 0.5, lostToBudget: 0.05, lostToRank: 0.45, top: null, absoluteTop: null });
  });

  it("campaign details land on gian's campaign rows", async () => {
    const campaigns = mongoose.connection.collection("googleadscampaigns");
    await campaigns.insertOne({ ndid: "spa", accountId: ACCOUNT, campaignId: "11", name: "Brand" });
    await repo.writeCampaignDetails("spa", ACCOUNT, [
      {
        campaignId: "11",
        servingStatus: "SERVING",
        primaryStatus: "ELIGIBLE",
        primaryStatusReasons: [],
        optimizationScore: 0.8,
        startDate: "2026-01-05",
        endDate: null,
      },
    ]);
    const doc = await campaigns.findOne({ campaignId: "11" });
    assert.equal(doc?.optimizationScore, 0.8);
    assert.equal(doc?.name, "Brand");
  });
});
