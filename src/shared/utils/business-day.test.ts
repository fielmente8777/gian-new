import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BusinessDay } from "./business-day.js";

describe("BusinessDay (India time)", () => {
  it("a day runs from 18:30 UTC the day before to 18:29:59.999 UTC", () => {
    const { start, end } = BusinessDay.range("2026-12-07");
    assert.equal(start.toISOString(), "2026-12-06T18:30:00.000Z");
    assert.equal(end.toISOString(), "2026-12-07T18:29:59.999Z");
  });

  it("1 am in India is still that day, although UTC says the day before", () => {
    assert.equal(BusinessDay.of(new Date("2026-12-06T19:30:00.000Z")), "2026-12-07");
  });

  it("the last 7 days are today and the 6 before", () => {
    const { start, end } = BusinessDay.lastDays(7, new Date("2026-12-07T10:00:00.000Z"));
    assert.equal(start.toISOString(), "2026-11-30T18:30:00.000Z");
    assert.equal(end.toISOString(), "2026-12-07T18:29:59.999Z");
  });
});
