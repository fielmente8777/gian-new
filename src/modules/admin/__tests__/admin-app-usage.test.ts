import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { describe, it } from "node:test";

import type { AppUsageReports, UsageRow, UsageSpec } from "../../../integrations/google-analytics/app-usage.client.js";
import { appUsageConfig } from "../../../integrations/google-analytics/app-usage.config.js";
import { GoogleApiError } from "../../../integrations/google-analytics/google-api.error.js";
import { ReportCache } from "../../google-analytics/index.js";
import { APP_FEATURES } from "../constants/app-features.js";
import { AdminAppUsageService, type AppUsage } from "../services/admin-app-usage.service.js";

const row = (dimensions: string[], ...metrics: number[]): UsageRow => ({ dimensions, metrics });

class FakeGoogle implements AppUsageReports {
  calls: UsageSpec[][] = [];
  userTypes: UsageRow[] | GoogleApiError = [row(["owner"], 8), row(["(not set)"], 3)];

  async batch(specs: UsageSpec[]) {
    this.calls.push(specs);
    if (specs[0]?.dimensions?.[0] === "customUser:user_type") {
      if (this.userTypes instanceof GoogleApiError) throw this.userTypes;
      return [this.userTypes];
    }
    return [
      [row(["20261215"], 12, 30), row(["20261213"], 7, 9)],
      [row(["current"], 40, 5, 90, 7200.4), row(["previous"], 20, 2, 50, 3000)],
      [row(["Leads"], 100, 30, 900), row(["(not set)"], 80, 20, 0), row(["MainActivity"], 5, 5, 0)],
      [row(["call_made"], 12, 4)],
      [row(["1.1.6"], 33), row(["(not set)"], 1)],
    ];
  }

  async live(spec: UsageSpec) {
    return spec.dimensions ? [row(["Home"], 2), row([""], 1)] : [row([], 3)];
  }
}

const setup = (google: AppUsageReports | null) =>
  // 01:00 on 16 Dec in India, still the 15th in UTC
  new AdminAppUsageService(google, new ReportCache(), new ReportCache(), () => new Date("2026-12-15T19:30:00Z"));

describe("admin app usage", () => {
  it("not set up: says so and asks Google nothing", async () => {
    assert.deepEqual(await setup(null).usage(7), { configured: false });
    assert.deepEqual(await setup(null).live(), { configured: false });
  });

  it("every day is there, nameless screens are left out, unused features show 0", async () => {
    const usage = (await setup(new FakeGoogle()).usage(7)) as AppUsage;
    assert.deepEqual(
      usage.daily.map((d) => [d.date, d.users]),
      [
        ["2026-12-09", 0],
        ["2026-12-10", 0],
        ["2026-12-11", 0],
        ["2026-12-12", 0],
        ["2026-12-13", 7],
        ["2026-12-14", 0],
        ["2026-12-15", 12],
      ],
    );
    assert.deepEqual(usage.totals, { users: 40, newUsers: 5, sessions: 90, seconds: 7200 });
    assert.equal(usage.previous.users, 20);
    assert.deepEqual(
      usage.pages.map((p) => p.name),
      ["Leads"],
    );
    assert.equal(usage.features.length, Object.keys(APP_FEATURES).length);
    assert.deepEqual(usage.features[0], { event: "call_made", label: "Call made", count: 12, users: 4 });
    assert.equal(usage.features[1]?.count, 0);
    assert.deepEqual(usage.versions, [{ version: "1.1.6", users: 33 }]);
    assert.deepEqual(usage.userTypes, [{ type: "owner", users: 8 }]);
  });

  it("many consoles at once: one load from Google", async () => {
    const google = new FakeGoogle();
    const service = setup(google);
    await Promise.all(Array.from({ length: 20 }, () => service.usage(28)));
    assert.equal(google.calls.length, 2); // the page's reports, and user types
    assert.ok(google.calls.every((specs) => specs.length <= 5));
  });

  it("user_type not registered: the rest still shows; a real failure is passed on", async () => {
    const google = new FakeGoogle();
    google.userTypes = new GoogleApiError("INVALID_REQUEST", "Field customUser:user_type is not a valid dimension");
    assert.equal(((await setup(google).usage(7)) as AppUsage).userTypes, null);
    google.userTypes = new GoogleApiError("NO_ACCESS", "");
    await assert.rejects(setup(google).usage(7), GoogleApiError);
  });

  it("live: how many people, and where", async () => {
    assert.deepEqual(await setup(new FakeGoogle()).live(), {
      configured: true,
      users: 3,
      pages: [{ name: "Home", users: 2 }],
    });
  });

  it("the key is taken as JSON or base64; a wrong one is refused without printing it", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const key = JSON.stringify({
      client_email: "app@x.iam.gserviceaccount.com",
      private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
    });
    for (const value of [key, Buffer.from(key).toString("base64")]) {
      const parsed = appUsageConfig.schema.parse({ APP_USAGE_SERVICE_ACCOUNT: value });
      assert.equal(parsed.APP_USAGE_SERVICE_ACCOUNT?.client_email, "app@x.iam.gserviceaccount.com");
    }
    const bad = appUsageConfig.schema.safeParse({ APP_USAGE_SERVICE_ACCOUNT: "my-secret" });
    assert.equal(bad.success, false);
    assert.ok(!JSON.stringify(bad.error?.issues).includes("my-secret"));
  });
});
