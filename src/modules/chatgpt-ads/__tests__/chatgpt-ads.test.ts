import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { OpenAiAdsApiClient } from "../../../integrations/openai-ads/openai-ads-api.client.js";
import { OpenAiAdsApiError } from "../../../integrations/openai-ads/openai-ads-api.error.js";
import { AppError } from "../../../shared/errors/app-error.js";
import { SecretBox } from "../../../shared/utils/secret-box.js";
import type { AuthContext } from "../../auth/index.js";
import { ConnectDto, ReportQueryDto } from "../dtos/chatgpt-ads.dto.js";
import { Days } from "../services/days.js";
import { HotelChatGptAdsService } from "../services/hotel-chatgpt-ads.service.js";
import { ReportsService } from "../services/reports.service.js";
import { SyncQueueService } from "../services/sync-queue.service.js";
import { SyncService } from "../services/sync.service.js";
import { SyncWorker } from "../services/sync-worker.js";
import { FakeOpenAi, InMemoryData, InMemoryLinks, InMemoryRuns, type FakeAccount } from "./fakes.js";

const NOW = new Date("2026-12-30T06:00:00Z"); // 11:30 in India
const KEY = "sk-svcacct-hotel-one-AAAAAAAAAAAA1234";
const KEY2 = "sk-svcacct-hotel-one-BBBBBBBBBBBB5678";
const OTHER = "sk-svcacct-hotel-two-CCCCCCCCCCCC9999";
const DEC = { start: "2026-12-24", end: "2026-12-30" };

const person = (
  ndid: string,
  options: { admin?: boolean; hids?: string[]; actor?: { sub: string; email: string } } = {},
) => {
  const { admin = true, hids = [], actor = null } = options;
  return {
    ndid,
    userId: "u1",
    email: "owner@hotel.com",
    isAdmin: admin,
    actor,
    canOpenProperty: (hid: string) => admin || hids.includes(hid),
  } as unknown as AuthContext;
};
const owner = person("lake");
const rival = person("rival");

const lake = (): FakeAccount => ({
  id: "adacct_lake",
  ads: [
    {
      campaign: "cmpn_1",
      adGroup: "adgrp_1",
      ad: "ad_1",
      date: "2026-12-29",
      impressions: 1000,
      clicks: 40,
      spend: 400.1,
      conversions: 2,
      value: 9000,
    },
    {
      campaign: "cmpn_1",
      adGroup: "adgrp_1",
      ad: "ad_2",
      date: "2026-12-29",
      impressions: 500,
      clicks: 10,
      spend: 100.2,
    },
    { campaign: "cmpn_1", adGroup: "adgrp_2", ad: "ad_3", date: "2026-12-28", impressions: 200, clicks: 5, spend: 50 },
    { campaign: "cmpn_2", adGroup: "adgrp_3", ad: "ad_4", date: "2026-12-30", impressions: 300, clicks: 6, spend: 60 },
    // the week before
    {
      campaign: "cmpn_1",
      adGroup: "adgrp_1",
      ad: "ad_1",
      date: "2026-12-20",
      impressions: 800,
      clicks: 20,
      spend: 200,
    },
  ],
});

function build() {
  const openAi = new FakeOpenAi();
  openAi.accounts.set(KEY, lake());
  openAi.accounts.set(OTHER, { id: "adacct_rival", ads: [] });
  const slept: number[] = [];
  const sleep = async (ms: number) => void slept.push(ms);
  const client = new OpenAiAdsApiClient({ timeoutMs: 1000, retryWaitsMs: [2_000, 6_000] }, openAi.fetch, sleep);
  const checker = new OpenAiAdsApiClient({ timeoutMs: 1000, retryWaitsMs: [] }, openAi.fetch, sleep);
  const box = new SecretBox("0123456789abcdef0123456789abcdef");
  const links = new InMemoryLinks();
  const runs = new InMemoryRuns();
  const data = new InMemoryData();
  const queue = new SyncQueueService(
    runs,
    links,
    { syncDays: 90, dailySyncDays: 7, manualPerDay: 2 },
    () => {},
    () => NOW,
  );
  const sync = new SyncService(client, box, links, data, () => NOW);
  const worker = new SyncWorker(runs, links, data, sync, queue, pino({ level: "silent" }), 1);
  const hids: Record<string, string[]> = { lake: ["h1", "h2"], rival: ["r1"] };
  const service = (sealed: SecretBox | null = box) =>
    new HotelChatGptAdsService(
      sealed,
      checker,
      links,
      runs,
      data,
      queue,
      new ReportsService(data),
      async (n) => hids[n] ?? [],
    );
  /** runs everything queued, as the worker would */
  const work = async () => {
    for (let run = await runs.claim(); run; run = await runs.claim()) await worker.process(run);
  };
  return { openAi, slept, client, box, links, runs, data, queue, worker, hotel: service(), service, work };
}

const code = (expected: string, status?: number) => (err: unknown) => {
  const app = err instanceof OpenAiAdsApiError ? err.toAppError() : err;
  assert.ok(app instanceof AppError, String(err));
  assert.equal(app.code, expected);
  if (status) assert.equal(app.status, status);
  return true;
};

describe("chatgpt ads: connecting", () => {
  let t: ReturnType<typeof build>;
  beforeEach(() => void (t = build()));

  it("asks OpenAI whose key it is, stores it encrypted and never answers it", async () => {
    const answer = await t.hotel.connect(owner, KEY);
    assert.equal(answer.account.accountId, "adacct_lake");
    assert.equal(answer.account.keyHint, "1234");
    assert.equal(answer.account.currency, "INR");
    assert.equal(answer.account.timezone, "Asia/Kolkata");
    assert.equal(answer.run.trigger, "connect");

    const stored = t.links.rows.get("adacct_lake")!;
    assert.equal(stored.hid, "h1");
    assert.equal(t.box.open(stored.keySealed), KEY);
    const seen = JSON.stringify([answer, await t.hotel.status(owner)]);
    assert.ok(!seen.includes(KEY) && !seen.includes(stored.keySealed) && !seen.includes("keySealed"));
  });

  it("refuses a wrong key with words, no 401 and no key in the message", async () => {
    const wrong = "sk-proj-wrong-DDDDDDDDDDDDDDDD";
    await assert.rejects(t.hotel.connect(owner, wrong), (err: OpenAiAdsApiError) => {
      assert.equal(err.problem, "KEY_INVALID");
      const app = err.toAppError();
      assert.equal(app.status, 422);
      assert.ok(!JSON.stringify([app.message, app.details, err.openAiMessage]).includes("DDDD"));
      return true;
    });
    assert.equal(t.links.rows.size, 0);
  });

  it("only lets the owner or an admin connect and disconnect", async () => {
    const member = person("lake", { admin: false, hids: ["h1"] });
    await assert.rejects(t.hotel.connect(member, KEY), code("CHATGPT_ADS_OWNER_ONLY", 403));
    await t.hotel.connect(owner, KEY);
    await assert.rejects(t.hotel.disconnect(member, "adacct_lake"), code("CHATGPT_ADS_OWNER_ONLY", 403));
    assert.equal((await t.hotel.status(member)).canManage, false);
  });

  it("keeps one ad account to one property", async () => {
    await t.hotel.connect(owner, KEY, "h1");
    await assert.rejects(t.hotel.connect(rival, KEY), code("CHATGPT_ADS_ACCOUNT_TAKEN", 409));
    await assert.rejects(t.hotel.connect(owner, KEY, "h2"), code("CHATGPT_ADS_ACCOUNT_TAKEN", 409));
    await assert.rejects(t.hotel.connect(owner, OTHER, "r1"), code("CHATGPT_ADS_PROPERTY_NOT_FOUND"));
    assert.equal(t.links.rows.get("adacct_lake")!.ndid, "lake");
  });

  it("says so when the server has no encryption secret", async () => {
    const off = t.service(null);
    assert.equal((await off.status(owner)).configured, false);
    await assert.rejects(off.connect(owner, KEY), code("CHATGPT_ADS_NOT_CONFIGURED", 503));
    assert.equal(t.openAi.requests.length, 0);
  });

  it("checks the pasted text before it is used as a header", () => {
    assert.equal(ConnectDto.parse({ apiKey: `  ${KEY}\n` }).success, true);
    for (const apiKey of ["", "short", `${KEY}\r\nx-evil: 1`, `${KEY} ${KEY}`, "ключ".repeat(10)])
      assert.equal(ConnectDto.parse({ apiKey }).success, false, apiKey);
  });

  it("records Eazotel staff working in the client's account", async () => {
    const staff = person("lake", { actor: { sub: "s1", email: "am@eazotel.com" } });
    assert.equal((await t.hotel.connect(staff, KEY)).account.linkedBy, "eazotel");
  });
});

describe("chatgpt ads: syncing and the report", () => {
  let t: ReturnType<typeof build>;
  beforeEach(async () => {
    t = build();
    await t.hotel.connect(owner, KEY);
  });

  it("brings campaigns, ad groups, ads and daily numbers in, over several pages", async () => {
    await t.work();
    const { accounts } = await t.hotel.status(owner);
    assert.equal(accounts[0]!.lastSync?.status, "done", String(accounts[0]!.lastSync?.error));
    assert.ok(accounts[0]!.lastSyncedAt);
    assert.deepEqual(t.runs.rows[0]!.counts, { campaigns: 2, adGroups: 3, ads: 4, metricRows: 13, warnings: [] });

    const r = await t.hotel.report(owner, "adacct_lake", "account", null, DEC);
    assert.equal(r.currency, "INR");
    assert.deepEqual(r.totals, { impressions: 2000, clicks: 61, cost: 610.3, conversions: 2, conversionsValue: 9000 });
    assert.equal(r.derived.ctr, 61 / 2000);
    assert.deepEqual(
      r.series.map((d) => d.date),
      ["2026-12-28", "2026-12-29", "2026-12-30"],
    );
    assert.equal(r.previous.totals.cost, 200);
    assert.equal(r.lastActivity, "2026-12-30");
    assert.deepEqual(
      r.children.rows.map((c) => [c.id, c.name, c.cost]),
      [
        ["cmpn_1", "name of cmpn_1", 550.3],
        ["cmpn_2", "name of cmpn_2", 60],
      ],
    );
  });

  it("drills down, and each level adds up to the one above", async () => {
    await t.work();
    const campaign = await t.hotel.report(owner, "adacct_lake", "campaign", "cmpn_1", DEC);
    assert.equal(campaign.children.level, "adgroup");
    assert.deepEqual(
      campaign.children.rows.map((r) => [r.id, r.cost]),
      [
        ["adgrp_1", 500.3],
        ["adgrp_2", 50],
      ],
    );
    assert.equal(campaign.totals.cost, 550.3);
    assert.equal(campaign.item?.name, "name of cmpn_1");

    const group = await t.hotel.report(owner, "adacct_lake", "adgroup", "adgrp_1", DEC);
    assert.equal(group.children.level, "ad");
    assert.deepEqual(
      group.children.rows.map((r) => [r.id, r.conversions, r.url]),
      [
        ["ad_1", 2, "https://hotel.example"],
        ["ad_2", 0, "https://hotel.example"],
      ],
    );
    assert.equal(group.totals.cost, 500.3);
  });

  it("syncs again without counting anything twice, and picks up corrected numbers", async () => {
    await t.work();
    t.openAi.accounts.get(KEY)!.ads[0]!.spend = 410.1;
    await t.hotel.sync(owner, "adacct_lake");
    await t.work();
    const r = await t.hotel.report(owner, "adacct_lake", "account", null, DEC);
    assert.equal(r.totals.cost, 620.3);
    assert.equal(r.totals.clicks, 61);
  });

  it("asks for conversions up to yesterday when OpenAI won't take today", async () => {
    t.openAi.override = (path, params) => {
      const conversions = params.getAll("fields[]").includes("conversions");
      const { until } = JSON.parse(params.get("time_ranges[]") ?? "{}") as { until?: string };
      return conversions && until === "2026-12-30" ? FakeOpenAi.error(400, "use full days") : undefined;
    };
    await t.work();
    assert.deepEqual(t.runs.rows[0]!.counts?.warnings, []);
    assert.equal((await t.hotel.report(owner, "adacct_lake", "account", null, DEC)).totals.conversions, 2);
  });

  it("still shows spend and clicks for an account without conversions", async () => {
    t.openAi.override = (_path, params) =>
      params.getAll("fields[]").includes("conversions") ? FakeOpenAi.error(400, "not enabled") : undefined;
    await t.work();
    assert.equal(t.runs.rows[0]!.status, "done");
    assert.deepEqual((await t.hotel.status(owner)).accounts[0]!.lastSync?.warnings, [
      "Conversions are not available for this ad account.",
    ]);
    assert.equal((await t.hotel.report(owner, "adacct_lake", "account", null, DEC)).totals.clicks, 61);
  });

  it("keeps the last good numbers when a later sync fails", async () => {
    await t.work();
    t.openAi.override = (path) => (path.endsWith("/insights") ? FakeOpenAi.error(503, "down") : undefined);
    await t.hotel.sync(owner, "adacct_lake");
    await t.work();
    const { accounts } = await t.hotel.status(owner);
    assert.equal(accounts[0]!.lastSync?.status, "failed");
    assert.equal(accounts[0]!.status, "active");
    assert.equal((await t.hotel.report(owner, "adacct_lake", "account", null, DEC)).totals.cost, 610.3);
  });

  it("marks a deleted key broken, stops the daily sync, and a new key repairs it", async () => {
    await t.work();
    const account = t.openAi.accounts.get(KEY)!;
    t.openAi.accounts.delete(KEY);
    await t.hotel.sync(owner, "adacct_lake");
    await t.work();
    const broken = (await t.hotel.status(owner)).accounts[0]!;
    assert.equal(broken.status, "broken");
    assert.match(broken.problem!, /Create a new one/);
    await assert.rejects(t.hotel.sync(owner, "adacct_lake"), code("CHATGPT_ADS_KEY_BROKEN", 409));
    assert.deepEqual((await t.hotel.syncOnOpen(owner)).runs, []);
    assert.deepEqual(await t.links.page(null, 10), []);

    t.openAi.accounts.set(KEY2, account);
    const again = await t.hotel.connect(owner, KEY2);
    assert.equal(again.account.status, "active");
    assert.equal(again.account.keyHint, "5678");
    await t.work();
    assert.equal((await t.hotel.status(owner)).accounts[0]!.lastSync?.status, "done");
  });

  it("limits the Sync button and doesn't start a second run beside one", async () => {
    const [first] = (await t.hotel.sync(owner, "adacct_lake")).runs;
    assert.equal(first!.trigger, "connect");
    for (let i = 0; i < 2; i++) {
      await t.work();
      await t.hotel.sync(owner, "adacct_lake");
    }
    await t.work();
    await assert.rejects(t.hotel.sync(owner, "adacct_lake"), code("CHATGPT_ADS_TOO_MANY_SYNCS", 429));
  });

  it("queues the daily sync once a day, reaching back over missed days", async () => {
    await t.work();
    const link = t.links.rows.get("adacct_lake")!;
    link.lastSyncedAt = new Date(NOW.getTime() - 12 * 86_400_000);
    assert.equal(await t.queue.daily(link), true);
    assert.equal(t.runs.rows.at(-1)!.days, 19);
    await t.work();
    assert.equal(await t.queue.daily(link), false);
  });

  it("deletes the key and the numbers on disconnect, also when a sync is halfway", async () => {
    const run = (await t.runs.claim())!;
    let disconnected = false;
    t.openAi.override = (path) => {
      if (path === "/ads" && !disconnected) {
        disconnected = true;
        void t.hotel.disconnect(owner, "adacct_lake");
      }
      return undefined;
    };
    await t.worker.process(run);
    assert.equal(run.errorCode, "DISCONNECTED");
    assert.equal(t.links.rows.size, 0);
    assert.equal(t.data.saved.size, 0);
    assert.equal(t.data.days.length, 0);
    assert.equal((await t.hotel.status(owner)).connected, false);
  });
});

describe("chatgpt ads: clients stay apart", () => {
  it("hides another client's account, numbers, syncs and property", async () => {
    const t = build();
    await t.hotel.connect(owner, KEY, "h1");
    await t.work();
    const missing = code("CHATGPT_ADS_ACCOUNT_NOT_FOUND", 404);
    await assert.rejects(t.hotel.report(rival, "adacct_lake", "account", null, DEC), missing);
    await assert.rejects(t.hotel.sync(rival, "adacct_lake"), missing);
    await assert.rejects(t.hotel.disconnect(rival, "adacct_lake"), missing);
    await assert.rejects(t.hotel.status(rival, "h1"), code("CHATGPT_ADS_PROPERTY_NOT_FOUND"));
    assert.deepEqual((await t.hotel.status(rival)).accounts, []);
    // a team member of the client's other property
    const elsewhere = person("lake", { admin: false, hids: ["h2"] });
    await assert.rejects(t.hotel.report(elsewhere, "adacct_lake", "account", null, DEC), missing);
    assert.deepEqual((await t.hotel.status(elsewhere)).accounts, []);
  });
});

describe("openai ads client", () => {
  it("only ever reads, sends the key in the header and refuses redirects", async () => {
    const t = build();
    await t.hotel.connect(owner, KEY);
    await t.work();
    assert.ok(t.openAi.requests.length > 10);
    for (const { params, init } of t.openAi.requests) {
      assert.equal(init.method ?? "GET", "GET");
      assert.equal(init.redirect, "error");
      assert.ok(!params.toString().includes("sk-"));
    }
  });

  it("waits as long as OpenAI asks, then tries again; a very long wait is given up", async () => {
    const t = build();
    let refusals = 1;
    t.openAi.override = () => (refusals-- > 0 ? FakeOpenAi.error(429, "slow down", { "retry-after": "5" }) : undefined);
    assert.equal((await t.client.account(KEY)).id, "adacct_lake");
    assert.deepEqual(t.slept, [5_000]);
    t.openAi.override = () => FakeOpenAi.error(429, "slow down", { "retry-after": "600" });
    await assert.rejects(t.client.account(KEY), code("CHATGPT_ADS_REFUSED", 429));
    assert.equal(t.slept.length, 1);
  });

  it("fails rather than save half a report when a list can't be finished", async () => {
    const t = build();
    t.openAi.override = () =>
      Response.json({ object: "list", data: [{ id: "cmpn_1" }], has_more: true, last_id: "cmpn_1" });
    await assert.rejects(t.client.campaigns(KEY), (e: OpenAiAdsApiError) => e.problem === "UNKNOWN");
  });

  it("reads days in the account's timezone, across daylight saving", () => {
    const q = {
      level: "campaign",
      report: "delivery",
      start: "2026-11-01",
      end: "2026-11-02",
      timezone: "America/New_York",
    } as const;
    const row = (iso: string) =>
      OpenAiAdsApiClient.insightRow({ campaign_id: "cmpn_1", start_time: Date.parse(iso) / 1000, clicks: 1 }, q)?.date;
    assert.equal(row("2026-11-01T00:00:00-04:00"), "2026-11-01");
    assert.equal(row("2026-11-02T00:00:00-05:00"), "2026-11-02");
    assert.equal(row("2026-11-03T00:00:00-05:00"), undefined);
  });
});

describe("dates", () => {
  it("cuts and shifts ranges", () => {
    assert.deepEqual(Days.before({ start: "2027-01-01", end: "2027-01-07" }), {
      start: "2026-12-25",
      end: "2026-12-31",
    });
    assert.deepEqual(Days.windows({ start: "2026-02-27", end: "2026-03-02" }, 3), [
      { start: "2026-02-27", end: "2026-03-01" },
      { start: "2026-03-02", end: "2026-03-02" },
    ]);
  });

  it("refuses impossible report questions", () => {
    const ask = (q: object) => ReportQueryDto.parse({ startDate: "2026-12-01", endDate: "2026-12-30", ...q }).success;
    assert.equal(ask({}), true);
    assert.equal(ask({ level: "campaign" }), false);
    assert.equal(ask({ level: "campaign", entityId: "cmpn_1" }), true);
    assert.equal(ask({ startDate: "2026-13-01" }), false);
    assert.equal(ask({ endDate: "2026-11-01" }), false);
    assert.equal(ask({ startDate: "2020-01-01" }), false);
  });
});
