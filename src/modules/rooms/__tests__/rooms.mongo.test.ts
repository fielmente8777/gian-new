import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import mongoose from "mongoose";

import { RoomMapper } from "../mappers/room.mapper.js";
import { RoomRepository } from "../repositories/room.repository.js";

// The repository against a real MongoDB, on rooms shaped like nexon's:
//   TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test   (localhost only, throwaway database)
const URI = process.env.TEST_MONGO_URI;
const isLocal = (uri: string) => {
  try {
    return new URL(uri.replace(/^mongodb(\+srv)?:/, "http:")).host.split(",").every((h) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h));
  } catch {
    return false;
  }
};
const skip = !URI ? "TEST_MONGO_URI not set" : !isLocal(URI) ? "TEST_MONGO_URI is not localhost" : false;
const key = { ndid: "lake", hid: "11111111" };

describe("rooms against MongoDB (nexon's Rooms shape)", { skip }, () => {
  let legacyId = "";
  before(async () => {
    await mongoose.connect(URI!, { dbName: `rooms_test_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
    // a room as nexon stored it: text numbers, extra fields gian-new doesn't know
    const inserted = await mongoose.connection.collection("Rooms").insertOne({
      hId: "11111111", ndid: "lake", roomType: "2", roomName: "Old Deluxe", roomDescription: "", roomSubheading: "enjoy",
      child: "1", adult: "2", noOfRooms: "3", roomTypeName: "SUPER DELUX", price: "4500", isWeekendFormat: true,
      changedPrice: { weekend: "6000", weekday: "4500", "2026-12-31": "9000" },
      roomImage: ["https://eazotel-client-images.s3.ap-south-1.amazonaws.com/x.jpg"],
      roomFacilities: { wifi: true, television: false }, roomNumbers: ["201", "202", "203"], inMaintanance: [], roomTag: "",
      adultPricing: { "3": 800 }, changedAdultPrice: {}, inventoryStatus: { "2026-12-24": 1 },
    });
    legacyId = inserted.insertedId.toString();
    await mongoose.connection.collection("Rooms").insertOne({ ...RoomMapper.newDocument("other", "11111111", "1", { name: "Not mine", subheading: "", description: "", adults: 2, children: 0, units: 1, price: 1, photos: [], amenities: [], tag: "" }) });
    await mongoose.connection.collection("Bookings").insertMany([
      { ndid: "lake", hId: "11111111", checkIn: "2026-12-20", checkOut: "2026-12-22", Bookings: [{ RoomType: "2", Qty: 1 }] },
      { ndid: "lake", hId: "11111111", checkIn: "2026-11-01", checkOut: "2026-11-02", Bookings: [{ RoomType: "2", Qty: 1 }] },
      { ndid: "lake", hId: "11111111", checkIn: "2026-12-20", checkOut: "2026-12-22", Bookings: [{ RoomType: "2", Qty: 0 }] },
    ]);
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("reads nexon's row: text numbers, weekend pricing, amenities", async () => {
    const repo = new RoomRepository();
    const [room] = (await repo.list(key)).map(RoomMapper.toView);
    assert.equal(room?.name, "Old Deluxe");
    assert.equal(room?.units, 3);
    assert.equal(room?.price, 4500);
    assert.deepEqual(room?.weekendPricing, { enabled: true, weekday: 4500, weekend: 6000 });
    // saved before names were kept: the names of the keys that are on
    assert.deepEqual(room?.amenities, ["Wi-Fi"]);
  });

  it("an edit $sets only the named fields: prices by date, adult pricing and stock stay", async () => {
    const repo = new RoomRepository();
    const current = RoomMapper.toView((await repo.findById(key, legacyId))!);
    assert.equal(await repo.update(key, legacyId, RoomMapper.changes(current, { name: "Lake Deluxe", units: 4 })), true);
    const doc = (await mongoose.connection.collection("Rooms").findOne({ _id: new mongoose.Types.ObjectId(legacyId) }))!;
    assert.equal(doc.roomName, "Lake Deluxe");
    assert.equal(doc.noOfRooms, "4");
    assert.deepEqual(doc.roomNumbers, ["201", "202", "203", "204"]);
    assert.equal(doc.changedPrice["2026-12-31"], "9000");
    assert.deepEqual(doc.adultPricing, { "3": 800 });
    assert.deepEqual(doc.inventoryStatus, { "2026-12-24": 1 });
    assert.equal(doc.isWeekendFormat, true);
  });

  it("never reaches another account's room", async () => {
    const repo = new RoomRepository();
    const other = await mongoose.connection.collection("Rooms").findOne({ ndid: "other" });
    assert.equal(await repo.findById(key, other!._id.toString()), null);
    assert.equal(await repo.update(key, other!._id.toString(), { roomName: "x" }), false);
  });

  it("counts upcoming bookings by slot (past and zero-quantity ones don't count)", async () => {
    assert.equal(await new RoomRepository().upcomingBookings(key, "2", "2026-12-07"), 1);
    assert.equal(await new RoomRepository().upcomingBookings(key, "2", "2026-12-23"), 0);
  });
});
