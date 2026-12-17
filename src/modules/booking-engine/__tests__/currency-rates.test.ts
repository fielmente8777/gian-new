import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { CurrencyRatesService } from "../services/currency-rates.service.js";

describe("CurrencyRatesService", () => {
  it("serves the engine's currencies from the feed and keeps them 12 hours", async () => {
    let calls = 0;
    let t = Date.parse("2026-12-17T00:00:00Z");
    const svc = new CurrencyRatesService(async () => (calls++, { INR: 1, USD: 0.012, EUR: 0.011, XYZ: 5 }), () => new Date(t));
    const first = await svc.rates();
    assert.equal(first.live, true);
    assert.equal(first.rates.USD, 0.012);
    assert.equal(first.rates.INR, 1);
    assert.equal("XYZ" in first.rates, false);
    assert.ok(first.rates.GBP! > 0, "a currency missing from the feed falls back");
    t += 11 * 3600_000;
    await svc.rates();
    assert.equal(calls, 1);
    t += 2 * 3600_000;
    await svc.rates();
    assert.equal(calls, 2);
  });

  it("never fails: a broken feed gives fallback rates, then the last good table", async () => {
    let fail = true;
    let t = 0;
    const svc = new CurrencyRatesService(async () => {
      if (fail) throw new Error("down");
      return { USD: 0.02 };
    }, () => new Date(t));
    const down = await svc.rates();
    assert.equal(down.live, false);
    assert.equal(down.updatedAt, null);
    assert.ok(down.rates.USD! > 0);
    fail = false;
    t += 31 * 60_000;
    assert.equal((await svc.rates()).rates.USD, 0.02);
    fail = true;
    t += 13 * 3600_000;
    const stale = await svc.rates();
    assert.equal(stale.rates.USD, 0.02);
    assert.equal(stale.live, true);
  });
});
