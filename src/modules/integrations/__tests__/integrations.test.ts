import assert from "node:assert/strict";
import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import { beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { MetaGraphClient, type GraphPage } from "../../../integrations/meta/meta-graph.client.js";
import { MetaOAuthClient, type MetaLogin } from "../../../integrations/meta/meta-oauth.client.js";
import { WhatsAppBusinessError } from "../../../integrations/meta/whatsapp-business.client.js";
import { AppError } from "../../../shared/errors/app-error.js";
import { InMemoryPageConnections, TestMetaPages } from "../../meta-pages/__tests__/fakes.js";
import type { MetaPagesPort, StoredPage } from "../../meta-pages/index.js";
import { ExotelKeyCipher } from "../services/exotel-key-cipher.js";
import { IntegrationDisconnectService } from "../services/integration-disconnect.service.js";
import { IntegrationStatusService } from "../services/integration-status.service.js";
import { MetaConnectService } from "../services/meta-connect.service.js";
import { MetaWebhookService } from "../services/meta-webhook.service.js";
import { FakeWhatsAppBusiness, InMemoryIntegrationRecords } from "./fakes.js";

const logger = pino({ level: "silent" });
const AGENCY = { ndid: "agency", hid: "agency-hq" };
const HOTEL = { ndid: "hotel", hid: "h1" };
const HOTEL_2ND = { ndid: "hotel", hid: "h2" };
const OTHER = { ndid: "other", hid: "o1" };
const by = { source: "dashboard" as const, email: "owner@hotel.test" };

const page = (id: string, link?: { ndid: string; hid: string }): StoredPage => ({
  id,
  name: `Page ${id}`,
  access_token: `token-${id}`,
  ...(link ?? {}),
});
const graphPage = (id: string): GraphPage => ({
  id,
  name: `Page ${id}`,
  accessToken: `new-token-${id}`,
  category: null,
  picture: null,
  instagram: null,
});
const linksOf = (store: InMemoryPageConnections, pageId: string) =>
  store.docs.flatMap((d) => d.pages.filter((p) => p.id === pageId).map((p) => (p.ndid ? `${p.ndid}/${p.hid}` : null)));

describe("integrations", () => {
  let meta: ReturnType<typeof TestMetaPages.create>;
  let records: InMemoryIntegrationRecords;
  let whatsApp: FakeWhatsAppBusiness;
  let status: IntegrationStatusService;
  let disconnects: IntegrationDisconnectService;

  beforeEach(() => {
    meta = TestMetaPages.create();
    records = new InMemoryIntegrationRecords();
    whatsApp = new FakeWhatsAppBusiness();
    status = new IntegrationStatusService(records, meta.port);
    disconnects = new IntegrationDisconnectService(records, meta.port, whatsApp, logger);
    // Eazotel's sign-in: one page linked to the hotel, one linked to another client, one waiting for staff
    meta.store.add({ ...AGENCY, pages: [page("p1", HOTEL), page("p9", OTHER), page("p2")] });
    // the hotel's own sign-in: p1 (linked) and p3, which nobody linked: its leads were lost
    meta.store.add({ ...HOTEL, accountName: "Hotel Owner", pages: [page("p1", HOTEL), page("p3")] });
    records.flag(HOTEL, { meta: true });
  });

  describe("Meta leads status", () => {
    it("is read from the pages, with a warning for pages whose leads are not saved", async () => {
      const state = (await status.forProperty(HOTEL.ndid, HOTEL.hid)).apps.meta_leads;
      assert.equal(state.connected, true);
      assert.equal(state.summary, "Page p1");
      assert.equal(state.managedBy, "hotel");
      assert.deepEqual(
        state.warnings.map((w) => w.code),
        ["PAGES_NOT_LINKED"],
      );
    });

    it("stays disconnected after a disconnect (gian re-derived it from pageconnections)", async () => {
      await disconnects.disconnect(HOTEL, "meta_leads", by);
      const state = (await status.forProperty(HOTEL.ndid, HOTEL.hid)).apps.meta_leads;
      assert.equal(state.connected, false);
      assert.equal(records.flags.get("hotel/h1")?.meta, false);
    });
  });

  it("ChatGPT Ads: the property's own account, with a warning when its key stopped working", async () => {
    const none = (await status.forProperty(HOTEL.ndid, HOTEL.hid)).apps.chatgpt_ads;
    assert.equal(none.connected, false);
    records.chatgptAds.push({ accountId: "adacct_1", name: "Lake hotel", hid: HOTEL.hid, broken: true, linkedAt: null });
    const [first, second] = await status.forClient(HOTEL.ndid, [HOTEL.hid, HOTEL_2ND.hid]);
    assert.equal(first!.apps.chatgpt_ads.summary, "Lake hotel");
    assert.equal(first!.apps.chatgpt_ads.warnings[0]?.code, "KEY_BROKEN");
    assert.equal(second!.apps.chatgpt_ads.connected, false);
  });

  describe("Meta leads disconnect", () => {
    it("unlinks every copy, drops the hotel's own sign-in and keeps other clients' links", async () => {
      const result = await disconnects.disconnect(HOTEL, "meta_leads", by);
      assert.deepEqual(result.pages?.map((p) => p.pageId), ["p1", "p3"]);
      assert.deepEqual(linksOf(meta.store, "p1"), [null]);
      assert.deepEqual(linksOf(meta.store, "p9"), ["other/o1"]);
      // nothing left in the hotel's document: it is removed
      assert.equal(meta.store.docs.filter((d) => d.ndid === "hotel").length, 0);
      // p3 is in no sign-in any more: Meta stops its lead webhooks; p1 stays with the agency
      assert.deepEqual(meta.unsubscriber.unsubscribed, ["p3"]);
    });

    it("an agency's disconnect of its own property never touches the pages it holds for clients", async () => {
      await disconnects.disconnect(AGENCY, "meta_leads", by);
      assert.deepEqual(linksOf(meta.store, "p1"), ["hotel/h1", "hotel/h1"]);
      assert.deepEqual(linksOf(meta.store, "p9"), ["other/o1"]);
      assert.equal(meta.store.docs.find((d) => d.ndid === "agency")?.pages.length, 3);
    });
  });

  describe("Sign in with Meta (saveSignIn)", () => {
    it("links the hotel's pages to it, leaves pages another client gets, never drops pages", async () => {
      const result = await meta.port.saveSignIn(OTHER, {
        account: { id: "fb-other", name: "Other Owner", email: null },
        userToken: "user-token-other",
        pages: [graphPage("p2"), graphPage("p1")],
      });
      assert.deepEqual(result.linked.map((p) => p.pageId), ["p2"]);
      assert.deepEqual(result.keptWithOthers.map((p) => p.pageId), ["p1"]);
      // p2 is linked in the agency's copy too, so the webhook agrees whichever copy it reads
      assert.deepEqual(linksOf(meta.store, "p2"), ["other/o1", "other/o1"]);
      assert.deepEqual(linksOf(meta.store, "p1"), ["hotel/h1", "hotel/h1", "hotel/h1"]);
      assert.deepEqual(linksOf(meta.store, "p9"), ["other/o1"]);
    });

    it("a second property of the same client reuses the client's one document (gian crashed on the unique ndid)", async () => {
      await meta.port.saveSignIn(HOTEL_2ND, {
        account: { id: "fb-hotel", name: "Hotel Owner", email: null },
        userToken: "user-token-2",
        pages: [graphPage("p4")],
      });
      const docs = meta.store.docs.filter((d) => d.ndid === "hotel");
      assert.equal(docs.length, 1);
      // p1 (linked to h1) stays although this sign-in didn't grant it; p4 is h2's
      assert.deepEqual(docs[0]!.pages.map((p) => `${p.id}:${p.hid ?? "-"}`).sort(), ["p1:h1", "p4:h2"]);
    });

    it("an agency's sign-in links nothing new: staff link its pages", async () => {
      const result = await meta.port.saveSignIn(AGENCY, {
        account: { id: "fb-agency", name: "Agency", email: null },
        userToken: "agency-token",
        pages: [graphPage("p1"), graphPage("p2"), graphPage("p9"), graphPage("p5")],
      });
      assert.deepEqual(result.linked, []);
      assert.deepEqual(result.unlinked.map((p) => p.pageId).sort(), ["p2", "p5"]);
      assert.deepEqual(linksOf(meta.store, "p1"), ["hotel/h1", "hotel/h1"]);
    });

    it("a login shared between client accounts links nothing new and takes no page from another client", async () => {
      const shared = { id: "fb-shared", name: "Agency Person", email: null };
      // the hotel also holds a page of another client, so it counts as an "agency" itself
      meta.store.docs.find((d) => d.ndid === "hotel")!.pages.push(page("p9", OTHER));
      meta.store.docs.find((d) => d.ndid === "hotel")!.accountId = shared.id;
      const result = await meta.port.saveSignIn(OTHER, {
        account: shared,
        userToken: "shared-token",
        pages: [graphPage("p1"), graphPage("p7"), graphPage("p9")],
      });
      assert.deepEqual(result.linked.map((p) => p.pageId), ["p9"]); // already its own
      assert.deepEqual(result.unlinked.map((p) => p.pageId), ["p7"]);
      assert.deepEqual([...new Set(linksOf(meta.store, "p1"))], ["hotel/h1"]);
    });
  });

  describe("Exotel", () => {
    beforeEach(() => {
      records.exotelKeys.set("hotel", { apiKey: "x" });
      records.flag(HOTEL, { exotel: true });
      records.flag(HOTEL_2ND, { exotel: true });
    });

    it("is connected only with keys and the property's flag", async () => {
      assert.equal((await status.forProperty("hotel", "h1")).apps.exotel.connected, true);
      records.exotelKeys.clear();
      assert.equal((await status.forProperty("hotel", "h1")).apps.exotel.connected, false);
    });

    it("keeps the keys while another property uses them, deletes them with the last one", async () => {
      const first = await disconnects.disconnect(HOTEL, "exotel", by);
      assert.match(first.message, /keys stay/);
      assert.equal(records.exotelKeys.has("hotel"), true);
      await disconnects.disconnect(HOTEL_2ND, "exotel", by);
      assert.equal(records.exotelKeys.has("hotel"), false);
      assert.equal((await status.forProperty("hotel", "h2")).apps.exotel.connected, false);
    });
  });

  it("Gmail and Google Analytics disconnects stop the app, not just the flag", async () => {
    records.gmail.push({ ndid: "hotel", hid: "h1", email: "frontdesk@hotel.test", status: "connected" });
    records.analytics.push({ hid: "h1", email: "a@hotel.test", propertyId: "123" });
    records.flag(HOTEL, { gmail: true, google_analytics: true });
    assert.equal((await disconnects.disconnect(HOTEL, "gmail", by)).changed, true);
    assert.equal((await disconnects.disconnect(HOTEL, "google_analytics", by)).changed, true);
    const apps = (await status.forProperty("hotel", "h1")).apps;
    assert.equal(apps.gmail.connected, false);
    assert.equal(apps.google_analytics.connected, false);
    assert.equal((await disconnects.disconnect(HOTEL, "gmail", by)).changed, false);
  });

  describe("WhatsApp (gian's steps)", () => {
    it("Cloud API number: deregistered, the WABA unsubscribed, marked disconnected", async () => {
      records.addWhatsApp({ ...HOTEL, phoneNumberId: "ph1", wabaId: "w1" });
      const result = await disconnects.disconnect(HOTEL, "whatsapp", { source: "admin", email: "staff@eazotel.test" });
      assert.deepEqual(whatsApp.calls, ["deregister:ph1", "unsubscribe:w1"]);
      assert.equal(result.finishInApp, false);
      assert.equal(records.whatsapp[0]!.isConnected, false);
      assert.deepEqual(records.whatsapp[0]!.disconnection, { source: "admin", by: "staff@eazotel.test" });
    });

    it("coexistence number: never deregistered, the business finishes in the app", async () => {
      records.addWhatsApp({ ...HOTEL, phoneNumberId: "ph1", wabaId: "w1", onboardingType: "coexistence" });
      const result = await disconnects.disconnect(HOTEL, "whatsapp", by);
      assert.deepEqual(whatsApp.calls, ["unsubscribe:w1"]);
      assert.equal(result.finishInApp, true);
    });

    it("a WABA another property still uses stays subscribed", async () => {
      records.addWhatsApp({ ...HOTEL, phoneNumberId: "ph1", wabaId: "w1" });
      records.addWhatsApp({ ...HOTEL_2ND, phoneNumberId: "ph2", wabaId: "w1" });
      await disconnects.disconnect(HOTEL, "whatsapp", by);
      assert.deepEqual(whatsApp.calls, ["deregister:ph1"]);
    });

    it("Meta refusing gives the claim back and changes nothing; already gone counts as done", async () => {
      records.addWhatsApp({ ...HOTEL, phoneNumberId: "ph1", wabaId: "w1" });
      whatsApp.fail = new WhatsAppBusinessError(400, 10, null, "Permission denied");
      await assert.rejects(disconnects.disconnect(HOTEL, "whatsapp", by), (e: AppError) => e.code === "WHATSAPP_DISCONNECT_FAILED");
      assert.equal(records.whatsapp[0]!.isConnected, true);
      assert.equal(records.whatsapp[0]!.connectionStatus, "connected");

      whatsApp.fail = new WhatsAppBusinessError(404, null, null, "Not found");
      assert.equal((await disconnects.disconnect(HOTEL, "whatsapp", by)).changed, true);
    });

    it("without the system user token it answers 503", async () => {
      const off = new IntegrationDisconnectService(records, meta.port, null, logger);
      await assert.rejects(off.disconnect(HOTEL, "whatsapp", by), (e: AppError) => e.status === 503);
    });
  });
});

describe("ExotelKeyCipher", () => {
  const secret = "0123456789abcdef0123456789abcdef";

  it("opens keys gian encrypted (its exact code) and gian's format round-trips", () => {
    // gian's utils/crypto.ts encrypt
    const iv = randomBytes(16);
    const cipher = createCipheriv("aes-256-cbc", Buffer.from(secret, "utf8"), iv);
    let encrypted = cipher.update("api-key-1234567890-long-enough-for-two-blocks", "utf8", "base64");
    encrypted += cipher.final("base64");
    const box = new ExotelKeyCipher(secret);
    assert.equal(box.decrypt(`${iv.toString("base64")}:${encrypted}`), "api-key-1234567890-long-enough-for-two-blocks");
    assert.equal(box.decrypt(box.encrypt("sid")), "sid");
    assert.match(box.encrypt("sid"), /^[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
  });
});

describe("MetaWebhookService (relay to gian)", () => {
  const settings = { appSecret: "app-secret", verifyToken: "verify-me", forwardUrl: "https://gian.test/api/v1/webhook" };
  const body = Buffer.from(JSON.stringify({ object: "page", entry: [{ id: "p1" }] }));
  const sign = (b: Buffer) => `sha256=${createHmac("sha256", settings.appSecret).update(b).digest("hex")}`;

  it("answers Meta's challenge only with the right verify token", () => {
    const service = new MetaWebhookService(settings, logger);
    assert.equal(service.verify({ "hub.mode": "subscribe", "hub.verify_token": "verify-me", "hub.challenge": "42" }), "42");
    assert.throws(() => service.verify({ "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "42" }));
  });

  it("passes the exact bytes and signature on, refuses unsigned calls, asks Meta to retry when gian fails", async () => {
    const sent: { url: string; init: RequestInit }[] = [];
    let ok = true;
    const service = new MetaWebhookService(settings, logger, async (url, init) => {
      sent.push({ url, init });
      return { ok, status: ok ? 200 : 500 };
    });
    assert.equal(await service.relay(body, sign(body)), true);
    assert.equal(sent[0]!.url, settings.forwardUrl);
    assert.deepEqual(Buffer.from(sent[0]!.init.body as Uint8Array), body);
    assert.equal((sent[0]!.init.headers as Record<string, string>)["x-hub-signature-256"], sign(body));

    await assert.rejects(service.relay(body, "sha256=00"), (e: AppError) => e.status === 401);
    await assert.rejects(service.relay(Buffer.from("{}"), sign(body)), (e: AppError) => e.status === 401);
    ok = false;
    assert.equal(await service.relay(body, sign(body)), false);
  });
});

describe("MetaConnectService (sign-in here)", () => {
  class FakeLogin implements MetaLogin {
    authUrl(redirectUri: string, state: string) {
      return `https://facebook.test/dialog?redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;
    }
    async exchangeCode() {
      return "long-token";
    }
    async me() {
      return { id: "fb-1", name: "Owner", email: null };
    }
    async grantedPageIds() {
      return ["p7"];
    }
    async pages(): Promise<GraphPage[]> {
      return [graphPage("p7")];
    }
    async unsubscribeLeadgen() {
      return { ok: true };
    }
  }
  const settings = {
    redirectUri: "https://api.test/api/v1/meta/oauth/callback",
    dashboardUrl: "https://dashboard.test/",
    stateSecret: "a-very-long-random-state-secret-for-tests",
  };

  it("signs the property into the state and saves the sign-in on the way back", async () => {
    const meta = TestMetaPages.create();
    const records = new InMemoryIntegrationRecords();
    records.flag(HOTEL, { meta: false });
    const service = new MetaConnectService(new FakeLogin(), meta.port as MetaPagesPort, records, settings, logger);
    const url = new URL(await service.start(HOTEL, "owner@hotel.test"));
    const state = url.searchParams.get("state")!;

    const back = await service.callback({ code: "c", state });
    assert.equal(back, "https://dashboard.test/dashboard/client/h1/integration/meta-lead-ads?meta=connected&linked=1&kept=0&unlinked=0");
    assert.deepEqual(linksOf(meta.store, "p7"), ["hotel/h1"]);
    assert.equal(records.flags.get("hotel/h1")?.meta, true);

    assert.match(await service.callback({ error: "access_denied", state }), /meta=cancelled/);
    assert.match(await service.callback({ code: "c", state: `${state}x` }), /^https:\/\/dashboard\.test\/\?meta=expired$/);
  });
});

describe("What the Meta sign-in asks for", () => {
  const app = { appId: "1", appSecret: "s", version: "v24.0" };
  const settings = { redirectUri: "https://api.test/cb", dashboardUrl: "https://d.test", stateSecret: "a-very-long-random-state-secret-for-tests" };
  const scopesFor = async (reviewNdids: string[]) => {
    const service = new MetaConnectService(new MetaOAuthClient(app), TestMetaPages.create().port as MetaPagesPort, new InMemoryIntegrationRecords(), { ...settings, reviewNdids }, logger);
    return new URL(await service.start(HOTEL, "owner@hotel.test")).searchParams.get("scope")!.split(",");
  };

  it("asks every hotel for messages, and only review accounts for permissions Meta hasn't approved", async () => {
    const normal = await scopesFor(["someone-else"]);
    assert.ok(normal.includes("pages_messaging"));
    assert.ok(!normal.includes("read_insights"));
    for (const accounts of [[HOTEL.ndid], ["*"]]) {
      const review = await scopesFor(accounts);
      for (const scope of ["read_insights", "instagram_manage_insights", "business_management"]) assert.ok(review.includes(scope));
    }
  });
});

describe("Subscribing a page to lead forms", () => {
  const run = async (apps: unknown[]) => {
    const calls: { method: string; body: unknown }[] = [];
    const real = globalThis.fetch;
    globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
      calls.push({ method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify(init.method === "POST" ? { success: true } : { data: apps }));
    }) as typeof fetch;
    try {
      return { result: await new MetaGraphClient("1").subscribeLeadgen("p1", "t"), posts: calls.filter((c) => c.method === "POST") };
    } finally {
      globalThis.fetch = real;
    }
  };

  it("keeps the Instagram DM fields gian added, and ignores other apps' fields", async () => {
    const { result, posts } = await run([{ id: "1", subscribed_fields: ["messages"] }, { id: "2", subscribed_fields: ["leadgen", "feed"] }]);
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(posts.map((p) => p.body), [{ subscribed_fields: "messages,leadgen" }]);
  });
  it("writes nothing when lead forms are already on", async () => {
    const { result, posts } = await run([{ id: "1", subscribed_fields: ["leadgen", "messages"] }]);
    assert.deepEqual([result.ok, posts.length], [true, 0]);
  });
  it("a page with no subscription yet gets lead forms", async () => {
    assert.deepEqual((await run([])).posts.map((p) => p.body), [{ subscribed_fields: "leadgen" }]);
  });
});

describe("OTPless connect (was nexon /otp/connect)", () => {
  const make = async () => {
    const { IntegrationsService } = await import("../services/integrations.service.js");
    const records = new InMemoryIntegrationRecords();
    const service = new IntegrationsService(
      {} as never,
      {} as never,
      records,
      async () => ["h1", "h2"],
      null,
      null,
      { whatsappDisconnect: false, exotelKeys: false, metaSignIn: false, metaUnsubscribe: false },
    );
    return { service, records };
  };
  const auth = (isAdmin: boolean) => ({ ndid: "hotel", email: "o@h.test", isAdmin, canOpenProperty: () => true }) as never;

  it("saves the keys for the account and answers no secret", async () => {
    const { service, records } = await make();
    const out = await service.hotelConnectOtpLess(auth(true), { clientId: "cid", clientSecret: "sec" }, "h2");
    assert.deepEqual(out, { app: "otpless", connected: true, hid: "h2" });
    assert.deepEqual(records.otpLess.get("hotel"), { clientId: "cid", clientSecret: "sec" });
    assert.equal(JSON.stringify(out).includes("sec"), false);
  });

  it("is for the owner or an admin only", async () => {
    const { service } = await make();
    await assert.rejects(service.hotelConnectOtpLess(auth(false), { clientId: "c", clientSecret: "s" }), /owner or an admin/);
  });

  it("refuses a property outside the account", async () => {
    const { service } = await make();
    await assert.rejects(service.hotelConnectOtpLess(auth(true), { clientId: "c", clientSecret: "s" }, "x9"), /not found/);
  });
});
