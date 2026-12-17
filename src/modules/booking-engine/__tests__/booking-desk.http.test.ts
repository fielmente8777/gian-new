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
import mongoose from "mongoose";

import type { BookingFilter, DeskLead, DeskRoom, DeskStore, PackageKind } from "../repositories/desk.repository.js";
import type { BookingStore } from "../repositories/booking.repository.js";
import type { EngineSettingsStore } from "../repositories/engine-settings.repository.js";
import type { HotelStore } from "../repositories/hotel.repository.js";
import type { PaymentsLedger } from "../services/hotel-payments.js";

// The hotel dashboard's booking desk over HTTP: prices, inventory, packages, bookings, payments.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => (res.status === 204 ? null : res.json());
type Doc = Record<string, unknown>;

class MemoryDesk implements DeskStore {
  rooms_: DeskRoom[] = [];
  bookings_: Doc[] = [];
  packs: Record<PackageKind, Doc[]> = { meal: [], holiday: [] };
  lastFilter: BookingFilter | null = null;
  private idField = (k: PackageKind) => (k === "meal" ? "planId" : "packageId");

  reset() {
    this.rooms_ = [
      { _id: 1, roomType: "1", roomName: "Deluxe", noOfRooms: 5, price: 3000, isWeekendFormat: false, changedPrice: { "2026-12-20": 3500 }, inventoryStatus: { "2026-12-18": 2 } },
      { _id: 2, roomType: "2", roomName: "Suite", noOfRooms: 2, price: 6000, isWeekendFormat: true, changedPrice: { weekday: "6000", weekend: "8000" }, inventoryStatus: {} },
    ];
  }
  async rooms() {
    return this.rooms_;
  }
  async setPrices(_n: string, _h: string, slot: string, prices: Record<string, number>, drop: boolean) {
    const room = this.rooms_.find((r) => r.roomType === slot);
    if (!room) return false;
    room.changedPrice = { ...room.changedPrice, ...prices };
    if (drop) room.isWeekendFormat = false;
    return true;
  }
  async setInventory(_n: string, _h: string, slot: string, left: Record<string, number>) {
    const room = this.rooms_.find((r) => r.roomType === slot);
    if (!room) return false;
    room.inventoryStatus = { ...room.inventoryStatus, ...left };
    return true;
  }
  async bookings(_n: string, _h: string, f: BookingFilter) {
    this.lastFilter = f;
    const items = this.bookings_.filter((b) => !f.statuses || f.statuses.includes(String((b.payment as Doc).Status)));
    return { items: items.slice(f.skip, f.skip + f.limit), total: items.length };
  }
  async booking(_n: string, _h: string, ref: string) {
    return this.bookings_.find((b) => b.bookingId === ref) ?? null;
  }
  async packages(kind: PackageKind) {
    return this.packs[kind];
  }
  async package(kind: PackageKind, _n: string, _h: string, id: string) {
    return this.packs[kind].find((p) => p[this.idField(kind)] === id) ?? null;
  }
  async packageIdsLike(kind: PackageKind, prefix: string) {
    return this.packs[kind].map((p) => String(p[this.idField(kind)])).filter((id) => id.startsWith(prefix));
  }
  async insertPackage(kind: PackageKind, doc: Doc) {
    this.packs[kind].push({ ...doc });
  }
  async updatePackage(kind: PackageKind, _n: string, _h: string, id: string, set: Doc) {
    const p = this.packs[kind].find((x) => x[this.idField(kind)] === id);
    if (!p) return false;
    Object.assign(p, set);
    return true;
  }
  async deletePackage(kind: PackageKind, _n: string, _h: string, id: string) {
    const before = this.packs[kind].length;
    this.packs[kind] = this.packs[kind].filter((x) => x[this.idField(kind)] !== id);
    return this.packs[kind].length < before;
  }
  leads: (DeskLead & Doc)[] = [];
  inserted: Doc[] = [];
  async lead(_n: string, _h: string, by: { leadId?: string; guestId?: string }) {
    return this.leads.find((l) => (by.leadId ? String(l._id) === by.leadId : l.guest_id === by.guestId)) ?? null;
  }
  async updateLead(_n: string, _h: string, id: mongoose.Types.ObjectId, set: Doc) {
    const lead = this.leads.find((l) => String(l._id) === String(id));
    if (lead) Object.assign(lead, set);
  }
  async insertBooking(doc: Doc) {
    this.inserted.push(doc);
  }
}

class Hotels implements HotelStore {
  keys = true;
  async setup(ndid: string, hid: string): Promise<HotelSetup | null> {
    if (ndid !== "lake" || hid !== "11111111") return null;
    return {
      ndid,
      hid,
      details: { HotelName: "Lake House", Gateway: this.keys ? { Type: "Razorpay", API_KEY: "rzp_live_abc", SECRET_KEY: "topsecretvalue123" } : undefined },
      profile: null,
      engine: EngineSettingsRules.withDefaults(undefined),
      engineUpdatedAt: null,
      engineUpdatedBy: null,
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
  stockLeft = true;
  taken: { slot: string; nights: string[]; qty: number }[] = [];
  async takeRooms(_n: string, _h: string, slot: string, nights: string[], qty: number) {
    this.taken.push({ slot, nights, qty });
    return this.stockLeft;
  }
  async giveRooms() {}
}

class Ledger implements PaymentsLedger {
  calls: string[] = [];
  async payments(keys: { keyId: string }, skip: number, count: number) {
    this.calls.push(`${keys.keyId}:${skip}:${count}`);
    return { count: 1, items: [{ id: "pay_ABC123456", amount: 944000 }] };
  }
  async find(_k: unknown, id: string) {
    return id === "pay_ABC123456" ? { id, amount: 944000 } : null;
  }
}

describe("/api/v1/booking-desk over HTTP", () => {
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
  const desk = new MemoryDesk();
  const hotels = new Hotels();
  const ledger = new Ledger();
  const settings = { own: async () => null, saveOwn: async () => {}, saveNexon: async () => true, touch: async () => {} } as unknown as EngineSettingsStore;
  // 17 Dec 2026, 10:00 in India
  const now = new Date("2026-12-17T04:30:00Z");
  let refs = 0;
  const engine = new BookingEngineModule({
    logger,
    mailer: { delivers: true, send: async () => {} } as unknown as Mailer,
    roomDisplays: async () => [],
    publicUrl: (l) => l,
    auth: auth.authenticate,
    overrides: { hotels, settings, desk, ledger, now: () => now, bookings: { nextRef: async () => `B20261217${String(++refs).padStart(5, "0")}` } as unknown as BookingStore },
  });
  const server = new App({ config: config.app, logger, modules: [auth, engine] }).express.listen(0);
  let base = "";
  const tokens: Record<string, string> = {};
  users.add({ email: "owner@lake.test", ndid: "lake", isAdmin: true });
  // an owner whose scope lacks the booking keys (14 live owners): nexon never checked them
  users.add({ email: "bare@lake.test", ndid: "lake", isAdmin: true, scopes: [] });
  users.add({ email: "web@lake.test", ndid: "lake", isAdmin: false, role: "user", scopes: [], locations: [{ hid: "11111111", scopes: ["cms"] }] });
  users.add({ email: "fd@lake.test", ndid: "lake", isAdmin: false, role: "user", scopes: [], locations: [{ hid: "11111111", scopes: ["frontDesk"] }] });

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
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/booking-desk`;
    for (const who of ["owner", "web", "fd", "bare"]) tokens[who] = await legacy.sign(`${who}@lake.test`);
  });
  after(() => server.close());

  it("needs a sign-in and the property", async () => {
    assert.equal((await fetch(`${base}/calendar?hid=11111111`)).status, 401);
    assert.equal((await call("web", "GET", "/calendar?hid=22222222")).status, 403);
  });

  describe("price and inventory calendar", () => {
    before(() => desk.reset());

    it("reads prices and rooms left the way the engine does", async () => {
      const r = await call("web", "GET", "/calendar?hid=11111111&days=7");
      assert.equal(r.status, 200);
      assert.equal(r.body.data.from, "2026-12-17");
      assert.equal(r.body.data.to, "2026-12-23");
      assert.equal(r.body.data.next, "2026-12-24");
      const [deluxe, suite] = r.body.data.rooms;
      const night = (room: { nights: { date: string; price: number; left: number }[] }, d: string) => room.nights.find((n) => n.date === d)!;
      assert.equal(night(deluxe, "2026-12-17").price, 3000);
      assert.equal(night(deluxe, "2026-12-20").price, 3500);
      assert.equal(night(deluxe, "2026-12-18").left, 2);
      assert.equal(night(deluxe, "2026-12-19").left, 5);
      // 19 Dec 2026 is a Saturday
      assert.equal(night(suite, "2026-12-18").price, 6000);
      assert.equal(night(suite, "2026-12-19").price, 8000);
      assert.equal(suite.weekendFormat, true);
    });

    it("changing prices needs Booking engine access", async () => {
      const r = await call("web", "PATCH", "/prices", { hid: "11111111", changes: [{ slot: "1", values: { "2026-12-24": 4000 } }] });
      assert.equal(r.status, 403);
    });

    it("sets dated and ranged prices; a weekend-format room keeps its other nights", async () => {
      const r = await call("owner", "PATCH", "/prices", {
        hid: "11111111",
        changes: [
          { slot: "1", values: { "2026-12-24": 4000 } },
          // Fridays and Saturdays in the range only
          { slot: "2", range: { from: "2026-12-21", to: "2026-12-27", weekdays: [5, 6], value: 9000 } },
        ],
      });
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.data.changed, [{ slot: "1", nights: 1 }, { slot: "2", nights: 2 }]);
      const suite = desk.rooms_[1]!;
      assert.equal(suite.isWeekendFormat, false);
      assert.equal(suite.changedPrice!["2026-12-25"], 9000);
      assert.equal(suite.changedPrice!["2026-12-26"], 9000);
      // not set: still what weekend format charged
      assert.equal(suite.changedPrice!["2026-12-23"], 6000);
      assert.equal(suite.changedPrice!["2027-01-02"], 8000);
      const cal = await call("owner", "GET", "/calendar?hid=11111111&from=2026-12-24&days=4");
      assert.deepEqual(cal.body.data.rooms[1].nights.map((n: { price: number }) => n.price), [6000, 9000, 9000, 8000]);
    });

    it("the account owner may change prices even without the Booking engine key", async () => {
      const r = await call("bare", "PATCH", "/prices", { hid: "11111111", changes: [{ slot: "1", values: { "2026-12-28": 4100 } }] });
      assert.equal(r.status, 200);
      assert.equal((await call("bare", "GET", "/bookings?hid=11111111")).status, 200);
    });

    it("refuses past dates, unknown room types and bad prices", async () => {
      const past = await call("owner", "PATCH", "/prices", { hid: "11111111", changes: [{ slot: "1", values: { "2026-12-01": 4000 } }] });
      assert.equal(past.status, 422);
      assert.equal(past.body.error.code, "INVALID_CALENDAR");
      const slot = await call("owner", "PATCH", "/prices", { hid: "11111111", changes: [{ slot: "9", values: { "2026-12-24": 4000 } }] });
      assert.equal(slot.status, 404);
      assert.equal(slot.body.error.code, "ROOM_TYPE_NOT_FOUND");
      assert.equal((await call("owner", "PATCH", "/prices", { hid: "11111111", changes: [{ slot: "1", values: { "2026-12-24": 99.5 } }] })).status, 400);
      assert.equal((await call("owner", "PATCH", "/prices", { hid: "11111111", changes: [{ slot: "1" }] })).status, 400);
    });

    it("sets rooms left, never above the room type's total", async () => {
      const over = await call("owner", "PATCH", "/inventory", { hid: "11111111", changes: [{ slot: "2", values: { "2026-12-24": 3 } }] });
      assert.equal(over.status, 422);
      const ok = await call("owner", "PATCH", "/inventory", { hid: "11111111", changes: [{ slot: "2", range: { from: "2026-12-24", to: "2026-12-26", value: 0 } }] });
      assert.equal(ok.status, 200);
      assert.deepEqual(desk.rooms_[1]!.inventoryStatus, { "2026-12-24": 0, "2026-12-25": 0, "2026-12-26": 0 });
    });
  });

  describe("bookings", () => {
    before(() => {
      desk.bookings_ = [
        { bookingId: "B2026121700001", payment: { Status: "SUCCESS" } },
        { bookingId: "B2026121700002", payment: { Status: "PAY_AT_HOTEL" } },
        { bookingId: "B2026121600003", payment: { Status: "Paid" } },
      ];
    });

    it("needs booking engine, reservation desk or front desk access", async () => {
      assert.equal((await call("web", "GET", "/bookings?hid=11111111")).status, 403);
      const r = await call("fd", "GET", "/bookings?hid=11111111&limit=2");
      assert.equal(r.status, 200);
      assert.equal(r.body.data.length, 2);
      assert.deepEqual(r.body.meta, { page: 1, limit: 2, total: 3 });
    });

    it("filters by payment status with every nexon spelling", async () => {
      const r = await call("owner", "GET", "/bookings?hid=11111111&status=paid&from=2026-12-01&to=2026-12-31");
      assert.deepEqual(r.body.data.map((b: Doc) => b.bookingId), ["B2026121700001", "B2026121600003"]);
      assert.deepEqual(desk.lastFilter?.statuses, ["SUCCESS", "Paid"]);
      assert.equal(desk.lastFilter?.from, "2026-12-01");
    });

    it("opens one booking", async () => {
      assert.equal((await call("owner", "GET", "/bookings/B2026121700002?hid=11111111")).body.data.payment.Status, "PAY_AT_HOTEL");
      assert.equal((await call("owner", "GET", "/bookings/B1?hid=11111111")).status, 404);
    });
  });

  describe("a booking the hotel records (New booking, Convert to booking)", () => {
    const body = (over: Doc = {}) => ({
      hid: "11111111",
      guest: { name: "Asha Rao", phone: "+91 98765 43210", email: "asha@example.com", address: "", city: "", country: "" },
      checkIn: "2026-12-24",
      checkOut: "2026-12-27",
      adults: 2,
      room: { slot: "1", qty: 2 },
      price: { principal: 18000, tax: 2160, total: 20160, discount: 0 },
      payment: { status: "ADVANCED", mode: "UPI", amountPaid: 5000 },
      createdVia: "reservation_desk",
      createdByName: "Desk",
      ...over,
    });
    before(() => {
      desk.reset();
      desk.inserted = [];
      hotels.taken = [];
      desk.leads = [{ _id: new mongoose.Types.ObjectId("64b000000000000000000001"), status: "New", created_from: "Website", assignee: "Ravi", guest_id: "G1" }];
    });

    it("saves it in nexon's shape, takes the rooms off the stock and converts the lead", async () => {
      const r = await call("fd", "POST", "/bookings", body({ leadId: "64b000000000000000000001", createdVia: "lead" }));
      assert.equal(r.status, 201);
      assert.match(r.body.data.bookingId, /^B\d{13}$/);
      assert.equal(r.body.data.inventoryShort, false);
      const doc = desk.inserted[0]!;
      assert.deepEqual(doc.Bookings, [{ RoomType: "1", Qty: 2 }]);
      assert.deepEqual(doc.price, { Principal: 18000, Total: 20160, Tax: 2160, amountPay: 5000 });
      assert.equal((doc.payment as Doc).Status, "ADVANCED");
      assert.equal(doc.createdVia, "lead");
      assert.equal((doc.lead as Doc).source, "Website");
      assert.equal(doc.convertedBy, "fd@lake.test");
      assert.deepEqual(hotels.taken[0], { slot: "1", nights: ["2026-12-24", "2026-12-25", "2026-12-26"], qty: 2 });
      assert.equal(desk.leads[0]!.status, "Converted");
      assert.equal(desk.leads[0]!.bookingId, r.body.data.bookingId);
      assert.equal(desk.leads[0]!.convertedBy, "fd@lake.test");
    });

    it("fully paid means the total was received; still saved when the stock is already 0", async () => {
      hotels.stockLeft = false;
      const r = await call("owner", "POST", "/bookings", body({ payment: { status: "SUCCESS", mode: "Cash", amountPaid: 0 } }));
      hotels.stockLeft = true;
      assert.equal(r.status, 201);
      assert.equal(r.body.data.inventoryShort, true);
      assert.equal((desk.inserted.at(-1)!.price as Doc).amountPay, 20160);
    });

    it("can be saved without a room; checks rights, dates and room types", async () => {
      const none = await call("owner", "POST", "/bookings", body({ room: null, price: { principal: 9000, tax: 0, total: 9000, discount: 0 }, payment: { status: "PENDING", mode: "", amountPaid: 0 } }));
      assert.equal(none.status, 201);
      assert.deepEqual(desk.inserted.at(-1)!.Bookings, []);
      assert.equal((await call("web", "POST", "/bookings", body())).status, 403);
      assert.equal((await call("owner", "POST", "/bookings", body({ checkOut: "2026-12-24" }))).status, 400);
      assert.equal((await call("owner", "POST", "/bookings", body({ payment: { status: "ADVANCED", mode: "", amountPaid: 0 } }))).status, 400);
      const slot = await call("owner", "POST", "/bookings", body({ room: { slot: "9", qty: 1 } }));
      assert.equal(slot.status, 404);
    });
  });

  describe("meal plans and holiday packages", () => {
    before(() => desk.reset());
    const meal = { hid: "11111111", name: "Breakfast", price: 350, validFrom: "2026-12-20", validTo: "2027-03-31" };

    it("adds a meal plan in nexon's shape and numbering", async () => {
      const r = await call("owner", "POST", "/meal-plans", meal);
      assert.equal(r.status, 201);
      assert.equal(r.body.data.id, "PLAN2026121700001");
      assert.equal(r.body.data.price, 350);
      const saved = desk.packs.meal[0]!;
      assert.equal(saved.packagePrice, "350");
      assert.equal(saved.planStart, "2026-12-20");
      assert.equal(saved.isPerRoom, false);
      assert.equal(saved.hId, "11111111");
      assert.match(String(saved.planCreatedAt), /^2026-12-17 04:30:00\.000000$/);
      assert.equal((await call("owner", "POST", "/meal-plans", { ...meal, name: "Dinner" })).body.data.id, "PLAN2026121700002");
      assert.equal((await call("web", "GET", "/meal-plans?hid=11111111")).body.data.length, 2);
    });

    it("checks dates and rights", async () => {
      assert.equal((await call("web", "POST", "/meal-plans", meal)).status, 403);
      const bad = await call("owner", "POST", "/meal-plans", { ...meal, validTo: "2026-12-01" });
      assert.equal(bad.status, 422);
      assert.equal(bad.body.error.code, "INVALID_PACKAGE");
    });

    it("adds, changes and deletes a holiday package for one of the room types", async () => {
      const pack = { hid: "11111111", name: "Winter escape", price: 25000, days: 3, nights: 2, roomSlot: "2", validFrom: "2026-12-20", validTo: "2027-02-28" };
      assert.equal((await call("owner", "POST", "/packages", { ...pack, roomSlot: "7" })).status, 422);
      const made = await call("owner", "POST", "/packages", pack);
      assert.equal(made.body.data.id, "ADPACKAGE2026121700001");
      assert.equal(desk.packs.holiday[0]!.NoofNight, "2");
      assert.equal(desk.packs.holiday[0]!.roomTypeProvided, "2");
      const changed = await call("owner", "PUT", `/packages/${made.body.data.id}`, { ...pack, price: 27000 });
      assert.equal(changed.body.data.price, 27000);
      assert.equal((await call("owner", "DELETE", `/packages/${made.body.data.id}?hid=11111111`)).status, 204);
      assert.equal((await call("owner", "DELETE", `/packages/${made.body.data.id}?hid=11111111`)).status, 404);
    });
  });

  describe("Razorpay payments", () => {
    it("lists the hotel's payments with its own keys; never the secret", async () => {
      assert.equal((await call("web", "GET", "/payments?hid=11111111")).status, 403);
      const r = await call("owner", "GET", "/payments?hid=11111111&skip=25&count=10");
      assert.equal(r.status, 200);
      assert.equal(r.body.meta.connected, true);
      assert.equal(r.body.data[0].id, "pay_ABC123456");
      assert.deepEqual(ledger.calls, ["rzp_live_abc:25:10"]);
      assert.doesNotMatch(JSON.stringify(r.body), /topsecretvalue123/);
    });

    it("finds one payment; an unknown id is a gateway answer", async () => {
      assert.equal((await call("owner", "GET", "/payments/pay_ABC123456?hid=11111111")).body.data.amount, 944000);
      const missing = await call("owner", "GET", "/payments/order_NOPE123456?hid=11111111");
      assert.equal(missing.status, 502);
      assert.equal(missing.body.error.code, "GATEWAY_ERROR");
      assert.equal((await call("owner", "GET", "/payments/abc?hid=11111111")).status, 400);
    });

    it("says not connected when the property has no keys", async () => {
      hotels.keys = false;
      const r = await call("owner", "GET", "/payments?hid=11111111");
      assert.equal(r.body.meta.connected, false);
      assert.deepEqual(r.body.data, []);
      hotels.keys = true;
    });
  });
});
