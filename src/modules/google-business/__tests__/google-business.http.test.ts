import assert from "node:assert/strict";
import { DevLogMailer } from "../../../integrations/mail/mailer.js";
import type { AddressInfo } from "node:net";
import { after, beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { GoogleApiError } from "../../../integrations/google-analytics/google-api.error.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { SecretBox } from "../../../shared/utils/secret-box.js";
import { AuthModule } from "../../auth/index.js";
import {
  FakeGoogle,
  InMemoryCredentials,
  InMemoryRefreshTokens,
  InMemoryUsers,
  testConfig,
} from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import { GoogleBusinessModule } from "../google-business.module.js";
import { AutopilotWorker } from "../services/autopilot.worker.js";
import { GoogleBusinessService, type GoogleBusinessKit } from "../services/google-business.service.js";
import { FakeAi, FakeBusinessApi, InMemoryBusinessStore, listing, review } from "./fakes.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();
const LOC = "accounts/1/locations/1";
const box = new SecretBox("x".repeat(40));

describe("/api/v1/google-business (Google reviews)", () => {
  const config = testConfig();
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const legacy = new LegacyTokenService(config.auth);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events: new EventBus(logger),
    users,
    mailer: new DevLogMailer(logger),
    overrides: {
      credentials: new InMemoryCredentials(),
      refreshTokens: new InMemoryRefreshTokens(),
      google: new FakeGoogle(),
    },
  });
  users.add({ email: "owner@lake.test", ndid: "lake" });
  users.add({ email: "owner@rival.test", ndid: "rival" });
  users.add({
    email: "desk@lake.test",
    ndid: "lake",
    isAdmin: false,
    locations: [{ hid: "11111111", scopes: ["frontDesk"] }],
  });
  users.add({
    email: "seo@lake.test",
    ndid: "lake",
    isAdmin: false,
    locations: [{ hid: "11111111", scopes: ["seoManager"] }],
  });

  let store: InMemoryBusinessStore;
  let api: FakeBusinessApi;
  let ai: FakeAi;
  let now: Date;
  let server: ReturnType<App["express"]["listen"]>;
  let base = "";

  const kit = (): GoogleBusinessKit => ({
    box,
    api,
    oauth: {
      consentUrl: (state) => `https://accounts.google.test/?state=${state}`,
      exchange: async (code) => {
        if (code !== "good") throw new Error("bad code");
        return { refreshToken: "refresh", googleAccountId: "42", email: "gm</script>@lake.test" };
      },
      accessToken: async (token) => `access-${token}`,
      revoke: async () => true,
    },
  });

  const listen = async (configured: boolean) => {
    const module = new GoogleBusinessModule({
      config: { GOOGLE_BUSINESS_DASHBOARD_URL: "https://dashboard.example", GOOGLE_BUSINESS_AUTOPILOT: false } as never,
      logger,
      auth: auth.authenticate,
      ai,
      publicUrl: "http://api.test",
      corsOrigins: config.app.CORS_ORIGINS,
      overrides: { store, kit: configured ? kit() : null, now: () => now },
    });
    server = new App({ config: config.app, logger, modules: [auth, module] }).express.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/google-business`;
  };
  const stop = () => new Promise((resolve) => server.close(resolve));
  const call = async (
    method: string,
    path: string,
    email: string | null = "owner@lake.test",
    body?: unknown,
    headers = {},
  ) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        ...(email ? { authorization: `Bearer ${await legacy.sign(email)}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
        connection: "close",
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const code = async (res: Response) => [res.status, (await json(res)).error?.code];
  const connect = async () => {
    const { data } = await json(
      await call("POST", "/connect", "owner@lake.test", undefined, { origin: "http://dashboard.test" }),
    );
    return call("GET", `/oauth/callback?code=good&state=${new URL(data.url).searchParams.get("state")}`, null);
  };

  beforeEach(async () => {
    if (server?.listening) await stop();
    store = new InMemoryBusinessStore();
    api = new FakeBusinessApi();
    api.listings = [listing(1)];
    ai = new FakeAi();
    now = new Date("2026-12-15T10:00:00Z");
    await listen(true);
  });
  after(stop);

  it("connect: the sign-in window reports to the page that opened it and the listings are read", async () => {
    const page = await connect();
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.match(html, /"type":"GOOGLE_BUSINESS_CONNECTED"/);
    assert.match(html, /"http:\/\/dashboard\.test"/);
    assert.doesNotMatch(html, /<\/script>@/); // the email can't close the script
    assert.equal(box.open((await store.sealedToken("lake", "42")) as string), "refresh");
    const { data } = await json(await call("GET", "/locations"));
    assert.deepEqual(
      data.map((l: { locationId: string }) => l.locationId),
      [LOC],
    );
    assert.deepEqual((await json(await call("GET", "/connections"))).data, [
      { googleAccountId: "42", googleEmail: "gm</script>@lake.test" },
    ]);
    // a used state fails, and says so to the live dashboard
    const again = await call("GET", "/oauth/callback?code=good&state=state-1", null);
    assert.match(await again.text(), /"reason":"expired"[\s\S]*"https:\/\/dashboard\.example"/);
  });

  it("owners and SEO members only; never another client's listing", async () => {
    await connect();
    assert.equal((await call("GET", "/locations", null)).status, 401);
    assert.deepEqual(await code(await call("GET", "/locations", "desk@lake.test")), [403, "PERMISSION_DENIED"]);
    assert.equal((await call("GET", "/locations", "seo@lake.test")).status, 200);
    assert.deepEqual((await json(await call("GET", "/locations", "owner@rival.test"))).data, []);
    assert.deepEqual(await code(await call("GET", `/reviews?locationId=${LOC}`, "owner@rival.test")), [
      404,
      "LOCATION_NOT_FOUND",
    ]);
    assert.deepEqual(await code(await call("GET", "/reviews?locationId=../../x")), [400, "VALIDATION_FAILED"]);
  });

  it("reviews: sync, list, AI draft (charged on gian), post once only", async () => {
    await connect();
    api.reviewsOf.set(LOC, [review(LOC, "a", "FIVE", 1, now), review(LOC, "b", "TWO", 2, now, "Sorry!")]);
    const sync = await json(await call("POST", "/reviews/sync", "owner@lake.test", { locationId: LOC }));
    assert.deepEqual(sync.data, { synced: 2, totalReviewCount: 2, averageRating: 4.5 });
    assert.deepEqual(await code(await call("POST", "/reviews/sync", "owner@lake.test", { locationId: LOC })), [
      429,
      "SYNC_TOO_SOON",
    ]);

    const list = (await json(await call("GET", `/reviews?locationId=${LOC}&filter=unreplied`))).data;
    assert.equal(list.total, 1);
    assert.equal(list.totalPages, 1);
    const reviewId = list.reviews[0].reviewId as string;

    const draft = await json(await call("POST", "/reviews/reply-draft", "owner@lake.test", { reviewId }));
    assert.equal(draft.data.aiReply, "Thank you, Guest a!");
    assert.equal(ai.calls[0]?.ndid, "lake");

    // two clicks at once: one reply reaches Google
    api.replyDelayMs = 30;
    const [a, b] = await Promise.all([
      call("POST", "/reviews/reply", "owner@lake.test", { reviewId, text: "Thanks!" }),
      call("POST", "/reviews/reply", "owner@lake.test", { reviewId, text: "Thanks!" }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [204, 409]);
    assert.equal(api.replies.length, 1);
    assert.equal((await store.review("lake", reviewId))?.replyStatus, "posted");
  });

  it("a failed post can be tried again; no credits and Google problems have their own answers", async () => {
    await connect();
    api.reviewsOf.set(LOC, [review(LOC, "a", "FIVE", 1, now)]);
    await call("POST", "/reviews/sync", "owner@lake.test", { locationId: LOC });
    const reviewId = `${LOC}/reviews/a`;
    api.replyError = new GoogleApiError("RATE_LIMITED", "quota");
    assert.deepEqual(await code(await call("POST", "/reviews/reply", "owner@lake.test", { reviewId, text: "Hi" })), [
      429,
      "GOOGLE_RATE_LIMITED",
    ]);
    api.replyError = new GoogleApiError("SIGN_IN_EXPIRED", "invalid_grant");
    assert.deepEqual(await code(await call("POST", "/reviews/reply", "owner@lake.test", { reviewId, text: "Hi" })), [
      409,
      "GOOGLE_SIGN_IN_EXPIRED",
    ]);
    api.replyError = null;
    assert.equal((await call("POST", "/reviews/reply", "owner@lake.test", { reviewId, text: "Hi" })).status, 204);
    ai.broke.add("lake");
    assert.deepEqual(await code(await call("POST", "/reviews/reply-draft", "owner@lake.test", { reviewId })), [
      402,
      "AI_CREDITS_INSUFFICIENT",
    ]);
  });

  it("settings and disconnect", async () => {
    await connect();
    const saved = await json(
      await call("PATCH", "/settings", "owner@lake.test", {
        locationId: LOC,
        autoReplyEnabled: true,
        autoReplyTone: "luxury",
      }),
    );
    assert.equal(saved.data.autoReplyEnabled, true);
    assert.equal((await json(await call("GET", `/settings?locationId=${LOC}`))).data.autoReplyTone, "luxury");
    assert.equal((await call("DELETE", "/connections/42")).status, 204);
    assert.deepEqual((await json(await call("GET", "/locations"))).data, []);
  });

  it("not set up: 503", async () => {
    await stop();
    await listen(false);
    assert.deepEqual(await code(await call("POST", "/connect")), [503, "GOOGLE_BUSINESS_NOT_CONFIGURED"]);
  });
});

describe("review autopilot", () => {
  const logger = pino({ level: "silent" });
  const now = new Date("2026-12-15T10:00:00Z");

  const setup = async () => {
    const store = new InMemoryBusinessStore();
    const api = new FakeBusinessApi();
    const ai = new FakeAi();
    const kit: GoogleBusinessKit = {
      box,
      api,
      oauth: {
        consentUrl: () => "",
        exchange: async () => ({ refreshToken: "", googleAccountId: "", email: null }),
        accessToken: async () => "t",
        revoke: async () => true,
      },
    };
    const service = new GoogleBusinessService(kit, store, ai, { origin: "https://d", allowed: [] }, logger, () => now);
    const worker = new AutopilotWorker(
      store,
      service,
      ai,
      logger,
      () => now,
      async () => undefined,
    );
    for (const ndid of ["lake", "rival"]) {
      await store.saveLogin(ndid, { googleAccountId: "42", googleEmail: null, sealedToken: box.seal("r") });
      await store.replaceLocations(ndid, "42", [listing(1)], now);
      await store.saveSettings(ndid, LOC, { autoReplyEnabled: true, autoReplyMinStars: 4 });
    }
    return { store, api, ai, worker };
  };

  it("answers fresh reviews with enough stars, at most 10 per listing, never twice", async () => {
    const { api, worker } = await setup();
    api.reviewsOf.set(LOC, [
      ...Array.from({ length: 12 }, (_, i) => review(LOC, `new${i}`, "FIVE", 1, now)),
      review(LOC, "low", "TWO", 1, now),
      review(LOC, "old", "FIVE", 40, now),
      review(LOC, "done", "FIVE", 1, now, "Thanks"),
    ]);
    const result = await worker.run();
    // two clients with the same listing id, 10 each
    assert.equal(result.replied, 20);
    const replied = new Set(api.replies.map((r) => r.reviewId));
    assert.ok(!replied.has(`${LOC}/reviews/low`));
    assert.ok(!replied.has(`${LOC}/reviews/old`));
    assert.ok(!replied.has(`${LOC}/reviews/done`));
    api.replies = [];
    await worker.run();
    // the remaining 2 per client, nothing twice
    assert.equal(api.replies.length, 4);
  });

  it("skips a client without AI credits; stops on Google's slow down; one runner at a time", async () => {
    const { store, api, ai, worker } = await setup();
    api.reviewsOf.set(LOC, [review(LOC, "a", "FIVE", 1, now)]);
    ai.broke.add("lake");
    const result = await worker.run();
    assert.equal(result.replied, 1);
    assert.equal(result.skipped, 1);

    api.reviewsOf.set(LOC, [review(LOC, "b", "FIVE", 1, now)]);
    ai.broke.clear();
    api.replyError = new GoogleApiError("RATE_LIMITED", "quota");
    assert.equal((await worker.run()).stoppedEarly, "rate_limited");

    await store.lease("autopilot", "another-server", 60_000);
    assert.equal(await worker.tick(), null);
  });
});
