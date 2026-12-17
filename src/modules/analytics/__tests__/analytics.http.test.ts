import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import {
  FakeGoogle,
  FakeMailbox,
  InMemoryCredentials,
  InMemoryLoginChallenges,
  InMemoryRefreshTokens,
  InMemoryUsers,
  testConfig,
} from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import { LeadListModule } from "../../leads/index.js";
import type { LeadFilters, LeadStore } from "../../leads/types/lead-list.types.js";
import { AnalyticsModule } from "../analytics.module.js";
import type { CallStatsStore, LeadStatsStore, PropertyScope, Window } from "../types/analytics.types.js";

const NDID = "lake";
const LAKE = "11111111";
const HILL = "22222222";
const NOW = new Date("2026-12-07T10:00:00.000Z");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

class FakeLeadStats implements LeadStatsStore {
  readonly calls: { scope: PropertyScope; window: Window | null }[] = [];
  async counts(scope: PropertyScope, window: Window | null) {
    this.calls.push({ scope, window });
    return { total: 12, converted: 3, bySource: [{ key: "website", count: 12 }], byStage: [{ key: "open", count: 9 }] };
  }
  async countCreatedIn() {
    return 2;
  }
  async whatsappConversations() {
    return 5;
  }
}

class FakeCallStats implements CallStatsStore {
  readonly windows: Window[] = [];
  async totals(_scope: PropertyScope, window: Window) {
    this.windows.push(window);
    // the current window first (10 calls), then the one before (5)
    const current = this.windows.length === 1;
    return {
      totalCalls: current ? 10 : 5,
      successfulCalls: current ? 8 : 5,
      missedCalls: current ? 2 : 0,
      followUps: 1,
      totalTalkTime: 600,
      averageDuration: 60,
    };
  }
  async byDay() {
    return [{ date: "2026-12-07", totalCalls: 10, successfulCalls: 8, missedCalls: 2 }];
  }
  async countBy() {
    return [{ key: "completed", count: 8 }];
  }
  async topCallers() {
    return [];
  }
}

class FakeLeads implements LeadStore {
  last: LeadFilters | null = null;
  async list(filters: LeadFilters, page: number, limit: number) {
    this.last = filters;
    return { items: [], total: page * limit };
  }
  async campaignNames() {
    return ["Winter offer"];
  }
}

describe("/api/v1/analytics and /api/v1/leads", () => {
  const config = testConfig();
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const leadStats = new FakeLeadStats();
  const callStats = new FakeCallStats();
  const leadStore = new FakeLeads();
  const legacy = new LegacyTokenService(config.auth);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events: new EventBus(logger),
    users,
    mailer: new FakeMailbox(),
    overrides: {
      credentials: new InMemoryCredentials(),
      refreshTokens: new InMemoryRefreshTokens(),
      challenges: new InMemoryLoginChallenges(),
      google: new FakeGoogle(),
    },
  });
  const modules = [
    auth,
    new AnalyticsModule({ auth: auth.authenticate, overrides: { leads: leadStats, calls: callStats, now: () => NOW } }),
    new LeadListModule({ auth: auth.authenticate, overrides: { store: leadStore } }),
  ];
  const server = new App({ config: config.app, logger, modules }).express.listen(0);
  let base = "";
  const get = async (path: string, email: string) =>
    fetch(`${base}/api/v1${path}`, { headers: { authorization: `Bearer ${await legacy.sign(email)}` } });

  users.add({ email: "owner@lake.test", ndid: NDID, isAdmin: true });
  users.add({ email: "desk@lake.test", ndid: NDID, isAdmin: false, role: "admin", scopes: [], locations: [{ hid: LAKE, scopes: ["enquiriesManagement"] }] });

  before(async () => {
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  describe("GET /analytics/leads", () => {
    it("counts for the owner, scoped to the token's account, all time by default", async () => {
      const res = await get(`/analytics/leads?hid=${LAKE}`, "owner@lake.test");
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.equal(data.total, 12);
      assert.equal(data.today, 2);
      assert.equal(data.whatsappConversations, 5);
      assert.equal(data.window, null);
      assert.deepEqual(leadStats.calls.at(-1)?.scope, { ndid: NDID, hid: LAKE });
    });

    it("a preset is the last N India days", async () => {
      const { data } = await json(await get(`/analytics/leads?hid=${LAKE}&range=7days`, "owner@lake.test"));
      assert.equal(data.window.from, "2026-11-30T18:30:00.000Z");
    });

    it("a team member only sees their own properties", async () => {
      assert.equal((await get(`/analytics/leads?hid=${LAKE}`, "desk@lake.test")).status, 200);
      const res = await get(`/analytics/leads?hid=${HILL}`, "desk@lake.test");
      assert.equal(res.status, 403);
      assert.equal((await json(res)).error.code, "PROPERTY_ACCESS_DENIED");
    });

    it("needs both from and to", async () => {
      assert.equal((await get(`/analytics/leads?hid=${LAKE}&from=2026-12-01`, "owner@lake.test")).status, 400);
    });
  });

  describe("GET /analytics/calls", () => {
    it("compares with the same-length window before", async () => {
      callStats.windows.length = 0;
      const res = await get(`/analytics/calls?hid=${LAKE}&from=2026-12-01&to=2026-12-07`, "owner@lake.test");
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.deepEqual(data.summary.totalCalls, { value: 10, previous: 5, change: 100, trend: "up" });
      assert.equal(data.summary.successRate, 80);
      // the window before ends 1 ms before this one starts and is as long
      const [current, previous] = callStats.windows;
      assert.equal(previous!.end.getTime(), current!.start.getTime() - 1);
      assert.equal(current!.end.getTime() - current!.start.getTime(), previous!.end.getTime() - previous!.start.getTime());
    });

    it("defaults to the last 30 days", async () => {
      const { data } = await json(await get(`/analytics/calls?hid=${LAKE}`, "owner@lake.test"));
      assert.equal(data.window.from, "2026-11-07T18:30:00.000Z");
    });
  });

  describe("GET /leads", () => {
    it("pages and passes the filters, with the account from the token", async () => {
      const res = await get(`/leads?hid=${LAKE}&page=2&limit=10&stages=Open,Converted&notes=true&source=facebook`, "owner@lake.test");
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.equal(data.page, 2);
      assert.equal(data.total, 20);
      assert.deepEqual(data.campaigns, ["Winter offer"]);
      assert.equal(leadStore.last?.ndid, NDID);
      assert.deepEqual(leadStore.last?.stages, ["Open", "Converted"]);
      assert.equal(leadStore.last?.hasNotes, true);
      assert.equal(leadStore.last?.page, "facebook");
    });

    it("refuses a property the member is not on, and a limit over 100", async () => {
      assert.equal((await get(`/leads?hid=${HILL}`, "desk@lake.test")).status, 403);
      assert.equal((await get(`/leads?hid=${LAKE}&limit=500`, "owner@lake.test")).status, 400);
    });
  });
});
