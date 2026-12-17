import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { DirectoryEntry } from "../repositories/hotel.repository.js";
import { EngineListingService, MemoryListingStore } from "../services/engine-listing.service.js";

// The Eazotel-wide hotel search leaves out Eazotel's own test accounts unless staff show them,
// and staff can hide any real hotel too.

const directory: DirectoryEntry[] = [
  { ndid: "real", hid: "1", name: "Sea View", city: "Goa", bookable: true },
  { ndid: "test", hid: "2", name: "Test Multi", city: "Delhi", bookable: true },
  { ndid: "test", hid: "3", name: "Demo Hotel", city: "Delhi", bookable: true },
  { ndid: "new", hid: "4", name: "No Rooms Yet", city: "Pune", bookable: false },
];

const setup = () => {
  const store = new MemoryListingStore();
  const service = new EngineListingService({
    store,
    hotels: { directory: async () => directory },
    testAccounts: async () => ["test"],
    now: () => new Date("2026-12-08T10:00:00Z"),
    cacheMs: 0,
  });
  return { store, service };
};

describe("booking engine: hotel search listing", () => {
  it("hides test accounts by default and shows everyone else", async () => {
    const { service } = setup();
    const listed = await service.rule();
    assert.equal(listed("real", "1"), true);
    assert.equal(listed("test", "2"), false);
    const rows = await service.overview();
    assert.deepEqual(
      rows.map((r) => [r.hid, r.mode, r.testAccount, r.listed]),
      [
        ["1", "auto", false, true],
        ["2", "auto", true, false],
        ["3", "auto", true, false],
        // no rooms: never in the search, whatever the rule says
        ["4", "auto", false, false],
      ],
    );
  });

  it("staff can show a test property, hide a real one, and go back to the default", async () => {
    const { service, store } = setup();
    assert.deepEqual(await service.setMode("test", "3", "show", "ops@eazotel.com"), { before: "auto" });
    await service.setMode("real", "1", "hide", "ops@eazotel.com");
    let listed = await service.rule();
    assert.equal(listed("test", "3"), true);
    assert.equal(listed("test", "2"), false);
    assert.equal(listed("real", "1"), false);
    assert.equal(store.rows.length, 2);

    assert.deepEqual(await service.setMode("real", "1", "auto", "ops@eazotel.com"), { before: "hide" });
    listed = await service.rule();
    assert.equal(listed("real", "1"), true);
    assert.equal(store.rows.length, 1);
    assert.equal((await service.overview()).find((r) => r.hid === "3")?.updatedBy, "ops@eazotel.com");
  });

  it("a failed test-account lookup never breaks the search", async () => {
    const service = new EngineListingService({
      store: new MemoryListingStore(),
      hotels: { directory: async () => directory },
      testAccounts: async () => {
        throw new Error("users down");
      },
      now: () => new Date(),
      cacheMs: 0,
    });
    assert.equal((await service.rule())("real", "1"), true);
  });
});
