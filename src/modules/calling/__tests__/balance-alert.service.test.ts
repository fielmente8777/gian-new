import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BalanceAlertService } from "../services/balance-alert.service.js";
import type { BalanceReading, CallingStore, CallingUser } from "../types/calling.types.js";

const NOW = new Date("2026-12-17T10:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000);

class FakeCalling implements CallingStore {
  constructor(
    private readonly who: CallingUser | null,
    private readonly list: BalanceReading[],
    private readonly isConnected = true,
  ) {}
  async user() {
    return this.who;
  }
  async connected() {
    return this.isConnected;
  }
  async readings() {
    return this.list;
  }
}

const alert = (user: CallingUser | null, readings: BalanceReading[], connected = true) =>
  new BalanceAlertService(new FakeCalling(user, readings, connected), () => NOW).alertFor("lake", "a@lake.in");

// spends ₹100 a day, ₹150 left: runs out in 1.5 days
const falling = [
  { amount: 350, at: hoursAgo(48) },
  { amount: 250, at: hoursAgo(24) },
  { amount: 150, at: hoursAgo(0.5) },
];

describe("BalanceAlertService", () => {
  it("tells an admin the amount and days left", async () => {
    const a = await alert({ isAdmin: "true" }, falling);
    assert.equal(a.level, "low");
    assert.equal(a.audience, "admin");
    assert.equal(a.amount, 150);
    assert.equal(a.daysLeft, 1.5);
    assert.equal(a.title, "Calling balance is running low");
    assert.equal(a.alertKey, "low:2026-12-17");
  });

  it("tells a caller only that calls will stop", async () => {
    const a = await alert({ accessScope: { humanResourceManagement: true } }, falling);
    assert.equal(a.audience, "caller");
    assert.equal(a.amount, undefined);
    assert.equal(a.title, "Calling may stop soon");
  });

  it("says nothing to others, without Exotel, or with old readings", async () => {
    assert.deepEqual(await alert({ isAdmin: false }, falling), { level: "none", audience: null });
    assert.equal((await alert({ isAdmin: true }, falling, false)).level, "none");
    assert.equal((await alert({ isAdmin: true }, [{ amount: 0, at: hoursAgo(5) }])).level, "none");
  });

  it("reports an empty balance and a healthy one", async () => {
    assert.equal((await alert({ isAdmin: true }, [{ amount: 0, at: hoursAgo(1) }])).title, "Calling balance used up");
    assert.equal((await alert({ isAdmin: true }, [{ amount: 9000, at: hoursAgo(1) }])).level, "ok");
  });
});
