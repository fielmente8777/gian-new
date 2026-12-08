import assert from "node:assert/strict";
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

class MemoryHotels implements HotelStore {
  constructor(private readonly settings: MemorySettings) {}
  async setup(ndid: string, hid: string): Promise<HotelSetup | null> {
    if (ndid !== "lake" || hid !== "11111111") return null;
    return {
      ndid,
      hid,
      details: { HotelName: "Lake House", addTax: true, Gateway: { Type: "Razorpay", API_KEY: "rzp_live_abc", SECRET_KEY: "topsecretvalue123" } },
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
    overrides: { credentials: new InMemoryCredentials(), refreshTokens: new InMemoryRefreshTokens(), google: new FakeGoogle() },
  });
  const settings = new MemorySettings();
  const engine = new BookingEngineModule({
    logger,
    mailer: { delivers: false, send: async () => {} } as unknown as Mailer,
    roomDisplays: async () => [],
    publicUrl: (l) => l,
    auth: auth.authenticate,
    overrides: { hotels: new MemoryHotels(settings), settings },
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
});
