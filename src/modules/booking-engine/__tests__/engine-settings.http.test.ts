import assert from "node:assert/strict";
import { DevLogMailer } from "../../../integrations/mail/mailer.js";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import type { Mailer } from "../../../integrations/mail/mailer.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import { FakeGoogle, InMemoryCredentials, InMemoryRefreshTokens, InMemoryUsers, testConfig } from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import { BookingEngineModule } from "../booking-engine.module.js";
import { EngineSettingsRules } from "../domain/engine-settings.js";
import type { HotelSetup } from "../domain/nexon-hotel.js";
import type { EngineSettingsStore, StoredEngineSettings } from "../repositories/engine-settings.repository.js";
import type { EngineStore, StoredCode } from "../repositories/engine-store.repository.js";
import type { HotelStore } from "../repositories/hotel.repository.js";
import type { OwnEngineSettings } from "../types/engine-settings.types.js";

// The hotel dashboard's booking engine settings over HTTP: who may read and who may change them.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

class MemorySettings implements EngineSettingsStore {
  own_: StoredEngineSettings | null = null;
  nexon: Record<string, unknown> = {};
  async own() {
    return this.own_;
  }
  async saveOwn(_n: string, _h: string, fields: Partial<OwnEngineSettings>, by: StoredEngineSettings["updatedBy"], at: Date) {
    this.own_ = { settings: { ...this.own_?.settings, ...fields }, updatedAt: at, updatedBy: by };
  }
  async saveNexon(_n: string, hid: string, fields: Record<string, unknown>) {
    if (hid !== "11111111") return false;
    Object.assign(this.nexon, fields);
    return true;
  }
  async touch() {}
}

/** Only the code part of the engine store: what the payment keys need. */
class MemoryCodes {
  codes = new Map<string, StoredCode>();
  async code(key: string) {
    return this.codes.get(key) ?? null;
  }
  async saveCode(c: StoredCode) {
    this.codes.set(c.key, { ...c });
  }
  async codeAttempt(key: string) {
    const c = this.codes.get(key);
    if (c) c.attempts += 1;
  }
  async dropCode(key: string) {
    this.codes.delete(key);
  }
  async ensureIndexes() {}
}

class MemoryHotels implements HotelStore {
  constructor(private readonly settings: MemorySettings) {}
  async setup(ndid: string, hid: string): Promise<HotelSetup | null> {
    if (ndid !== "lake" || hid !== "11111111") return null;
    return {
      ndid,
      hid,
      details: {
        HotelName: "Lake House",
        addTax: true,
        Gateway: {
          Type: "Razorpay",
          API_KEY: (this.settings.nexon["Gateway.API_KEY"] as string) ?? "rzp_live_abc",
          SECRET_KEY: (this.settings.nexon["Gateway.SECRET_KEY"] as string) ?? "topsecretvalue123",
        },
      },
      profile: null,
      engine: EngineSettingsRules.withDefaults(this.settings.own_?.settings),
      engineUpdatedAt: this.settings.own_?.updatedAt ?? null,
      engineUpdatedBy: this.settings.own_?.updatedBy ?? null,
    };
  }
  async search() {
    return [];
  }
  async directory() {
    return [];
  }
  async listings() {
    return [];
  }
  async rooms() {
    return [];
  }
  async takeRooms() {
    return true;
  }
  async giveRooms() {}
}

describe("/api/v1/booking-engine/settings over HTTP", () => {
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
  const settings = new MemorySettings();
  const codes = new MemoryCodes();
  const sent: { to: string; subject: string; text: string }[] = [];
  let clock = new Date("2026-12-09T10:00:00Z");
  const engine = new BookingEngineModule({
    logger,
    mailer: { delivers: true, send: async (m: { to: string; subject: string; text: string }) => void sent.push(m) } as unknown as Mailer,
    roomDisplays: async () => [],
    publicUrl: (l) => l,
    auth: auth.authenticate,
    overrides: { hotels: new MemoryHotels(settings), settings, store: codes as unknown as EngineStore, now: () => clock },
  });
  const server = new App({ config: config.app, logger, modules: [auth, engine] }).express.listen(0);
  let base = "";
  const tokens: Record<string, string> = {};
  users.add({ email: "owner@lake.test", ndid: "lake", isAdmin: true });
  // a team member with the website only, and one with the booking engine, on the property
  users.add({ email: "web@lake.test", ndid: "lake", isAdmin: false, role: "user", scopes: [], locations: [{ hid: "11111111", scopes: ["cms"] }] });
  users.add({ email: "be@lake.test", ndid: "lake", isAdmin: false, role: "user", scopes: [], locations: [{ hid: "11111111", scopes: ["bookingEngine"] }] });

  const call = async (who: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { "content-type": "application/json", authorization: `Bearer ${tokens[who]}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: await json(res) };
  };

  before(async () => {
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    for (const who of ["owner", "web", "be"]) tokens[who] = await legacy.sign(`${who}@lake.test`);
  });
  after(() => server.close());

  it("needs a sign-in", async () => {
    const res = await fetch(`${base}/booking-engine/settings?hid=11111111`);
    assert.equal(res.status, 401);
  });

  it("anyone on the property reads them; the secret never leaves", async () => {
    const r = await call("web", "GET", "/booking-engine/settings?hid=11111111");
    assert.equal(r.status, 200);
    assert.equal(r.body.data.name, "Lake House");
    assert.equal(r.body.data.hasRazorpaySecret, true);
    assert.doesNotMatch(JSON.stringify(r.body), /topsecretvalue123/);
    assert.equal((await call("web", "GET", "/booking-engine/settings?hid=22222222")).status, 403);
  });

  it("changing them needs Booking engine access", async () => {
    const r = await call("web", "PATCH", "/booking-engine/settings", { hid: "11111111", taxRate: 12 });
    assert.equal(r.status, 403);
    assert.equal(settings.own_, null);
    const ok = await call("be", "PATCH", "/booking-engine/settings", { hid: "11111111", taxRate: 12, payAtHotel: true });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.data.taxRate, 12);
    assert.equal(ok.body.data.updatedBy, "be@lake.test");
    assert.equal(settings.nexon.isPayatHotel, true);
  });

  it("refuses unknown fields and bad values", async () => {
    assert.equal((await call("owner", "PATCH", "/booking-engine/settings", { hid: "11111111", Gateway: {} })).status, 400);
    assert.equal((await call("owner", "PATCH", "/booking-engine/settings", { hid: "11111111", checkInTime: "2pm" })).status, 400);
    const bad = await call("owner", "PATCH", "/booking-engine/settings", { hid: "11111111", mapEmbedUrl: "https://example.com/x" });
    assert.equal(bad.status, 422);
    assert.equal(bad.body.error.code, "INVALID_SETTINGS");
  });

  describe("Razorpay keys behind an email code", () => {
    const lastCode = (to: string) => {
      const m = [...sent].reverse().find((x) => x.to === to);
      return m?.text.match(/is (\d{6})\./)?.[1] ?? "";
    };
    const later = (seconds: number) => {
      clock = new Date(clock.getTime() + seconds * 1000);
    };

    it("settings can't change the keys without a code", async () => {
      const r = await call("owner", "PATCH", "/booking-engine/settings", { hid: "11111111", razorpayKeyId: "rzp_live_other" });
      assert.equal(r.status, 422);
      assert.match(r.body.error.message, /Payment Gateway/);
      const secret = await call("owner", "PATCH", "/booking-engine/settings", { hid: "11111111", razorpayKeySecret: "abcdefghijklmnop1234" });
      assert.equal(secret.status, 422);
      // the same Key ID sent back unchanged is fine
      assert.equal((await call("owner", "PATCH", "/booking-engine/settings", { hid: "11111111", razorpayKeyId: "rzp_live_abc" })).status, 200);
    });

    it("needs Booking engine access", async () => {
      assert.equal((await call("web", "POST", "/booking-engine/payment-keys/code", { hid: "11111111", purpose: "view" })).status, 403);
    });

    it("view: the code goes to the person signed in, and shows the secret once", async () => {
      const sentNow = await call("be", "POST", "/booking-engine/payment-keys/code", { hid: "11111111", purpose: "view" });
      assert.equal(sentNow.status, 200);
      assert.match(sentNow.body.data.sentTo, /^be••@lake\.test$/);
      assert.equal(sent.at(-1)!.to, "be@lake.test");
      assert.doesNotMatch(sent.at(-1)!.text, /topsecretvalue123/);
      // another code within 30 s is refused
      assert.equal((await call("be", "POST", "/booking-engine/payment-keys/code", { hid: "11111111", purpose: "view" })).status, 429);
      // someone else's code doesn't work for this login
      assert.equal((await call("owner", "POST", "/booking-engine/payment-keys/reveal", { hid: "11111111", code: lastCode("be@lake.test") })).status, 409);
      const wrong = await call("be", "POST", "/booking-engine/payment-keys/reveal", { hid: "11111111", code: "000000" === lastCode("be@lake.test") ? "111111" : "000000" });
      assert.equal(wrong.status, 401);
      const ok = await call("be", "POST", "/booking-engine/payment-keys/reveal", { hid: "11111111", code: lastCode("be@lake.test") });
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.body.data, { keyId: "rzp_live_abc", keySecret: "topsecretvalue123" });
      // used once
      assert.equal((await call("be", "POST", "/booking-engine/payment-keys/reveal", { hid: "11111111", code: lastCode("be@lake.test") })).status, 409);
    });

    it("a view code can't change the keys, and an old code expires", async () => {
      later(60);
      await call("owner", "POST", "/booking-engine/payment-keys/code", { hid: "11111111", purpose: "view" });
      const viewCode = lastCode("owner@lake.test");
      const r = await call("owner", "PUT", "/booking-engine/payment-keys", { hid: "11111111", code: viewCode, keyId: "rzp_live_new1", keySecret: "newsecretvalue12345" });
      assert.equal(r.status, 409);
      later(11 * 60);
      assert.equal((await call("owner", "POST", "/booking-engine/payment-keys/reveal", { hid: "11111111", code: viewCode })).status, 401);
    });

    it("change: replaces both keys with the change code", async () => {
      later(60);
      assert.equal((await call("owner", "POST", "/booking-engine/payment-keys/code", { hid: "11111111", purpose: "change" })).status, 200);
      const code = lastCode("owner@lake.test");
      const bad = await call("owner", "PUT", "/booking-engine/payment-keys", { hid: "11111111", code, keyId: "pk_live_x", keySecret: "newsecretvalue12345" });
      assert.equal(bad.status, 422);
      const ok = await call("owner", "PUT", "/booking-engine/payment-keys", { hid: "11111111", code, keyId: "rzp_live_new1", keySecret: "newsecretvalue12345" });
      assert.equal(ok.status, 200);
      assert.equal(ok.body.data.razorpayKeyId, "rzp_live_new1");
      assert.doesNotMatch(JSON.stringify(ok.body), /newsecretvalue12345/);
      assert.equal(settings.nexon["Gateway.API_KEY"], "rzp_live_new1");
      assert.equal(settings.nexon["Gateway.SECRET_KEY"], "newsecretvalue12345");
    });
  });
});
