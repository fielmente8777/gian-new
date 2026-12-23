import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { GoogleAdsApiClient } from "../../../integrations/google-ads/google-ads-api.client.js";
import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import { SecretBox } from "../../../shared/utils/secret-box.js";
import { ConnectService } from "../services/connect.service.js";
import { DiscoveryService } from "../services/discovery.service.js";
import { Gaql } from "../services/gaql.js";
import { StaffGoogleAdsService as StaffSvcForRange } from "../services/staff-google-ads.service.js";
import { GoogleAccess } from "../services/google-access.js";
import { LinkService } from "../services/link.service.js";
import { SyncQueueService } from "../services/sync-queue.service.js";
import { SyncService } from "../services/sync.service.js";
import { SyncWorker } from "../services/sync-worker.js";
import type { Actor } from "../types/google-ads.types.js";
import {
  FakeGoogle,
  FakeLegacy,
  InMemoryAdsData,
  InMemoryConnections,
  InMemoryDirectory,
  InMemoryLinks,
  InMemoryRuns,
  InMemoryStates,
} from "./fakes.js";

const logger = pino({ level: "silent" });
const staff: Actor = { type: "admin", id: "a1", email: "boss@eazotel.com" };
const owner: Actor = { type: "hotel", id: "u1", email: "owner@hotel.com" };
const MANAGER = "1859560535";

/** Everything wired as GoogleAdsModule does, over in-memory stores and a fake Google. */
function build() {
  const google = new FakeGoogle();
  const connections = new InMemoryConnections();
  const directory = new InMemoryDirectory();
  const links = new InMemoryLinks();
  const runs = new InMemoryRuns();
  const states = new InMemoryStates();
  const data = new InMemoryAdsData();
  const legacy = new FakeLegacy();
  const access = new GoogleAccess(google.kit(), connections, "");
  let kicks = 0;
  const queue = new SyncQueueService(runs, links, { syncDays: 30, dailySyncDays: 3, manualPerDay: 2 }, () => kicks++);
  const discovery = new DiscoveryService(
    access,
    directory,
    (id, n) => connections.markChecked(id, n),
    logger,
    async () => {},
  );
  const linkService = new LinkService(links, directory, connections, runs, data, legacy, queue, logger);
  const connect = new ConnectService(
    access,
    connections,
    directory,
    states,
    discovery,
    linkService,
    legacy,
    { hotel: "https://dash.test/integrations", admin: "https://admin.test/google-ads" },
    logger,
  );
  const sync = new SyncService(access, links, connections, directory, data);
  const worker = new SyncWorker(runs, links, sync, queue, legacy, logger, 1);
  return {
    google,
    connections,
    directory,
    links,
    runs,
    states,
    data,
    legacy,
    access,
    queue,
    discovery,
    linkService,
    connect,
    sync,
    worker,
    kicks: () => kicks,
  };
}

/** Google's answers for Eazotel's manager account with two hotels' accounts under it. */
function agencyGoogle(google: FakeGoogle, token: string) {
  google.accessible.set(`access:${token}`, [MANAGER]);
  google.answers.push(
    {
      customerId: MANAGER,
      startsWith: "SELECT customer.id",
      rows: [{ customer: { id: MANAGER, descriptiveName: "Eazotel MCC", manager: true } }],
    },
    {
      customerId: MANAGER,
      startsWith: "SELECT customer_client",
      rows: [
        { customerClient: { id: MANAGER, descriptiveName: "Eazotel MCC", manager: true, level: "0" } },
        {
          customerClient: {
            id: "5579949329",
            descriptiveName: "Naturoville Spa",
            manager: false,
            currencyCode: "INR",
            level: "1",
          },
        },
        {
          customerClient: {
            id: "3621648411",
            descriptiveName: "EBC Mussoorie",
            manager: false,
            currencyCode: "INR",
            level: "1",
          },
        },
      ],
    },
  );
}

async function connectAgency(t: ReturnType<typeof build>, token = "agency-token") {
  agencyGoogle(t.google, token);
  t.google.signIns.set("code-agency", { refreshToken: token, googleAccountId: "g-agency", email: "ads@eazotel.com" });
  const { url } = await t.connect.start("agency", null, staff);
  const state = new URL(url).searchParams.get("state")!;
  const back = await t.connect.callback({ code: "code-agency", state });
  return { back: new URL(back), connection: t.connections.rows.find((c) => c.kind === "agency")! };
}

describe("google ads: pieces", () => {
  it("SecretBox seals and opens, and refuses a changed value", () => {
    const box = new SecretBox("x".repeat(40));
    const sealed = box.seal("1//refresh-token");
    assert.notEqual(sealed, "1//refresh-token");
    assert.equal(box.open(sealed), "1//refresh-token");
    const parts = sealed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    assert.throws(() => box.open(parts.join(".")));
    assert.throws(() => new SecretBox("x".repeat(40 - 20)).open(sealed));
  });

  it("names Google's refusals, including the Cloud project access level text", () => {
    const testOnly = GoogleAdsApiClient.toError(403, {
      error: {
        status: "PERMISSION_DENIED",
        message:
          "The Google Cloud project is only approved for use with test accounts. To access non-test accounts, apply for Explorer, Basic or Standard access.",
      },
    });
    assert.equal(testOnly.problem, "ACCESS_LEVEL_TEST_ONLY");
    assert.match(testOnly.explanation, /console\.cloud\.google\.com/);
    const denied = GoogleAdsApiClient.toError(403, {
      error: {
        details: [
          { errors: [{ errorCode: { authorizationError: "USER_PERMISSION_DENIED" }, message: "no" }], requestId: "r1" },
        ],
      },
    });
    assert.equal(denied.problem, "NO_ACCESS");
    assert.equal(denied.requestId, "r1");
    assert.equal(
      GoogleAdsApiError.classify(400, "invalid_grant: Token has been expired or revoked."),
      "SIGN_IN_EXPIRED",
    );
    assert.equal(GoogleAdsApiError.classify(429, "RESOURCE_EXHAUSTED"), "RATE_LIMITED");
  });

  it("a Google refusal that reaches a route is answered as 422/429/503, never 500", () => {
    const test = new GoogleAdsApiError(403, "ACCESS_LEVEL_TEST_ONLY", "test only").toAppError();
    assert.equal(test.status, 422);
    assert.equal(test.code, "GOOGLE_ADS_REFUSED");
    assert.equal(test.details?.[0]?.field, "ACCESS_LEVEL_TEST_ONLY");
    assert.equal(new GoogleAdsApiError(429, "RATE_LIMITED", "slow").toAppError().status, 429);
    assert.equal(GoogleAdsApiError.timeout().toAppError().status, 503);
  });

  it("reads REST rows: int64 strings, micros, device names", () => {
    const m = Gaql.metric(
      {
        campaign: { id: "11" },
        segments: { date: "2026-12-01", device: "MOBILE" },
        metrics: { impressions: "100", clicks: "7", costMicros: "2500000", conversions: 1.5 },
      },
      false,
    );
    assert.deepEqual(m, {
      campaignId: "11",
      adGroupId: "ALL_ADGROUPS",
      adId: "ALL_ADS",
      date: "2026-12-01",
      device: "2",
      impressions: 100,
      clicks: 7,
      cost: 2.5,
      conversions: 1.5,
      conversionValue: 0,
    });
    assert.equal(
      Gaql.campaign({
        campaign: { id: "11", name: "Search", status: "PAUSED" },
        campaignBudget: { amountMicros: "1500000000" },
      })?.budget,
      1500,
    );
    assert.equal(Gaql.metric({ campaign: { id: "x' OR 1=1" }, segments: { date: "2026-12-01" } }, false), null);
    assert.deepEqual(Gaql.windows("2026-01-01", "2026-03-05", 31).length, 3);
    assert.throws(() => Gaql.campaignMetrics("2026-01-01'; DROP", "2026-01-02", null));
  });
});

describe("google ads: connecting and linking", () => {
  let t: ReturnType<typeof build>;
  beforeEach(() => {
    t = build();
  });

  it("an agency sign-in lists every account under the manager, reached through it", async () => {
    const { back, connection } = await connectAgency(t);
    assert.equal(back.origin + back.pathname, "https://admin.test/google-ads");
    assert.equal(back.searchParams.get("googleAds"), "connected");
    assert.equal(connection.accountCount, 2);
    assert.ok(connection.refreshTokenSealed && connection.refreshTokenSealed !== "agency-token", "token stored sealed");
    const spa = t.directory.rows.find((r) => r.customerId === "5579949329")!;
    assert.equal(spa.loginCustomerId, MANAGER);
    assert.equal(spa.connectionKind, "agency");
  });

  it("a sign-in state works once only", async () => {
    agencyGoogle(t.google, "agency-token");
    t.google.signIns.set("c", { refreshToken: "agency-token", googleAccountId: "g-agency", email: null });
    const state = new URL((await t.connect.start("agency", null, staff)).url).searchParams.get("state")!;
    await t.connect.callback({ code: "c", state });
    const again = new URL(await t.connect.callback({ code: "c", state }));
    assert.equal(again.searchParams.get("googleAds"), "expired");
    assert.equal(t.connections.rows.length, 1);
  });

  it("a check names the access level, not the last cancelled account, when every account fails", async () => {
    const { connection } = await connectAgency(t);
    t.google.accessible.set("access:agency-token", ["111", MANAGER, "999"]);
    const select = "SELECT customer.id";
    t.google.answers.unshift(
      {
        customerId: "111",
        startsWith: select,
        rows: new GoogleAdsApiError(403, "ACCESS_LEVEL_TEST_ONLY", "test only"),
      },
      {
        customerId: MANAGER,
        startsWith: select,
        rows: new GoogleAdsApiError(403, "ACCESS_LEVEL_TEST_ONLY", "test only"),
      },
      { customerId: "999", startsWith: select, rows: new GoogleAdsApiError(403, "ACCOUNT_NOT_ENABLED", "deactivated") },
    );
    await assert.rejects(t.discovery.discover(connection), (e: unknown) => {
      return e instanceof GoogleAdsApiError && e.problem === "ACCESS_LEVEL_TEST_ONLY";
    });
    assert.equal(connection.lastErrorCode, "ACCESS_LEVEL_TEST_ONLY");
  });

  it("one cancelled account doesn't mark the sign-in as having a problem", async () => {
    const { connection } = await connectAgency(t);
    t.google.accessible.set("access:agency-token", ["999", MANAGER]);
    t.google.answers.unshift({
      customerId: "999",
      startsWith: "SELECT customer.id",
      rows: new GoogleAdsApiError(403, "ACCOUNT_NOT_ENABLED", "deactivated"),
    });
    const result = await t.discovery.discover(connection);
    assert.equal(result.accounts, 2);
    assert.equal(result.skipped[0]?.customerId, "999");
    assert.equal(connection.lastError, null);
  });

  it("refuses Eazotel's agency login in a hotel's dashboard, and saves nothing", async () => {
    await connectAgency(t);
    t.google.signIns.set("code-hotel", {
      refreshToken: "other-token",
      googleAccountId: "g-agency",
      email: "ads@eazotel.com",
    });
    const state = new URL((await t.connect.start("hotel", { ndid: "spa", hid: "1" }, owner)).url).searchParams.get(
      "state",
    )!;
    const back = new URL(await t.connect.callback({ code: "code-hotel", state }));
    assert.equal(back.searchParams.get("googleAds"), "agency_login");
    assert.equal(t.connections.rows.filter((c) => c.kind === "hotel").length, 0);
  });

  it("staff link an account; moving it deletes the old client's copy at once", async () => {
    await connectAgency(t);
    const first = await t.linkService.linkByStaff("5579949329", { ndid: "ebc", hid: "1" }, staff);
    assert.equal(first.link.loginCustomerId, MANAGER);
    assert.ok(first.sync, "first sync queued");
    assert.deepEqual(
      t.data.accounts.map((a) => a.ndid),
      ["ebc"],
    );
    t.data.campaignRows.push({
      ndid: "ebc",
      accountId: "5579949329",
      campaignId: "1",
      name: "x",
      status: "ENABLED",
      channelType: null,
      biddingStrategy: null,
      budget: null,
    });

    const moved = await t.linkService.linkByStaff("5579949329", { ndid: "spa", hid: "2" }, staff);
    assert.deepEqual(moved.movedFrom, { ndid: "ebc", hid: "1" });
    assert.equal(t.data.campaignRows.filter((c) => c.ndid === "ebc").length, 0, "old client sees nothing");
    assert.deepEqual(
      t.data.accounts.map((a) => a.ndid),
      ["spa"],
    );
    assert.ok(
      t.legacy.flags.some((f) => f.ndid === "ebc" && !f.on),
      "old client's card turned off",
    );
  });

  it("a hotel can't pick an account Eazotel manages or another business has", async () => {
    await connectAgency(t);
    await t.linkService.linkByStaff("3621648411", { ndid: "ebc", hid: "1" }, staff);
    // the hotel's own Google login happens to reach both accounts too
    t.google.accessible.set("access:hotel-token", ["5579949329", "3621648411", "9999999999"]);
    for (const id of ["5579949329", "3621648411", "9999999999"]) {
      t.google.answers.push({
        customerId: id,
        startsWith: "SELECT customer.id",
        rows: [{ customer: { id, descriptiveName: `Acc ${id}`, manager: false } }],
      });
    }
    t.google.signIns.set("code-hotel", {
      refreshToken: "hotel-token",
      googleAccountId: "g-hotel",
      email: "owner@gmail.com",
    });
    const state = new URL((await t.connect.start("hotel", { ndid: "spa", hid: "2" }, owner)).url).searchParams.get(
      "state",
    )!;
    const back = new URL(await t.connect.callback({ code: "code-hotel", state }));
    const connectionId = back.searchParams.get("connection")!;

    const { accounts } = await t.linkService.pickable("spa", connectionId);
    const state3 = Object.fromEntries(accounts.map((a) => [a.customerId, a.state]));
    assert.deepEqual(state3, { "9999999999": "available", "5579949329": "managed", "3621648411": "taken" });

    await assert.rejects(t.linkService.linkByHotel("spa", "2", connectionId, ["5579949329"], owner), {
      code: "GOOGLE_ADS_ACCOUNT_MANAGED",
    });
    await assert.rejects(
      t.linkService.linkByHotel("spa", "2", connectionId, ["9999999999", "3621648411"], owner),
      /GOOGLE_ADS|another business|Eazotel/,
    );
    assert.equal(t.links.rows.filter((l) => l.ndid === "spa").length, 0, "all or nothing");

    const ok = await t.linkService.linkByHotel("spa", "2", connectionId, ["9999999999"], owner);
    assert.equal(ok[0]?.link.source, "hotel");
    // another hotel can't use spa's sign-in
    await assert.rejects(t.linkService.pickable("other", connectionId), { code: "GOOGLE_ADS_CONNECTION_NOT_FOUND" });
  });

  it("disconnecting a hotel's sign-in unlinks its accounts and removes their data", async () => {
    t.google.accessible.set("access:hotel-token", ["9999999999"]);
    t.google.answers.push({
      customerId: "9999999999",
      startsWith: "SELECT customer.id",
      rows: [{ customer: { id: "9999999999", manager: false } }],
    });
    t.google.signIns.set("c", { refreshToken: "hotel-token", googleAccountId: "g-hotel", email: null });
    const state = new URL((await t.connect.start("hotel", { ndid: "spa", hid: "2" }, owner)).url).searchParams.get(
      "state",
    )!;
    const id = new URL(await t.connect.callback({ code: "c", state })).searchParams.get("connection")!;
    await t.linkService.linkByHotel("spa", "2", id, ["9999999999"], owner);
    assert.equal(t.data.accounts.length, 1);

    const out = await t.connect.disconnect(id, owner, "spa");
    assert.deepEqual(out, { unlinked: 1, moved: 0 });
    assert.equal(t.links.rows.length, 0);
    assert.equal(t.data.accounts.length, 0);
    assert.equal(t.connections.rows[0]?.status, "revoked");
    assert.equal(t.connections.rows[0]?.refreshTokenSealed, "");
  });
});

describe("google ads: syncing", () => {
  let t: ReturnType<typeof build>;
  beforeEach(async () => {
    t = build();
    await connectAgency(t);
  });

  it("one queued run per account; manual syncs are limited per day", async () => {
    const { link } = await t.linkService.linkByStaff("5579949329", { ndid: "spa", hid: "1" }, staff);
    const again = await t.queue.manual(link, staff);
    assert.equal(again.created, false, "the link's first sync is still queued");
    t.runs.rows[0]!.status = "done";
    assert.equal((await t.queue.manual(link, staff)).created, true);
    t.runs.rows[1]!.status = "done";
    await t.queue.manual(link, staff);
    t.runs.rows[2]!.status = "done";
    await assert.rejects(t.queue.manual(link, staff), { code: "GOOGLE_ADS_TOO_MANY_SYNCS" });
  });

  it("a run writes the account's data under its client, through the manager", async () => {
    t.google.answers.push(
      {
        customerId: "5579949329",
        startsWith: "SELECT campaign.id, campaign.name",
        rows: [
          { campaign: { id: "11", name: "Brand", status: "ENABLED" }, campaignBudget: { amountMicros: "500000000" } },
        ],
      },
      {
        customerId: "5579949329",
        startsWith: "SELECT campaign.id, segments.date",
        rows: [
          {
            campaign: { id: "11" },
            segments: { date: "2026-12-01", device: "DESKTOP" },
            metrics: { clicks: "3", costMicros: "1000000" },
          },
        ],
      },
      {
        customerId: "5579949329",
        startsWith: "SELECT campaign.id, ad_group.id, ad_group_ad.ad.id, segments",
        rows: new GoogleAdsApiError(400, "INVALID_REQUEST", "PMax has no ad rows"),
      },
    );
    await t.linkService.linkByStaff("5579949329", { ndid: "spa", hid: "1" }, staff);
    const run = (await t.runs.claim("w", new Date(0)))!;
    await t.worker.process(run);

    const done = t.runs.rows[0]!;
    assert.equal(done.status, "done", done.error ?? "");
    assert.equal(done.counts?.campaigns, 1);
    assert.equal(done.counts?.warnings.length, 1, "ad rows failing is a warning");
    assert.deepEqual(
      t.data.campaignRows.map((c) => [c.ndid, c.campaignId, c.budget]),
      [["spa", "11", 500]],
    );
    assert.deepEqual(
      t.data.metricRows.map((m) => [m.ndid, m.device, m.cost]),
      [["spa", "4", 1]],
    );
    assert.ok(
      t.google.searches.every((s) => s.loginCustomerId === MANAGER),
      "every call goes through the manager",
    );
    assert.equal(t.links.rows[0]?.lastSync?.status, "done");
  });

  it("Google's access-level refusal fails the run with that reason", async () => {
    t.google.answers.unshift({
      customerId: "5579949329",
      startsWith: "SELECT campaign.id, campaign.name",
      rows: new GoogleAdsApiError(403, "ACCESS_LEVEL_TEST_ONLY", "only approved for use with test accounts"),
    });
    await t.linkService.linkByStaff("5579949329", { ndid: "spa", hid: "1" }, staff);
    await t.worker.process((await t.runs.claim("w", new Date(0)))!);
    const failed = t.runs.rows[0]!;
    assert.equal(failed.status, "failed");
    assert.equal(failed.errorCode, "ACCESS_LEVEL_TEST_ONLY");
    assert.match(failed.error ?? "", /Explorer or Basic access/);
    assert.equal(t.links.rows[0]?.lastSync?.status, "failed");
  });

  it("an unlinked account's run stops and leaves nothing behind", async () => {
    await t.linkService.linkByStaff("5579949329", { ndid: "spa", hid: "1" }, staff);
    const run = (await t.runs.claim("w", new Date(0)))!;
    await t.linkService.unlink("5579949329", staff);
    await t.worker.process(run);
    assert.equal(t.runs.rows[0]?.errorCode, "UNLINKED");
    assert.equal(t.data.campaignRows.length, 0);
  });
});

describe("google ads: sync when the page is opened", () => {
  it("one per account per 6-hour block, not counted as manual, and the link shows it queued", async () => {
    const t = build();
    await connectAgency(t);
    const { link } = await t.linkService.linkByStaff("5579949329", { ndid: "spa", hid: "1" }, staff);
    t.runs.rows[0]!.status = "done";
    let clock = new Date("2026-12-23T03:00:00Z"); // 08:30 in India: block 1
    const queue = new SyncQueueService(t.runs, t.links, { syncDays: 90, dailySyncDays: 3, manualPerDay: 2 }, () => {}, () => clock);
    const first = await queue.onOpen(link, 3);
    assert.equal(first.created, true);
    assert.equal(first.run.trigger, "open");
    assert.equal(first.run.start, "2026-12-21");
    first.run.status = "done";
    t.runs.rows.find((r) => r.id === first.run.id)!.status = "done";
    assert.equal((await queue.onOpen(link, 3)).created, false, "same block: the same run");
    clock = new Date("2026-12-23T09:00:00Z"); // 14:30 in India: block 2
    assert.equal((await queue.onOpen(link, 3)).created, true);
    assert.equal(t.links.rows[0]?.lastSync?.status, "queued");
    assert.equal(await t.runs.countManualSince("5579949329", new Date(0)), 0);
  });
});

describe("staff performance: previous period", () => {
  it("is the same number of days just before the range", () => {
    assert.deepEqual(StaffSvcForRange.previousRange("2026-11-05", "2026-12-04"), { start: "2026-10-06", end: "2026-11-04" });
    assert.deepEqual(StaffSvcForRange.previousRange("2026-12-04", "2026-12-04"), { start: "2026-12-03", end: "2026-12-03" });
  });
});
