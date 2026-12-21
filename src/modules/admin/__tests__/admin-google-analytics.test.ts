import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { StaffAnalyticsReportsService, type StaffAnalyticsConnection } from "../../google-analytics/index.js";
import { AdminClientStates } from "../services/admin-client-states.service.js";
import { AdminGoogleAdsService } from "../services/admin-google-ads.service.js";
import type { AdminRecord } from "../types/admin.types.js";

// The Google Analytics tab of the console's Google Ads screen: read-only rows with state boxes.

const rows: StaffAnalyticsConnection[] = [
  { ndid: "aaa", hid: "1", hotelName: "Amaltas", propertyName: "Amaltas Lake", googleEmail: "g@x.com", propertyId: "111" },
  { ndid: "bbb", hid: "2", hotelName: "Midori", propertyName: null, googleEmail: "g@x.com", propertyId: "222" },
  { ndid: "ccc", hid: "3", hotelName: "Corbett", propertyName: null, googleEmail: "h@x.com", propertyId: "333" },
];
const states = new AdminClientStates(
  {
    states: async () =>
      new Map([
        ["aaa", "active"],
        ["bbb", "ending"],
      ] as const),
  },
  { count: async () => 0 },
);
const service = new AdminGoogleAdsService({} as never, {} as never, {} as never, states, { listAll: async () => rows });
const boss = { role: "super_admin", assignedProperties: [] } as unknown as AdminRecord;
const staff = { role: "admin", assignedProperties: [{ ndid: "aaa", hid: "1" }, { ndid: "bbb", hid: "9" }] } as unknown as AdminRecord;

describe("admin: Google Analytics connections", () => {
  it("every connection with its client's state, the boxes counting the search", async () => {
    const all = await service.analytics(boss, {});
    assert.deepEqual(
      all.items.map((r) => [r.ndid, r.clientState]),
      [
        ["aaa", "active"],
        ["bbb", "ending"],
        ["ccc", "none"],
      ],
    );
    assert.deepEqual(all.stateCounts, { all: 3, active: 1, ending: 1, ended: 0, stopped: 0, none: 1 });

    const ending = await service.analytics(boss, { state: "ending" });
    assert.deepEqual(ending.items.map((r) => r.ndid), ["bbb"]);
    assert.equal(ending.stateCounts.all, 3, "the boxes don't change with the picked state");

    const searched = await service.analytics(boss, { search: "lake 111" });
    assert.deepEqual(searched.items.map((r) => r.ndid), ["aaa"]);
  });

  it("one property's reports: read with its own Google login, never outside the admin's properties", async () => {
    const asked: unknown[] = [];
    const reader = { all: async (...args: unknown[]) => (asked.push(args), { overview: [] }) };
    const withReader = new AdminGoogleAdsService({} as never, {} as never, {} as never, states, { listAll: async () => rows }, reader as never);
    const range = { startDate: "2026-12-01", endDate: "2026-12-10" };

    const mine = await withReader.analyticsReports(staff, "aaa", "1", range);
    assert.equal(mine.connection.hotelName, "Amaltas");
    assert.deepEqual(asked, [[{ ndid: "aaa", hid: "1" }, { email: "g@x.com", propertyId: "111" }, range]]);

    // midori is not theirs; and a hid of one client under another's ndid is nobody's
    await assert.rejects(withReader.analyticsReports(staff, "bbb", "2", range), { code: "GOOGLE_NOT_CONNECTED" });
    await assert.rejects(withReader.analyticsReports(boss, "aaa", "2", range), { code: "GOOGLE_NOT_CONNECTED" });
    await assert.rejects(service.analyticsReports(boss, "aaa", "1", range), { code: "GOOGLE_NOT_CONFIGURED" });
    assert.equal(asked.length, 1);
  });

  it("the period before has the same number of days; a part Google refuses doesn't hide the rest", async () => {
    assert.deepEqual(StaffAnalyticsReportsService.before({ startDate: "2026-12-01", endDate: "2026-12-10" }), {
      startDate: "2026-11-21",
      endDate: "2026-11-30",
    });
    const read = async (_c: unknown, name: string) => {
      if (name === "geo") throw new Error("quota");
      return { chartData: [], topPages: [] };
    };
    const reports = await new StaffAnalyticsReportsService(
      { read: read as never },
      { top: async () => ({ siteUrl: "sc-domain:lake.test", queries: [] }) },
    ).all({ ndid: "aaa", hid: "1" }, { email: "g@x.com", propertyId: "111" }, { startDate: "2026-12-01", endDate: "2026-12-10" });
    assert.equal(reports.geo, null);
    assert.deepEqual(reports.failed, ["geo"]);
    assert.equal(reports.search?.siteUrl, "sc-domain:lake.test");
  });

  it("an admin sees only the properties they hold", async () => {
    const mine = await service.analytics(staff, {});
    assert.deepEqual(mine.items.map((r) => `${r.ndid}/${r.hid}`), ["aaa/1"]);
  });
});
