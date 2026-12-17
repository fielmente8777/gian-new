import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import mongoose from "mongoose";

import { DeskRepository } from "../repositories/desk.repository.js";

// The booking desk's writes on a real MongoDB holding nexon-shaped rows:
//   TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test   (localhost only, throwaway database)
const URI = process.env.TEST_MONGO_URI;
const isLocal = (uri: string) => /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(uri);
const skip = !URI ? "TEST_MONGO_URI not set" : !isLocal(URI) ? "TEST_MONGO_URI is not localhost" : false;

describe("booking desk repository on nexon data", { skip }, () => {
  const repo = new DeskRepository();
  const rooms = () => mongoose.connection.collection("Rooms");

  before(async () => {
    await mongoose.connect(URI!, { dbName: `booking_desk_test_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
    await rooms().insertMany([
      { ndid: "a", hId: "1", roomType: "1", roomName: "Deluxe", noOfRooms: 4, price: 3000, isWeekendFormat: true, changedPrice: { weekday: "3000", weekend: "4000", "2026-12-20": "3500" }, inventoryStatus: { "2026-12-18": 2 } },
      { ndid: "a", hId: "1", roomType: "2", roomName: "Old row", noOfRooms: 1, price: 5000, changedPrice: null, inventoryStatus: null },
      // the same hid under another account: never touched
      { ndid: "b", hId: "1", roomType: "1", noOfRooms: 9, price: 1, changedPrice: {}, inventoryStatus: {} },
    ]);
    await mongoose.connection.collection("Bookings").insertMany([
      { ndid: "a", hId: "1", bookingId: "B1", checkIn: "2026-12-10", checkOut: "2026-12-12", payment: { Status: "SUCCESS" }, Bookings: [{ RoomType: "1", Qty: 1 }] },
      { ndid: "a", hId: "1", bookingId: "B2", checkIn: "2026-12-19", checkOut: "2026-12-22", payment: { Status: "PENDING" }, Bookings: [{ RoomType: "2", Qty: 1 }], engine: { status: "pending_payment", accessTokenHash: "x", accessTokenHashes: ["x"], idempotencyKey: "k", payNow: 1 } },
      { ndid: "a", hId: "1", bookingId: "B3", checkIn: "2026-12-30", checkOut: "2027-01-02", payment: { Status: "Paid" }, Bookings: [{ RoomType: "1", Qty: 0 }, { RoomType: "2", Qty: 1 }] },
    ]);
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("sets only the named nights and leaves the rest of the row alone", async () => {
    assert.equal(await repo.setPrices("a", "1", "1", { "2026-12-24": 5000 }, true), true);
    const room = await rooms().findOne({ ndid: "a", roomType: "1" });
    assert.equal(room?.isWeekendFormat, false);
    assert.deepEqual(room?.changedPrice, { weekday: "3000", weekend: "4000", "2026-12-20": "3500", "2026-12-24": 5000 });
    assert.equal((await rooms().findOne({ ndid: "b" }))?.price, 1);
  });

  it("writes into rows whose objects are null", async () => {
    assert.equal(await repo.setPrices("a", "1", "2", { "2026-12-24": 5500 }, false), true);
    assert.equal(await repo.setInventory("a", "1", "2", { "2026-12-24": 0 }), true);
    const room = await rooms().findOne({ ndid: "a", roomType: "2" });
    assert.deepEqual(room?.changedPrice, { "2026-12-24": 5500 });
    assert.deepEqual(room?.inventoryStatus, { "2026-12-24": 0 });
  });

  it("an inventory change never undoes rooms taken on other nights at the same time", async () => {
    // the engine takes a room on the 18th while the hotel sets the 25th
    await Promise.all([
      rooms().updateOne({ ndid: "a", roomType: "1" }, { $inc: { "inventoryStatus.2026-12-18": -1 } }),
      repo.setInventory("a", "1", "1", { "2026-12-25": 3 }),
    ]);
    const room = await rooms().findOne({ ndid: "a", roomType: "1" });
    assert.deepEqual(room?.inventoryStatus, { "2026-12-18": 1, "2026-12-25": 3 });
  });

  it("answers false for a room type that isn't there", async () => {
    assert.equal(await repo.setPrices("a", "1", "7", { "2026-12-24": 1 }, false), false);
    assert.equal(await repo.setInventory("a", "1", "7", { "2026-12-24": 1 }), false);
  });

  it("lists bookings by stay overlap, status and room type, without the engine's secrets", async () => {
    const page = { skip: 0, limit: 10 };
    const ids = async (f: object) => (await repo.bookings("a", "1", { ...page, ...f })).items.map((b) => b.bookingId);
    assert.deepEqual(await ids({}), ["B3", "B2", "B1"]);
    // a night between 20 and 21 December: B2 (19–22) only
    assert.deepEqual(await ids({ from: "2026-12-20", to: "2026-12-21" }), ["B2"]);
    // the check-out day isn't a night
    assert.deepEqual(await ids({ from: "2026-12-12", to: "2026-12-12" }), []);
    assert.deepEqual(await ids({ statuses: ["SUCCESS", "Paid"] }), ["B3", "B1"]);
    assert.deepEqual(await ids({ slot: "1" }), ["B1"]);
    const { items, total } = await repo.bookings("a", "1", { skip: 1, limit: 1 });
    assert.equal(total, 3);
    assert.equal(items[0]?.bookingId, "B2");
    const engine = items[0]?.engine as Record<string, unknown>;
    assert.equal(engine.status, "pending_payment");
    assert.equal(engine.accessTokenHash, undefined);
    assert.equal(engine.idempotencyKey, undefined);
    assert.equal(items[0]?._id, undefined);
    assert.equal((await repo.booking("b", "1", "B1")), null);
  });

  it("numbers packages from the ids already made that day", async () => {
    await repo.insertPackage("meal", { ndid: "a", hId: "1", planId: "PLAN2026121700004", packageName: "Breakfast" });
    await repo.insertPackage("meal", { ndid: "z", hId: "9", planId: "PLAN2026121700009", packageName: "Other hotel" });
    assert.deepEqual((await repo.packageIdsLike("meal", "PLAN20261217")).sort(), ["PLAN2026121700004", "PLAN2026121700009"]);
    assert.equal((await repo.packages("meal", "a", "1")).length, 1);
    assert.equal(await repo.updatePackage("meal", "a", "1", "PLAN2026121700004", { packagePrice: "400" }), true);
    assert.equal((await repo.package("meal", "a", "1", "PLAN2026121700004"))?.packagePrice, "400");
    assert.equal(await repo.deletePackage("meal", "z", "1", "PLAN2026121700009"), false);
    assert.equal(await repo.deletePackage("meal", "a", "1", "PLAN2026121700004"), true);
  });
});
