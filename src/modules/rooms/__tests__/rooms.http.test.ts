import assert from "node:assert/strict";
import { DevLogMailer } from "../../../integrations/mail/mailer.js";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import {
  FakeGoogle,
  InMemoryCredentials,
  InMemoryRefreshTokens,
  InMemoryUsers,
  testConfig,
} from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import { MediaUrls } from "../../../integrations/aws/media-urls.js";
import { RoomMapper } from "../mappers/room.mapper.js";
import { RoomsModule } from "../rooms.module.js";
import type { PropertyKey, RoomDocument, RoomStore } from "../types/rooms.types.js";

const NDID = "lake";
const LAKE = "11111111";
const HILL = "22222222";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

class InMemoryRooms implements RoomStore {
  rows: (RoomDocument & Record<string, unknown>)[] = [];
  bookings: { ndid: string; hid: string; slot: string; checkOut: string }[] = [];
  private seq = 0;
  private mine = (k: PropertyKey) => (r: RoomDocument) => r.ndid === k.ndid && r.hId === k.hid;
  async list(k: PropertyKey) {
    return this.rows.filter(this.mine(k)).sort((a, b) => Number(a.roomType) - Number(b.roomType));
  }
  async findById(k: PropertyKey, id: string) {
    return this.rows.find((r) => this.mine(k)(r) && r._id === id) ?? null;
  }
  async insert(doc: Record<string, unknown>) {
    const id = (++this.seq).toString(16).padStart(24, "0");
    this.rows.push({ ...doc, _id: id });
    return id;
  }
  async update(k: PropertyKey, id: string, set: Record<string, unknown>) {
    const row = await this.findById(k, id);
    if (!row) return false;
    Object.assign(row, set);
    return true;
  }
  async remove(k: PropertyKey, id: string) {
    const before = this.rows.length;
    this.rows = this.rows.filter((r) => !(this.mine(k)(r) && r._id === id));
    return this.rows.length < before;
  }
  async slotUsers(k: PropertyKey, slot: string) {
    return this.rows.filter((r) => this.mine(k)(r) && r.roomType === slot).map((r) => String(r._id));
  }
  async upcomingBookings(k: PropertyKey, slot: string, fromDay: string) {
    return this.bookings.filter((b) => b.ndid === k.ndid && b.hid === k.hid && b.slot === slot && b.checkOut >= fromDay).length;
  }
}

describe("/api/v1/rooms", () => {
  const config = testConfig();
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const store = new InMemoryRooms();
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
  const rooms = new RoomsModule({
    auth: auth.authenticate,
    mediaUrls: new MediaUrls("eazotel-clients-images", "ap-south-1", "https://media.eazotel.com"),
    overrides: { store, now: () => new Date("2026-12-07T10:00:00Z") } });
  const server = new App({ config: config.app, logger, modules: [auth, rooms] }).express.listen(0);
  let base = "";
  const call = async (method: string, path: string, email: string, body?: unknown) =>
    fetch(`${base}/api/v1/rooms${path}`, {
      method,
      headers: { authorization: `Bearer ${await legacy.sign(email)}`, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  users.add({ email: "owner@lake.test", ndid: NDID, isAdmin: true });
  users.add({ email: "desk@lake.test", ndid: NDID, isAdmin: false, role: "admin", scopes: [], locations: [{ hid: LAKE, scopes: ["enquiriesManagement"] }] });
  users.add({ email: "be@lake.test", ndid: NDID, isAdmin: false, role: "admin", scopes: [], locations: [{ hid: LAKE, scopes: ["bookingEngine"] }] });

  const villa = { hid: LAKE, name: "Saraya Signature Villa", units: 2, price: 12000, amenities: ["Wi-Fi", "Private pool", "Yoga deck"], photos: ["https://media.eazotel.com/rooms/a.webp"] };

  before(async () => {
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());
  beforeEach(() => {
    store.rows = [];
    store.bookings = [];
  });

  it("adds a room with any name, in nexon's exact shape, on the first free slot", async () => {
    const res = await call("POST", "", "owner@lake.test", villa);
    assert.equal(res.status, 201);
    const { data } = await json(res);
    assert.equal(data.name, "Saraya Signature Villa");
    assert.equal(data.slot, "1");
    assert.deepEqual(data.roomNumbers, ["101", "102"]);

    const doc = store.rows[0]!;
    assert.equal(doc.roomType, "1");
    assert.equal(doc.roomTypeName, "DELUX");
    assert.equal(doc.noOfRooms, "2");
    assert.equal(doc.price, "12000");
    assert.equal(doc.isWeekendFormat, false);
    assert.deepEqual(doc.changedPrice, { weekend: "12000", weekday: "12000" });
    const facilities = doc.roomFacilities as Record<string, boolean>;
    assert.equal(Object.keys(facilities).length, 128);
    assert.equal(facilities.wifi, true);
    assert.equal(facilities.Privatepool, true);
    assert.equal(facilities.television, false);
    // the names as picked, custom ones too
    assert.deepEqual(doc.amenityNames, ["Wi-Fi", "Private pool", "Yoga deck"]);
    assert.deepEqual(data.amenities, ["Wi-Fi", "Private pool", "Yoga deck"]);
  });

  it("the next room takes the next free slot, and a 13th type is refused", async () => {
    for (let i = 1; i <= 12; i++) await store.insert({ ...RoomMapper.newDocument(NDID, LAKE, String(i), { ...villa, name: `R${i}`, subheading: "", description: "", adults: 2, children: 0, tag: "" }) });
    await store.remove({ ndid: NDID, hid: LAKE }, store.rows[4]!._id as string);
    const added = await json(await call("POST", "", "owner@lake.test", villa));
    assert.equal(added.data.slot, "5");
    const full = await call("POST", "", "owner@lake.test", villa);
    assert.equal(full.status, 409);
    assert.equal((await json(full)).error.code, "ROOM_TYPE_LIMIT");
  });

  it("edits only what was sent; other stored fields stay; room numbers follow the count", async () => {
    const { data: created } = await json(await call("POST", "", "owner@lake.test", villa));
    Object.assign(store.rows[0]!, { adultPricing: { 3: 500 }, inventoryStatus: { "2026-12-24": 1 } });

    const res = await call("PATCH", `/${created.id}`, "owner@lake.test", { hid: LAKE, units: 4, amenities: ["sea view"], photos: [] });
    assert.equal(res.status, 200);
    const { data } = await json(res);
    assert.deepEqual(data.roomNumbers, ["101", "102", "103", "104"]);
    assert.deepEqual(data.amenities, ["sea view"]);
    assert.equal((store.rows[0]!.roomFacilities as Record<string, boolean>).Sea_view, true);
    assert.deepEqual(data.photos, []);
    assert.equal(data.name, "Saraya Signature Villa");
    assert.deepEqual(store.rows[0]!.adultPricing, { 3: 500 });
    assert.deepEqual(store.rows[0]!.inventoryStatus, { "2026-12-24": 1 });
  });

  it("refuses to delete a room with upcoming bookings, allows it once they are past", async () => {
    const { data: created } = await json(await call("POST", "", "owner@lake.test", villa));
    store.bookings.push({ ndid: NDID, hid: LAKE, slot: "1", checkOut: "2026-12-07" });
    const blocked = await call("DELETE", `/${created.id}?hid=${LAKE}`, "owner@lake.test");
    assert.equal(blocked.status, 409);
    assert.equal((await json(blocked)).error.code, "ROOM_HAS_BOOKINGS");

    store.bookings[0]!.checkOut = "2026-12-06";
    assert.equal((await call("DELETE", `/${created.id}?hid=${LAKE}`, "owner@lake.test")).status, 200);
    assert.equal(store.rows.length, 0);
  });

  it("who may: anyone on the property reads; changes need the owner or Booking engine access", async () => {
    const { data: created } = await json(await call("POST", "", "owner@lake.test", villa));
    assert.equal((await call("GET", `?hid=${LAKE}`, "desk@lake.test")).status, 200);
    const denied = await call("PATCH", `/${created.id}`, "desk@lake.test", { hid: LAKE, price: 1 });
    assert.equal(denied.status, 403);
    assert.equal((await json(denied)).error.code, "PERMISSION_DENIED");
    assert.equal((await call("PATCH", `/${created.id}`, "be@lake.test", { hid: LAKE, price: 9000 })).status, 200);
    assert.equal((await call("GET", `?hid=${HILL}`, "be@lake.test")).status, 403);
  });

  it("a chosen room type is used, a taken one refused; changing type waits for bookings", async () => {
    const suite = await json(await call("POST", "", "owner@lake.test", { ...villa, slot: "3" }));
    assert.equal(suite.data.slot, "3");
    assert.equal(store.rows[0]!.roomTypeName, "SUITE");
    const again = await call("POST", "", "owner@lake.test", { ...villa, slot: "3" });
    assert.equal((await json(again)).error.code, "ROOM_SLOT_TAKEN");

    store.bookings.push({ ndid: NDID, hid: LAKE, slot: "3", checkOut: "2026-12-10" });
    const blocked = await call("PATCH", `/${suite.data.id}`, "owner@lake.test", { hid: LAKE, slot: "4" });
    assert.equal((await json(blocked)).error.code, "ROOM_HAS_BOOKINGS");
    store.bookings = [];
    const moved = await json(await call("PATCH", `/${suite.data.id}`, "owner@lake.test", { hid: LAKE, slot: "4" }));
    assert.equal(moved.data.slot, "4");
    assert.equal(store.rows[0]!.roomTypeName, "PREMIUM");
    // the room numbers stay (the front desk may use them)
    assert.deepEqual(moved.data.roomNumbers, ["301", "302"]);
  });

  it("checks the input: http photo, empty edit, unknown room type", async () => {
    assert.equal((await call("POST", "", "owner@lake.test", { ...villa, slot: "13" })).status, 400);
    assert.equal((await call("POST", "", "owner@lake.test", { ...villa, photos: ["http://x.test/a.jpg"] })).status, 400);
    const { data: created } = await json(await call("POST", "", "owner@lake.test", villa));
    assert.equal((await call("PATCH", `/${created.id}`, "owner@lake.test", { hid: LAKE })).status, 400);
  });

  it("photo links are CloudFront ones: old S3 links of our bucket are converted when read and saved", async () => {
    const s3 = "https://eazotel-clients-images.s3.ap-south-1.amazonaws.com/rooms/old.jpg";
    const other = "https://cf.bstatic.com/x.jpg";
    const { data } = await json(await call("POST", "", "owner@lake.test", { ...villa, photos: [s3, other] }));
    assert.deepEqual(data.photos, ["https://media.eazotel.com/rooms/old.jpg", other]);
    assert.deepEqual(store.rows[0]!.roomImage, ["https://media.eazotel.com/rooms/old.jpg", other]);

    store.rows[0]!.roomImage = [s3];
    const { data: read } = await json(await call("GET", `/${data.id}?hid=${LAKE}`, "owner@lake.test"));
    assert.deepEqual(read.photos, ["https://media.eazotel.com/rooms/old.jpg"]);
  });

  it("an own room type name is kept apart from nexon's type name, and can be cleared", async () => {
    const { data } = await json(await call("POST", "", "owner@lake.test", { ...villa, typeName: "Treehouse" }));
    assert.equal(data.typeName, "Treehouse");
    assert.equal(data.slot, "1");
    // nexon's price code finds rooms by roomTypeName: it keeps the slot's own name
    assert.equal(store.rows[0]!.roomTypeName, "DELUX");
    assert.equal(store.rows[0]!.roomTypeLabel, "Treehouse");
    const cleared = await json(await call("PATCH", `/${data.id}`, "owner@lake.test", { hid: LAKE, typeName: "" }));
    assert.equal(cleared.data.typeName, null);
  });

  it("records when and by whom a room was added and changed; older rooms get the time from their id", async () => {
    const { data } = await json(await call("POST", "", "owner@lake.test", villa));
    assert.equal(data.createdAt, "2026-12-07T10:00:00.000Z");
    assert.equal(data.createdBy, "owner@lake.test");
    assert.equal(data.updatedAt, null);
    const edited = await json(await call("PATCH", `/${data.id}`, "be@lake.test", { hid: LAKE, price: 9000 }));
    assert.equal(edited.data.updatedBy, "be@lake.test");

    // a room nexon saved: no createdAt, the id's first 8 hex digits are its creation second
    await store.insert({ ...RoomMapper.newDocument(NDID, LAKE, "5", { ...villa, name: "Old", subheading: "", description: "", adults: 2, children: 0, tag: "" }) });
    const old = store.rows.at(-1)!;
    delete old.createdAt;
    old._id = "687a0a320000000000000000";
    const { data: list } = await json(await call("GET", `?hid=${LAKE}`, "owner@lake.test"));
    assert.equal(list.find((r: { name: string }) => r.name === "Old").createdAt, "2025-07-18T08:47:46.000Z");
  });

  it("at most 8 photos per room", async () => {
    const photos = Array.from({ length: 9 }, (_, i) => `https://media.eazotel.com/rooms/${i}.webp`);
    const res = await call("POST", "", "owner@lake.test", { ...villa, photos });
    assert.equal(res.status, 400);
  });

  it("another account's room is not found", async () => {
    const { data: created } = await json(await call("POST", "", "owner@lake.test", villa));
    store.rows[0]!.ndid = "someone-else";
    assert.equal((await call("PATCH", `/${created.id}`, "owner@lake.test", { hid: LAKE, price: 1 })).status, 404);
  });

  it("the catalog lists all 128 amenities in groups", async () => {
    const { data } = await json(await call("GET", "/catalog", "desk@lake.test"));
    assert.equal(data.maxRoomTypes, 12);
    assert.equal(data.maxPhotos, 8);
    assert.equal(data.roomTypes.length, 12);
    assert.equal(data.amenityGroups.reduce((n: number, g: { amenities: unknown[] }) => n + g.amenities.length, 0), 128);
  });
});
