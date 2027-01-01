import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { LeadQueryBuilder, NO_ASSIGNEE } from "../repositories/lead-query.builder.js";

const base = { ndid: "lake", hid: "11111111" };

describe("LeadQueryBuilder (same rules as gian's leads list)", () => {
  it("never shows held leads, and sorts newest first", () => {
    const stages = LeadQueryBuilder.pipeline(base);
    assert.deepEqual(stages[0], { $match: { heldAt: { $exists: false } } });
    assert.deepEqual(stages.at(-1), { $sort: { sortDate: -1, _id: -1 } });
  });

  it("every lead = a phone or an email, or an Instagram DM or Messenger chat", () => {
    const match = LeadQueryBuilder.match(base);
    assert.equal(match.ndid, "lake");
    assert.equal(match.hId, "11111111");
    assert.equal((match.$or as unknown[]).length, 3);
    assert.deepEqual((match.$or as unknown[])[2], { created_from: { $in: ["instagram", "messenger"] } });
  });

  it("visitors = no phone and no email, never Instagram or Messenger", () => {
    const match = LeadQueryBuilder.match({ ...base, page: "visitors" });
    assert.deepEqual(match.created_from, { $nin: ["instagram", "messenger"] });
    assert.equal((match.$and as unknown[]).length, 2);
  });

  it("email = added as Email, or a page address with utm_medium=email; with a phone or an email", () => {
    const match = LeadQueryBuilder.match({ ...base, page: "email" });
    assert.equal(match.created_from, undefined);
    const [from, contact] = match.$and as { $or: { created_from?: string; source_url?: { $regex: string } }[] }[];
    assert.equal(from!.$or[0]!.created_from, "email");
    const pattern = new RegExp(from!.$or[1]!.source_url!.$regex, "i");
    assert.ok(pattern.test("https://h.test/?utm_source=eazotel&utm_medium=email&utm_campaign=1"));
    assert.ok(!pattern.test("https://h.test/?utm_medium=emailer"));
    assert.equal(contact!.$or.length, 2);
  });

  it("stages and sources: one is equality, several is $in", () => {
    assert.equal(LeadQueryBuilder.match({ ...base, stages: ["Open"] }).status, "Open");
    assert.deepEqual(LeadQueryBuilder.match({ ...base, sources: ["website", "facebook"] }).created_from, {
      $in: ["website", "facebook"],
    });
  });

  it("dates are whole India days", () => {
    const stages = LeadQueryBuilder.pipeline({ ...base, from: "2026-12-01", to: "2026-12-07" });
    const range = stages.find((s) => JSON.stringify(s).includes('"sortDate":{"$gte"')) as { $match: { sortDate: { $gte: Date; $lte: Date } } };
    assert.equal(range.$match.sortDate.$gte.toISOString(), "2026-11-30T18:30:00.000Z");
    assert.equal(range.$match.sortDate.$lte.toISOString(), "2026-12-07T18:29:59.999Z");
  });

  it("'nobody yet' matches empty, Select and missing assignees", () => {
    const stage = LeadQueryBuilder.pipeline({ ...base, assignees: [NO_ASSIGNEE, "Riya"] })[1] as { $match: { $or: unknown[] } };
    assert.equal(stage.$match.$or.length, 3);
  });

  it("search is typed text, not a pattern", () => {
    const stages = LeadQueryBuilder.pipeline({ ...base, search: "+91 98(76)" });
    const search = stages.find((s) => JSON.stringify(s).includes("$regex")) as { $match: { $or: { Name?: { $regex: string } }[] } };
    const byName = search.$match.$or.find((c) => c.Name);
    assert.equal(byName?.Name?.$regex, "\\+91 98\\(76\\)");
    assert.ok(new RegExp(byName!.Name!.$regex).test("+91 98(76)"));
  });
});
