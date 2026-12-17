import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import mongoose from "mongoose";

import { BusinessDay } from "../../../shared/utils/business-day.js";
import { LeadListRepository } from "../../leads/repositories/lead-list.repository.js";
import { CallStatsRepository } from "../repositories/call-stats.repository.js";
import { LeadStatsRepository } from "../repositories/lead-stats.repository.js";
import { CONVERTED_STAGES } from "../services/analytics.service.js";

// The real aggregations against a real MongoDB, on data shaped like gian's:
//   TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test
// Skipped when the variable is not set. Refuses anything that isn't localhost, and works in a
// new database named analytics_test_<random> that it drops afterwards.

const URI = process.env.TEST_MONGO_URI;
const isLocal = (uri: string) => {
  try {
    return new URL(uri.replace(/^mongodb(\+srv)?:/, "http:")).host
      .split(",")
      .every((h) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h));
  } catch {
    return false;
  }
};
const skip = !URI ? "TEST_MONGO_URI not set" : !isLocal(URI) ? "TEST_MONGO_URI is not localhost" : false;

const NDID = "lake";
const HID = "11111111";
const scope = { ndid: NDID, hid: HID };
const DAY1 = BusinessDay.range("2026-12-06");
const DAY2 = BusinessDay.range("2026-12-07");

describe("analytics and leads against MongoDB", { skip }, () => {
  before(async () => {
    await mongoose.connect(URI!, { dbName: `analytics_test_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection;
    await db.collection("ContactUs").insertMany([
      // text dates, the way older code wrote them
      { ndid: NDID, hId: HID, Name: "Asha", Email: "a@x.test", created_from: "website", status: "Open", Created_at: "2026-12-06T10:00:00.000Z" },
      // 1 am India time on the 7th = 19:30 UTC on the 6th
      { ndid: NDID, hId: HID, Name: "Ravi", Contact: "98765", created_from: "facebook", status: "Converted", Created_at: new Date("2026-12-06T19:30:00.000Z"), meta: { campaign_name: "Winter offer", created_time: "2026-12-06T19:30:00+0000" } },
      { ndid: NDID, hId: HID, Name: "Insta", created_from: "instagram", status: "Reserved", instagram: { username: "@guest" }, Created_at: new Date("2026-12-07T05:00:00.000Z") },
      // a visitor (no phone, no email)
      { ndid: NDID, hId: HID, Name: "Visitor", created_from: "website", status: "Open", Created_at: new Date("2026-12-07T06:00:00.000Z") },
      // held while services were off: never counted or listed
      { ndid: NDID, hId: HID, Name: "Held", Email: "h@x.test", created_from: "website", status: "Open", heldAt: new Date(), Created_at: new Date("2026-12-07T06:00:00.000Z") },
      // a bad date never breaks the query
      { ndid: NDID, hId: HID, Name: "Bad date", Email: "b@x.test", created_from: "website", status: "open", Created_at: "not a date" },
      // another property and another account
      { ndid: NDID, hId: "22222222", Name: "Other", Email: "o@x.test", created_from: "website", status: "Open", Created_at: new Date("2026-12-07T06:00:00.000Z") },
      { ndid: "other", hId: HID, Name: "Else", Email: "e@x.test", created_from: "website", status: "Open", Created_at: new Date("2026-12-07T06:00:00.000Z") },
    ]);
    await db.collection("whatsapp-conversations").insertMany([{ ndid: NDID, hid: HID }, { ndid: NDID, hid: HID }]);
    await db.collection("calls").insertMany([
      { ndid: NDID, hid: HID, from: "+911", status: "completed", direction: "incoming", stage: "Open", duration: 60, followUpDate: null, createdAt: new Date("2026-12-06T19:30:00.000Z") },
      { ndid: NDID, hid: HID, from: "+911", status: "no-answer", direction: "incoming", stage: "Open", duration: 0, followUpDate: new Date(), createdAt: new Date("2026-12-07T05:00:00.000Z") },
      { ndid: NDID, hid: HID, from: "+912", status: "completed", direction: "outbound", stage: "Converted", duration: 120, createdAt: new Date("2026-12-06T05:00:00.000Z") },
    ]);
  });

  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("lead counts: all time, held leads left out, converted and stages lower-cased", async () => {
    const counts = await new LeadStatsRepository().counts(scope, null, CONVERTED_STAGES);
    assert.equal(counts.total, 5);
    assert.equal(counts.converted, 2);
    const stage = Object.fromEntries(counts.byStage.map((s) => [s.key, s.count]));
    assert.deepEqual(stage, { open: 3, converted: 1, reserved: 1 });
  });

  it("lead counts in a window use India days (1 am IST belongs to the 7th)", async () => {
    const repo = new LeadStatsRepository();
    assert.equal(await repo.countCreatedIn(scope, DAY2), 3);
    assert.equal((await repo.counts(scope, DAY1, CONVERTED_STAGES)).total, 1);
    assert.equal(await repo.whatsappConversations(scope), 2);
  });

  it("calls: totals, India-day chart, groups and top callers", async () => {
    const repo = new CallStatsRepository();
    const both = { start: DAY1.start, end: DAY2.end };
    const totals = await repo.totals(scope, both);
    assert.deepEqual(
      { total: totals.totalCalls, ok: totals.successfulCalls, missed: totals.missedCalls, follow: totals.followUps, talk: totals.totalTalkTime },
      { total: 3, ok: 2, missed: 1, follow: 1, talk: 180 },
    );
    const days = await repo.byDay(scope, both);
    assert.deepEqual(days.map((d) => [d.date, d.totalCalls]), [["2026-12-06", 1], ["2026-12-07", 2]]);
    const callers = await repo.topCallers(scope, both, 10);
    assert.equal(callers[0]?.phoneNumber, "+911");
    assert.equal(callers[0]?.totalCalls, 2);
    const directions = await repo.countBy(scope, both, "direction");
    assert.equal(directions.find((d) => d.key === "incoming")?.count, 2);
  });

  it("leads list: every-lead page, newest first, held and visitors left out, Meta time wins", async () => {
    const repo = new LeadListRepository();
    const { items, total } = await repo.list(scope, 1, 20);
    assert.equal(total, 4);
    assert.deepEqual(items.map((l) => l.name), ["Insta", "Ravi", "Asha", "Bad date"]);
    const ravi = items.find((l) => l.name === "Ravi")!;
    assert.equal(ravi.campaign?.name, "Winter offer");
    assert.equal(ravi.createdAt, "2026-12-06T19:30:00.000Z");
    assert.equal(items.find((l) => l.name === "Insta")?.instagramUsername, "@guest");
  });

  it("leads list: visitors page, dates, stages and campaign names", async () => {
    const repo = new LeadListRepository();
    assert.deepEqual((await repo.list({ ...scope, page: "visitors" }, 1, 20)).items.map((l) => l.name), ["Visitor"]);
    assert.equal((await repo.list({ ...scope, from: "2026-12-07", to: "2026-12-07" }, 1, 20)).total, 2);
    assert.equal((await repo.list({ ...scope, stages: ["Converted", "Reserved"] }, 1, 20)).total, 2);
    assert.deepEqual(await repo.campaignNames(NDID, HID), ["Winter offer"]);
  });
});
