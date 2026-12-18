import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { StaffAnalyticsConnection } from "../../google-analytics/index.js";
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

  it("an admin sees only the properties they hold", async () => {
    const mine = await service.analytics(staff, {});
    assert.deepEqual(mine.items.map((r) => `${r.ndid}/${r.hid}`), ["aaa/1"]);
  });
});
