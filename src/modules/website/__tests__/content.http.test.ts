import assert from "node:assert/strict";
import { DevLogMailer } from "../../../integrations/mail/mailer.js";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import { FakeGoogle, InMemoryCredentials, InMemoryRefreshTokens, InMemoryUsers, testConfig } from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import type { PropertyKey, SiteRef, WebsiteStore } from "../types/website.types.js";
import { WebsiteModule } from "../website.module.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

/** one property's WebsiteData hotel, in memory */
class MemorySite implements WebsiteStore {
  hotel: Record<string, unknown> = { Faq: [{ Question: "Check-in?", Answer: "2 pm" }], TermsConditions: [{ Privacy: "" }, { Cancellation: "" }, { TermsServices: "" }] };
  async site(key: PropertyKey): Promise<SiteRef | null> {
    return key.hid === "11111111" ? { id: "s1", hotel: structuredClone(this.hotel) } : null;
  }
  async replaceList(_s: SiteRef, _h: string, stored: string, current: unknown[] | null, next: unknown[]) {
    if (JSON.stringify(this.hotel[stored] ?? null) !== JSON.stringify(current)) return false;
    this.hotel[stored] = next;
    return true;
  }
  async setFields(_s: SiteRef, _h: string, fields: Record<string, unknown>) {
    for (const [path, value] of Object.entries(fields)) {
      const parts = path.split(".");
      let at = this.hotel as Record<string, unknown>;
      for (const p of parts.slice(0, -1)) at = (at[p] ??= {}) as Record<string, unknown>;
      at[parts.at(-1)!] = value;
    }
    return true;
  }
  async mirrorToEngine() {}
  async addImages() {
    return true;
  }
  async removeImage() {
    return true;
  }
  async setImages() {
    return true;
  }
  async engineBanner() {
    return null;
  }
  async setEngineBanner() {
    return true;
  }
}

describe("/api/v1/website/content, /policies, /profile over HTTP", () => {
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
    overrides: { credentials: new InMemoryCredentials(), refreshTokens: new InMemoryRefreshTokens(), google: new FakeGoogle() },
  });
  const store = new MemorySite();
  const website = new WebsiteModule({ auth: auth.authenticate, domainOf: async () => "lakegroup", overrides: { store } });
  const server = new App({ config: config.app, logger, modules: [auth, website] }).express.listen(0);
  let base = "";
  let token = "";
  users.add({ email: "owner@lake.test", ndid: "lake", isAdmin: true });

  before(async () => {
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    token = await legacy.sign("owner@lake.test");
  });
  after(() => server.close());

  const call = (method: string, path: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });

  it("adds (201), edits, orders and deletes FAQ items by key", async () => {
    const added = await call("POST", "/website/content/faq", { hid: "11111111", item: { question: "Pets?", answer: "No" } });
    assert.equal(added.status, 201);
    const { data } = await json(added);
    assert.deepEqual(data.items.map((i: { question: string }) => i.question), ["Check-in?", "Pets?"]);

    const [first, second] = data.items;
    const ordered = await call("PUT", "/website/content/faq/order", { hid: "11111111", keys: [second.key, first.key] });
    assert.equal(ordered.status, 200);

    const edited = await call("PUT", `/website/content/faq/${second.key}`, { hid: "11111111", item: { question: "Pets allowed?", answer: "Yes" } });
    assert.equal(edited.status, 200);
    const stale = await call("DELETE", `/website/content/faq/${second.key}?hid=11111111`);
    assert.equal(stale.status, 409);
    assert.equal((await json(stale)).error.code, "CONTENT_CHANGED");

    const list = (await json(await call("GET", "/website/content/faq?hid=11111111"))).data;
    const del = await call("DELETE", `/website/content/faq/${list.items[0].key}?hid=11111111`);
    assert.equal(del.status, 200);
    assert.deepEqual(store.hotel.Faq, [{ Question: "Check-in?", Answer: "2 pm" }]);
  });

  it("checks the section, the key and the item", async () => {
    assert.equal((await call("GET", "/website/content/menu?hid=11111111")).status, 400);
    assert.equal((await call("DELETE", "/website/content/faq/not-a-key?hid=11111111")).status, 400);
    const bad = await call("POST", "/website/content/faq", { hid: "11111111", item: { question: "" } });
    assert.equal(bad.status, 400);
    assert.equal((await fetch(`${base}/website/content/faq?hid=11111111`)).status, 401);
  });

  it("patches one policy and profile fields", async () => {
    const res = await call("PATCH", "/website/policies", { hid: "11111111", privacy: "<p>We keep your data safe</p>" });
    assert.deepEqual((await json(res)).data, { privacy: "<p>We keep your data safe</p>", cancellation: "", terms: "" });
    const profile = await call("PATCH", "/website/profile", { hid: "11111111", social: { facebook: { url: "www.facebook.com/lake", show: true } }, footer: { city: "Nainital" } });
    assert.equal(profile.status, 200);
    const { data } = await json(profile);
    assert.deepEqual(data.social.facebook, { url: "https://www.facebook.com/lake", show: true });
    assert.equal(data.footer.city, "Nainital");
    assert.equal((await call("PATCH", "/website/profile", { hid: "11111111", footer: { email: "nope" } })).status, 400);
    // review fields keep IDs and tokens as typed (a Google Place ID is not a link)
    const ids = await json(await call("PATCH", "/website/profile", { hid: "11111111", reviews: { google: "ChIJ0YrmJnnvvzsRy8wa1IFnSPs" } }));
    assert.equal(ids.data.reviews.google, "ChIJ0YrmJnnvvzsRy8wa1IFnSPs");
  });

  it("public website content: everything in one answer, no sign-in, no edit keys", async () => {
    const res = await fetch(`${base}/public/website-content?id=lake&hid=11111111`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "public, max-age=60");
    const { data } = await json(res);
    assert.deepEqual(Object.keys(data).sort(), ["blogs", "events", "faq", "offers", "photos", "policies", "profile"]);
    assert.deepEqual(data.faq[0], { question: "Check-in?", answer: "2 pm" });
    assert.equal(data.policies.privacy, "<p>We keep your data safe</p>");
    assert.deepEqual(Object.keys(data.photos).sort(), ["categories", "engineBanner", "rooms"]);
    // a property without a website: empty sections, never an error page
    const none = (await json(await fetch(`${base}/public/website-content?id=lake&hid=99999999`))).data;
    assert.deepEqual(none.faq, []);
    assert.equal(none.policies.terms, "");
    assert.equal((await fetch(`${base}/public/website-content?hid=11111111`)).status, 400);
  });
});
