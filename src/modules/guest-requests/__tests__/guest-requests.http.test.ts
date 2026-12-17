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
import { GuestPass } from "../domain/guest-pass.js";
import { GuestRequestsModule } from "../guest-requests.module.js";
import type {
  EmergencyDoc,
  FeedbackDoc,
  FoundBooking,
  GrmSetupDoc,
  GuestRequestDoc,
  GuestRequestsStore,
  RequestFilter,
  RequestStatus,
} from "../types/guest-requests.types.js";

// real accounts use a UUID ndid (36 characters)
const NDID = "e50d8dc6-4cfc-4c87-b6c0-145ccdeb4121";

// GRM over HTTP: the room-QR guest site (guest pass) and the dashboard (hotel sign-in).

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

class MemoryGrm implements GuestRequestsStore {
  requests_: GuestRequestDoc[] = [];
  alerts: EmergencyDoc[] = [];
  // today is 17 Dec 2026, 10:00 in India
  private static stay(id: string, checkIn: string, checkOut: string, rooms: string[], phone: string, extra: Partial<FoundBooking> = {}): FoundBooking {
    return { bookingId: id, checkIn, checkOut, cancelled: false, checkedIn: false, checkedOut: false, roomNumbers: rooms, roomType: "1", guestName: "Asha", phone, ...extra };
  }
  bookings: Record<string, FoundBooking> = {
    B123456789: MemoryGrm.stay("B123456789", "2026-12-16", "2026-12-19", ["101"], "+91 98765 43210"),
    B222222222: MemoryGrm.stay("B222222222", "2026-12-15", "2026-12-20", ["102"], "9000000000"),
    // leaves this morning: in until the hotel's check-out time
    B777777777: MemoryGrm.stay("B777777777", "2026-12-14", "2026-12-17", ["103"], "9333333333"),
    B999999999: MemoryGrm.stay("B999999999", "2027-01-10", "2027-01-12", [], "9444444444"),
    B555555555: MemoryGrm.stay("B555555555", "2026-12-16", "2026-12-18", ["104"], "9555555555", { cancelled: true }),
    // arrives tomorrow, but the hotel already checked them in
    B888888888: MemoryGrm.stay("B888888888", "2026-12-18", "2026-12-20", ["104"], "9666666666", { checkedIn: true }),
  };
  checkout: string | null = null;
  notes: FeedbackDoc[] = [];
  async staysInRoom(ndid: string, hid: string, room: string, day: string) {
    if (!this.mine(ndid, hid)) return [];
    return Object.values(this.bookings).filter((b) => b.roomNumbers.includes(room) && b.checkIn <= day && b.checkOut >= day && !b.cancelled);
  }
  async checkOutTime() {
    return this.checkout;
  }
  async saveFeedback(doc: FeedbackDoc) {
    this.notes = this.notes.filter((n) => !(n.ndid === doc.ndid && n.hid === doc.hid && n.bookingId === doc.bookingId));
    this.notes.push(doc);
  }
  async feedback(ndid: string, hid: string, skip: number, limit: number) {
    const mine = this.notes.filter((n) => n.ndid === ndid && n.hid === hid).reverse();
    const average = mine.length ? mine.reduce((s, n) => s + n.rating, 0) / mine.length : null;
    return { items: mine.slice(skip, skip + limit), total: mine.length, average };
  }
  private mine = (ndid: string, hid: string) => ndid === NDID && hid === "11111111";

  async hotelName(ndid: string, hid: string) {
    return this.mine(ndid, hid) ? "Lake House" : null;
  }
  async findRoom(ndid: string, hid: string, room: string) {
    return this.mine(ndid, hid) && ["101", "102", "103", "104", "105"].includes(room) ? { room, roomType: "Deluxe" } : null;
  }
  async findBooking(ndid: string, hid: string, id: string) {
    return this.mine(ndid, hid) ? (this.bookings[id] ?? null) : null;
  }
  async insertRequest(doc: GuestRequestDoc) {
    this.requests_.push(doc);
  }
  async requests(ndid: string, hid: string, f: RequestFilter) {
    const items = this.requests_
      .filter((r) => r.ndid === ndid && r.hid === hid && (!f.status || r.status === f.status) && (!f.phone || r.guestPhoneNumber === f.phone))
      .reverse();
    return { items: items.slice(f.skip, f.skip + f.limit), total: items.length };
  }
  async openRequests(ndid: string, hid: string, phone: string) {
    return this.requests_.filter((r) => r.ndid === ndid && r.hid === hid && r.guestPhoneNumber === phone && ["Pending", "In Progress"].includes(r.status)).length;
  }
  async setStatus(ndid: string, hid: string, id: string, status: RequestStatus, at: Date) {
    const r = this.requests_.find((x) => x.ndid === ndid && x.hid === hid && x.requestId === id);
    if (!r) return null;
    Object.assign(r, { status, updatedAt: at });
    return r;
  }
  async insertEmergency(doc: EmergencyDoc) {
    this.alerts.push(doc);
  }
  async emergencies(ndid: string, hid: string, limit: number) {
    return this.alerts.filter((a) => a.ndid === ndid && a.hid === hid).reverse().slice(0, limit);
  }
  async summary() {
    return [];
  }
  setups: GrmSetupDoc[] = [];
  async setup(ndid: string, hid: string) {
    return this.setups.find((d) => d.ndid === ndid && d.hid === hid) ?? null;
  }
  async saveSetup(doc: GrmSetupDoc) {
    this.setups = [...this.setups.filter((d) => !(d.ndid === doc.ndid && d.hid === doc.hid)), { ...doc }];
  }
  async lastEmergency(ndid: string, hid: string, phone: string) {
    return this.alerts.filter((a) => a.ndid === ndid && a.hid === hid && a.guestPhoneNumber === phone).at(-1)?.createdAt ?? null;
  }
}

describe("GRM over HTTP", () => {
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
  const store = new MemoryGrm();
  // 17 Dec 2026, 10:00 in India
  let now = new Date("2026-12-17T04:30:00Z");
  const secret = "x".repeat(40);
  const grm = new GuestRequestsModule({ config: { GRM_GUEST_SECRET: secret }, logger, auth: auth.authenticate, overrides: { store, now: () => now } });
  const server = new App({ config: config.app, logger, modules: [auth, grm] }).express.listen(0);
  let base = "";
  const tokens: Record<string, string> = {};
  // an owner whose account predates the GRM key: still has GRM on their own properties
  users.add({ email: "owner@lake.test", ndid: NDID, isAdmin: true, scopes: ["cms"] });
  users.add({ email: "grmkey@lake.test", ndid: NDID, isAdmin: false, role: "user", scopes: [], locations: [{ hid: "11111111", scopes: ["grm"] }] });
  users.add({ email: "desk@lake.test", ndid: NDID, isAdmin: false, role: "user", scopes: [], locations: [{ hid: "11111111", scopes: ["guestRequestManagement"] }] });
  users.add({ email: "web@lake.test", ndid: NDID, isAdmin: false, role: "user", scopes: [], locations: [{ hid: "11111111", scopes: ["cms"] }] });

  const send = async (method: string, path: string, opts: { body?: unknown; pass?: string; who?: string } = {}) => {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (opts.pass) headers["x-guest-pass"] = opts.pass;
    if (opts.who) headers.authorization = `Bearer ${tokens[opts.who]}`;
    const res = await fetch(base + path, { method, headers, ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }) });
    return { status: res.status, body: await json(res), headers: res.headers };
  };
  const login = (reference: string, phone = "+91 98765 43210") =>
    send("POST", "/public/grm/login", { body: { ndid: NDID, hid: "11111111", reference, name: "Asha", phone } });

  before(async () => {
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
    for (const who of ["owner", "desk", "web", "grmkey"]) tokens[who] = await legacy.sign(`${who}@lake.test`);
  });
  after(() => server.close());

  describe("guest login: only for a stay, from check-in until the hotel's check-out time", () => {
    it("logs in with the booking id; the stay and its end are in the answer", async () => {
      const r = await login("b123456789");
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.data.guest, { name: "Asha", room: "101", roomType: "1", bookingId: "B123456789" });
      assert.equal(r.body.data.hotel.name, "Lake House");
      // 19 Dec 11:00 India = 05:30 UTC; the pass lives 3 days more, only for feedback
      assert.deepEqual(r.body.data.stay, { checkIn: "2026-12-16", checkOut: "2026-12-19", checkOutTime: "11:00", endsAt: "2026-12-19T05:30:00.000Z" });
      assert.equal(r.body.data.expiresAt, "2026-12-22T05:30:00.000Z");
      const me = await send("GET", "/public/grm/me", { pass: r.body.data.pass });
      assert.equal(me.body.data.stay.endsAt, "2026-12-19T05:30:00.000Z");
    });

    it("logs in with the room number only with the phone on the stay in that room", async () => {
      const r = await login("101", "98765-43210");
      assert.equal(r.status, 200);
      assert.equal(r.body.data.guest.bookingId, "B123456789");
      assert.equal(r.body.data.guest.roomType, "Deluxe");
      assert.equal((await login("101", "9000000000")).body.error.code, "GUEST_NOT_ON_BOOKING");
      assert.equal((await login("105")).body.error.code, "NO_STAY_IN_ROOM");
      assert.equal((await login("999")).body.error.code, "ROOM_NOT_FOUND");
    });

    it("follows the hotel's own check-out time", async () => {
      store.checkout = "12:30";
      const r = await login("B123456789");
      store.checkout = null;
      assert.equal(r.body.data.stay.endsAt, "2026-12-19T07:00:00.000Z");
    });

    it("refuses future, cancelled and unknown bookings and other hotels; an early check-in opens it", async () => {
      const future = await login("B999999999");
      assert.equal(future.body.error.code, "NOT_STAYING");
      assert.match(future.body.error.message, /2027-01-10/);
      assert.equal((await login("B555555555")).body.error.code, "STAY_ENDED");
      assert.equal((await login("B000000001")).status, 404);
      assert.equal((await login("B888888888")).status, 200);
      const other = await send("POST", "/public/grm/login", { body: { ndid: NDID, hid: "22222222", reference: "101", name: "A", phone: "9876543210" } });
      assert.equal(other.body.error.code, "PROPERTY_NOT_FOUND");
      assert.equal((await login("101", "call me")).status, 400);
    });

    it("answers any website (open CORS)", async () => {
      const r = await fetch(`${base}/public/grm/login`, {
        method: "OPTIONS",
        headers: { origin: "https://grm.example.com", "access-control-request-method": "POST", "access-control-request-headers": "x-guest-pass,content-type" },
      });
      assert.equal(r.headers.get("access-control-allow-origin"), "*");
      assert.match(r.headers.get("access-control-allow-headers") ?? "", /x-guest-pass/);
    });
  });

  describe("guest pass", () => {
    it("is needed and can't be edited", async () => {
      assert.equal((await send("GET", "/public/grm/requests")).body.error.code, "GUEST_SIGNED_OUT");
      const { pass } = (await login("B123456789")).body.data;
      const [payload, sig] = pass.split(".");
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
      const forged = `${Buffer.from(JSON.stringify({ ...claims, bookingId: "B222222222" })).toString("base64url")}.${sig}`;
      assert.equal((await send("GET", "/public/grm/requests", { pass: forged })).status, 401);
      const otherKey = new GuestPass("y".repeat(40)).issue(claims);
      assert.equal((await send("GET", "/public/grm/requests", { pass: otherKey })).status, 401);
    });

    it("ends at the check-out time, follows an extended stay, and ends at once on check-out", async () => {
      const { pass } = (await login("B777777777")).body.data;
      assert.equal((await send("GET", "/public/grm/me", { pass })).status, 200);
      now = new Date("2026-12-17T05:31:00Z"); // 11:01 in India
      const over = await send("GET", "/public/grm/requests", { pass });
      assert.equal(over.status, 401);
      assert.equal(over.body.error.code, "GUEST_STAY_ENDED");
      // the front desk extends the stay by a night: the same pass works again
      store.bookings.B777777777!.checkOut = "2026-12-18";
      const me = await send("GET", "/public/grm/me", { pass });
      assert.equal(me.status, 200);
      assert.equal(me.body.data.stay.endsAt, "2026-12-18T05:30:00.000Z");
      assert.equal(typeof me.body.data.pass, "string", "an extended stay gets a renewed pass");
      assert.equal((await send("GET", "/public/grm/me", { pass: me.body.data.pass })).body.data.pass, null, "nothing new to renew");
      // a long extension (past the pass's 3 feedback days): /me hands out a new pass to the new check-out
      store.bookings.B777777777!.checkOut = "2026-12-25";
      const long = await send("GET", "/public/grm/me", { pass });
      assert.equal(long.body.data.expiresAt, "2026-12-28T05:30:00.000Z");
      now = new Date("2026-12-23T05:30:00Z");
      assert.equal((await send("GET", "/public/grm/me", { pass })).body.error.code, "GUEST_SIGNED_OUT");
      assert.equal((await send("GET", "/public/grm/me", { pass: long.body.data.pass })).status, 200);
      now = new Date("2026-12-17T05:31:00Z");
      store.bookings.B777777777!.checkOut = "2026-12-18";
      // the hotel checks the guest out early
      store.bookings.B777777777!.checkedOut = true;
      assert.equal((await send("POST", "/public/grm/requests", { pass, body: { specialRequest: "x" } })).body.error.code, "GUEST_STAY_ENDED");
      store.bookings.B777777777!.checkedOut = false;
      store.bookings.B777777777!.checkOut = "2026-12-17";
      now = new Date("2026-12-17T04:30:00Z");
    });
  });

  describe("feedback at the end of the stay", () => {
    it("is taken after check-out with the same pass (one per booking), and the hotel sees it", async () => {
      const { pass } = (await login("B777777777")).body.data;
      now = new Date("2026-12-18T09:00:00Z");
      assert.equal((await send("GET", "/public/grm/me", { pass })).body.error.code, "GUEST_STAY_ENDED");
      const sent = await send("POST", "/public/grm/feedback", { pass, body: { rating: 4, comment: " Lovely staff ", suggestion: "" } });
      assert.equal(sent.status, 201);
      await send("POST", "/public/grm/feedback", { pass, body: { rating: 5, comment: "Lovely staff" } });
      assert.equal((await send("POST", "/public/grm/feedback", { pass, body: { rating: 6 } })).status, 400);
      now = new Date("2026-12-21T06:00:00Z"); // past check-out + 3 days
      assert.equal((await send("POST", "/public/grm/feedback", { pass, body: { rating: 3 } })).status, 401);
      now = new Date("2026-12-17T04:30:00Z");
      assert.equal((await send("GET", "/grm/feedback?hid=11111111", { who: "web" })).status, 403);
      const list = await send("GET", "/grm/feedback?hid=11111111", { who: "owner" });
      assert.equal(list.body.data.length, 1);
      assert.equal(list.body.data[0].rating, 5);
      assert.equal(list.body.data[0].comment, "Lovely staff");
      assert.equal(list.body.data[0].roomNumber, "103");
      assert.equal(list.body.meta.average, 5);
    });
  });

  describe("requests", () => {
    let pass = "";
    let otherPass = "";
    before(async () => {
      pass = (await login("101")).body.data.pass;
      otherPass = (await login("102", "9000000000")).body.data.pass;
      assert.ok(pass && otherPass);
    });

    it("saves a guest's request for their room, and lists only their own", async () => {
      const r = await send("POST", "/public/grm/requests", { pass, body: { items: [{ item: "Towels", quantity: 2 }], specialRequest: " extra soft " } });
      assert.equal(r.status, 201);
      assert.equal(r.body.data.status, "Pending");
      assert.equal(r.body.data.roomNumber, "101");
      assert.equal(r.body.data.specialRequest, "extra soft");
      await send("POST", "/public/grm/requests", { pass: otherPass, body: { specialRequest: "Water" } });
      const mine = await send("GET", "/public/grm/requests", { pass });
      assert.equal(mine.body.data.length, 1);
      assert.equal(mine.body.data[0].requestedItems[0].item, "Towels");
    });

    it("refuses an empty request and a flood", async () => {
      assert.equal((await send("POST", "/public/grm/requests", { pass, body: { items: [] } })).body.error.code, "EMPTY_REQUEST");
      for (let i = 0; i < 19; i++) await send("POST", "/public/grm/requests", { pass, body: { specialRequest: `n${i}` } });
      const r = await send("POST", "/public/grm/requests", { pass, body: { specialRequest: "one more" } });
      assert.equal(r.body.error.code, "TOO_MANY_OPEN_REQUESTS");
    });

    it("lets staff with GRM access list and update the property's requests", async () => {
      assert.equal((await send("GET", "/grm/requests?hid=11111111")).status, 401);
      assert.equal((await send("GET", "/grm/requests?hid=11111111", { who: "web" })).status, 403);
      assert.equal((await send("GET", "/grm/requests?hid=22222222", { who: "desk" })).status, 403);
      assert.equal((await send("GET", "/grm/requests?hid=11111111", { who: "grmkey" })).status, 200);
      assert.equal((await send("GET", "/grm/emergencies?hid=11111111", { who: "owner" })).status, 200);
      const list = await send("GET", "/grm/requests?hid=11111111&limit=5", { who: "desk" });
      assert.equal(list.status, 200);
      assert.equal(list.body.data.length, 5);
      assert.deepEqual(list.body.meta, { page: 1, limit: 5, total: 21 });
      const id = list.body.data[0].requestId;
      const done = await send("PATCH", `/grm/requests/${id}`, { who: "owner", body: { hid: "11111111", status: "Completed" } });
      assert.equal(done.body.data?.status, "Completed", JSON.stringify(done.body));
      const completed = await send("GET", "/grm/requests?hid=11111111&status=Completed", { who: "desk" });
      assert.equal(completed.body.meta.total, 1);
      assert.equal((await send("PATCH", "/grm/requests/nope", { who: "desk", body: { hid: "11111111", status: "Completed" } })).status, 404);
      assert.equal((await send("PATCH", `/grm/requests/${id}`, { who: "desk", body: { hid: "11111111", status: "Done" } })).status, 400);
    });
  });

  describe("emergencies", () => {
    it("saves a location link, once a minute, and shows staff", async () => {
      const { pass } = (await login("B222222222")).body.data;
      const r = await send("POST", "/public/grm/emergencies", { pass, body: { latitude: 12.97, longitude: 77.59 } });
      assert.equal(r.status, 201);
      assert.equal(r.body.data.request, "https://www.google.com/maps?q=12.97,77.59");
      assert.equal((await send("POST", "/public/grm/emergencies", { pass, body: { message: "help" } })).body.error.code, "TOO_SOON");
      assert.equal((await send("POST", "/public/grm/emergencies", { pass, body: { latitude: 1 } })).status, 400);
      now = new Date("2026-12-17T04:32:00Z");
      const words = await send("POST", "/public/grm/emergencies", { pass, body: { message: "Smoke in corridor" } });
      assert.equal(words.body.data.request, "Smoke in corridor");
      now = new Date("2026-12-17T04:30:00Z");
      const list = await send("GET", "/grm/emergencies?hid=11111111", { who: "desk" });
      assert.equal(list.body.data.length, 2);
      assert.equal(list.body.data[0].request, "Smoke in corridor");
    });
  });

  describe("configuration: which services the guest site offers", () => {
    it("everything is on until the hotel changes it; emergency stays on; Wi-Fi only for logged-in guests", async () => {
      const pass = (await login("B123456789")).body.data.pass;
      const before = await send("GET", "/public/grm/services", { pass });
      assert.equal(before.status, 200);
      assert.ok(before.body.data.services.includes("towels"));
      assert.equal(before.body.data.wifi, null);
      assert.equal((await send("GET", "/public/grm/services")).status, 401);

      const view = await send("GET", "/grm/setup?hid=11111111", { who: "owner" });
      assert.equal(view.status, 200);
      assert.ok(view.body.data.services.every((s: { on: boolean }) => s.on));
      assert.equal(view.body.data.services.find((s: { key: string }) => s.key === "emergency").fixed, true);

      const saved = await send("PUT", "/grm/setup", { who: "desk", body: { hid: "11111111", services: { towels: false, plumbing: false }, wifi: { name: "Lake-Guest", password: "lake2026" } } });
      assert.equal(saved.status, 200);
      assert.equal(saved.body.data.services.find((s: { key: string }) => s.key === "towels").on, false);
      assert.equal(saved.body.data.wifi.name, "Lake-Guest");

      const after = await send("GET", "/public/grm/services", { pass });
      assert.ok(!after.body.data.services.includes("towels"));
      assert.ok(!after.body.data.services.includes("plumbing"));
      assert.ok(after.body.data.services.includes("emergency"));
      assert.deepEqual(after.body.data.wifi, { name: "Lake-Guest", password: "lake2026" });

      // only the services sent change; emergency can't be switched off
      await send("PUT", "/grm/setup", { who: "owner", body: { hid: "11111111", services: { wifi: false } } });
      const later = await send("GET", "/public/grm/services", { pass });
      assert.ok(!later.body.data.services.includes("towels"));
      assert.equal(later.body.data.wifi, null);
      assert.equal((await send("PUT", "/grm/setup", { who: "owner", body: { hid: "11111111", services: { emergency: false } } })).status, 400);
    });

    it("needs GRM access to the property", async () => {
      assert.equal((await send("GET", "/grm/setup?hid=11111111", { who: "web" })).body.error.code, "PERMISSION_DENIED");
      assert.equal((await send("PUT", "/grm/setup", { who: "web", body: { hid: "11111111", services: { towels: true } } })).status, 403);
    });
  });
});
