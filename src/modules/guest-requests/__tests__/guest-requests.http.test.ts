import assert from "node:assert/strict";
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
  FoundBooking,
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
  bookings: Record<string, FoundBooking> = {
    B123456789: { bookingId: "B123456789", checkIn: "2026-12-18", checkOut: "2026-12-20", cancelled: false, roomNumbers: ["204"], roomType: "Suite" },
    B999999999: { bookingId: "B999999999", checkIn: "2027-01-10", checkOut: "2027-01-12", cancelled: false, roomNumbers: [], roomType: "Suite" },
    B555555555: { bookingId: "B555555555", checkIn: "2026-12-16", checkOut: "2026-12-18", cancelled: true, roomNumbers: [], roomType: "Suite" },
  };
  private mine = (ndid: string, hid: string) => ndid === NDID && hid === "11111111";

  async hotelName(ndid: string, hid: string) {
    return this.mine(ndid, hid) ? "Lake House" : null;
  }
  async findRoom(ndid: string, hid: string, room: string) {
    return this.mine(ndid, hid) && ["101", "102"].includes(room) ? { room, roomType: "Deluxe" } : null;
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

  describe("guest login", () => {
    it("logs in with a room number of the property, for a day", async () => {
      const r = await login("101");
      assert.equal(r.status, 200);
      assert.deepEqual(r.body.data.guest, { name: "Asha", room: "101", roomType: "Deluxe", bookingId: "" });
      assert.equal(r.body.data.hotel.name, "Lake House");
      assert.equal(r.body.data.expiresAt, "2026-12-18T04:30:00.000Z");
      const me = await send("GET", "/public/grm/me", { pass: r.body.data.pass });
      assert.equal(me.body.data.room, "101");
    });

    it("logs in with a booking from the day before check-in, until midnight after check-out", async () => {
      const r = await login("b123456789");
      assert.equal(r.status, 200);
      assert.equal(r.body.data.guest.room, "204");
      assert.equal(r.body.data.guest.bookingId, "B123456789");
      assert.equal(r.body.data.expiresAt, "2026-12-20T18:30:00.000Z");
    });

    it("refuses future, cancelled and unknown bookings, unknown rooms and other hotels", async () => {
      assert.equal((await login("B999999999")).body.error.code, "NOT_STAYING");
      assert.equal((await login("B555555555")).body.error.code, "NOT_STAYING");
      assert.equal((await login("B000000001")).status, 404);
      assert.equal((await login("999")).body.error.code, "ROOM_NOT_FOUND");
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
    it("is needed, can't be edited and stops at its expiry", async () => {
      assert.equal((await send("GET", "/public/grm/requests")).body.error.code, "GUEST_SIGNED_OUT");
      const { pass } = (await login("101")).body.data;
      const [payload, sig] = pass.split(".");
      const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
      const forged = `${Buffer.from(JSON.stringify({ ...claims, hid: "22222222" })).toString("base64url")}.${sig}`;
      assert.equal((await send("GET", "/public/grm/requests", { pass: forged })).status, 401);
      const otherKey = new GuestPass("y".repeat(40)).issue(claims);
      assert.equal((await send("GET", "/public/grm/requests", { pass: otherKey })).status, 401);
      now = new Date("2026-12-18T05:00:00Z");
      assert.equal((await send("GET", "/public/grm/requests", { pass })).status, 401);
      now = new Date("2026-12-17T04:30:00Z");
    });
  });

  describe("requests", () => {
    let pass = "";
    let otherPass = "";
    before(async () => {
      pass = (await login("101")).body.data.pass;
      otherPass = (await login("102", "9000000000")).body.data.pass;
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
      const { pass } = (await login("102", "9111111111")).body.data;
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
});
