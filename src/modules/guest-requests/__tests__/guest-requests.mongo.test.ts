import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import mongoose from "mongoose";

import { GuestRequestsRepository } from "../repositories/guest-requests.repository.js";
import type { GuestRequestDoc } from "../types/guest-requests.types.js";

// GRM's lookups and lists on a real MongoDB holding nexon / HMSBackend-shaped rows:
//   TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test   (localhost only, throwaway database)
const URI = process.env.TEST_MONGO_URI;
const isLocal = (uri: string) => /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(uri);
const skip = !URI ? "TEST_MONGO_URI not set" : !isLocal(URI) ? "TEST_MONGO_URI is not localhost" : false;

describe("GRM repository on nexon data", { skip }, () => {
  const repo = new GuestRequestsRepository();
  const col = (name: string) => mongoose.connection.collection(name);
  const request = (over: Partial<GuestRequestDoc>): GuestRequestDoc => ({
    ndid: "a",
    hid: "1",
    requestId: randomUUID(),
    guestName: "Asha",
    guestPhoneNumber: "900",
    roomNumber: "101",
    roomType: "Deluxe",
    requestedItems: [],
    specialRequest: "Water",
    status: "Pending",
    createdAt: new Date("2026-12-17T04:00:00Z"),
    updatedAt: new Date("2026-12-17T04:00:00Z"),
    ...over,
  });

  before(async () => {
    await mongoose.connect(URI!, { dbName: `grm_test_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
    await col("BookingEngineData").insertMany([
      { ndid: "a", hId: "1", Details: { HotelName: "Lake House" } },
      { ndid: "a", hotels: { "2": {} }, Details: { HotelName: "Hill View" } },
    ]);
    await col("Rooms").insertMany([
      { ndid: "a", hId: "1", roomType: "1", roomName: "Deluxe", roomNumbers: ["101", "102A"] },
      { ndid: "a", hId: "1", roomType: "2", roomTypeLabel: "Garden Suite", roomNumbers: [201] },
      // the same room number in another account: never found
      { ndid: "b", hId: "1", roomType: "1", roomName: "Other", roomNumbers: ["301"] },
    ]);
    await col("Bookings").insertMany([
      { ndid: "a", hId: "1", bookingId: "B123456789", checkIn: "2026-12-17", checkOut: "2026-12-19", roomNumbers: ["101"], guestInfo: { guestName: "Asha", Phone: "+91 98765 43210" }, payment: { Status: "SUCCESS" }, Bookings: [{ RoomName: "Deluxe", RoomType: "1", Qty: 0 }, { RoomName: "Garden Suite", RoomType: "2", Qty: 1 }] },
      { ndid: "a", hId: "1", bookingId: "B111111111", checkIn: "2026-12-17", checkOut: "2026-12-19", payment: { Status: "Cancelled" }, Bookings: [] },
      { ndid: "a", hId: "1", bookingId: "B222222222", checkIn: "2026-12-17", checkOut: "2026-12-19", payment: { Status: "PENDING" }, engine: { status: "cancelled" } },
    ]);
    await repo.ensureIndexes();
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });

  it("finds the hotel by its hId or its hotels map", async () => {
    assert.equal(await repo.hotelName("a", "1"), "Lake House");
    assert.equal(await repo.hotelName("a", "2"), "Hill View");
    assert.equal(await repo.hotelName("b", "2"), null);
  });

  it("finds a room number of the property only, any case, numbers stored as numbers too", async () => {
    assert.deepEqual(await repo.findRoom("a", "1", "102a"), { room: "102A", roomType: "Deluxe" });
    assert.deepEqual(await repo.findRoom("a", "1", "201"), { room: "201", roomType: "Garden Suite" });
    assert.equal(await repo.findRoom("a", "1", "301"), null);
  });

  it("reads a booking's stay, room and cancellation", async () => {
    assert.deepEqual(await repo.findBooking("a", "1", "B123456789"), {
      bookingId: "B123456789", checkIn: "2026-12-17", checkOut: "2026-12-19", cancelled: false, checkedIn: false, checkedOut: false,
      roomNumbers: ["101"], roomType: "Garden Suite", guestName: "Asha", phone: "+91 98765 43210",
    });
    assert.equal((await repo.findBooking("a", "1", "B111111111"))?.cancelled, true);
    assert.equal((await repo.findBooking("a", "1", "B222222222"))?.cancelled, true);
    assert.equal(await repo.findBooking("a", "2", "B123456789"), null);
  });

  it("finds the stays in a room on a day, without cancelled ones, room numbers stored as numbers too", async () => {
    await col("Bookings").insertMany([
      { ndid: "a", hId: "1", bookingId: "B333333333", checkIn: "2026-12-20", checkOut: "2026-12-22", roomNumbers: [205], isCheckedIn: true, payment: { Status: "SUCCESS" } },
      { ndid: "a", hId: "1", bookingId: "B444444444", checkIn: "2026-12-20", checkOut: "2026-12-22", roomNumbers: ["205"], payment: { Status: "Cancelled" } },
    ]);
    const stays = await repo.staysInRoom("a", "1", "205", "2026-12-21");
    assert.deepEqual(stays.map((b) => [b.bookingId, b.checkedIn]), [["B333333333", true]]);
    assert.equal((await repo.staysInRoom("a", "1", "205", "2026-12-23")).length, 0);
    assert.deepEqual((await repo.staysInRoom("a", "1", "101", "2026-12-19")).map((b) => b.bookingId), ["B123456789"]);
  });

  it("reads the hotel's checkout time from the engine settings", async () => {
    await col("booking_engine_settings").insertOne({ ndid: "a", hid: "1", settings: { checkOutTime: "12:00" } });
    assert.equal(await repo.checkOutTime("a", "1"), "12:00");
    assert.equal(await repo.checkOutTime("a", "2"), null);
  });

  it("keeps one feedback per booking and averages the ratings", async () => {
    const fb = (bookingId: string, rating: number, at: string) => ({
      ndid: "a", hid: "1", bookingId, roomNumber: "101", guestName: "Asha", guestPhoneNumber: "900", rating, comment: "", suggestion: "",
      createdAt: new Date(at), updatedAt: new Date(at),
    });
    await repo.saveFeedback(fb("B1", 2, "2026-12-17T04:00:00Z"));
    await repo.saveFeedback(fb("B1", 5, "2026-12-17T05:00:00Z"));
    await repo.saveFeedback(fb("B2", 4, "2026-12-17T06:00:00Z"));
    await repo.saveFeedback({ ...fb("B3", 1, "2026-12-17T07:00:00Z"), hid: "2" });
    const list = await repo.feedback("a", "1", 0, 10);
    assert.equal(list.total, 2);
    assert.equal(list.average, 4.5);
    assert.deepEqual(list.items.map((f) => [f.bookingId, f.rating]), [["B2", 4], ["B1", 5]]);
    assert.equal(list.items[1]?.createdAt.toISOString(), "2026-12-17T04:00:00.000Z");
  });

  it("lists, counts and updates requests of one property only", async () => {
    await repo.insertRequest(request({ requestId: "r1" }));
    await repo.insertRequest(request({ requestId: "r2", status: "Completed", createdAt: new Date("2026-12-17T05:00:00Z") }));
    await repo.insertRequest(request({ requestId: "r3", hid: "2" }));
    await repo.insertRequest(request({ requestId: "r4", guestPhoneNumber: "911" }));
    const all = await repo.requests("a", "1", { skip: 0, limit: 10 });
    assert.equal(all.total, 3);
    assert.equal(all.items[0]?.requestId, "r2");
    assert.equal("_id" in (all.items[0] as object), false);
    assert.equal((await repo.requests("a", "1", { phone: "900", skip: 0, limit: 10 })).total, 2);
    assert.equal(await repo.openRequests("a", "1", "900"), 1);
    const done = await repo.setStatus("a", "1", "r1", "In Progress", new Date("2026-12-17T06:00:00Z"));
    assert.equal(done?.status, "In Progress");
    assert.equal(await repo.setStatus("a", "1", "r3", "Completed", new Date()), null);
  });

  it("keeps emergencies per property and finds the guest's last one", async () => {
    const base = { ndid: "a", hid: "1", guestName: "A", guestPhoneNumber: "900", roomNumber: "101", roomType: "Deluxe", request: "x" };
    await repo.insertEmergency({ ...base, requestId: "e1", createdAt: new Date("2026-12-17T04:00:00Z"), updatedAt: new Date() });
    await repo.insertEmergency({ ...base, requestId: "e2", createdAt: new Date("2026-12-17T04:10:00Z"), updatedAt: new Date() });
    await repo.insertEmergency({ ...base, hid: "2", requestId: "e3", createdAt: new Date("2026-12-17T04:20:00Z"), updatedAt: new Date() });
    assert.deepEqual((await repo.emergencies("a", "1", 10)).map((e) => e.requestId), ["e2", "e1"]);
    assert.equal((await repo.lastEmergency("a", "1", "900"))?.toISOString(), "2026-12-17T04:10:00.000Z");
    assert.equal(await repo.lastEmergency("a", "1", "123"), null);
  });

  it("sums up every property for the admin console, busiest first", async () => {
    const rows = await repo.summary();
    const one = rows.find((r) => r.ndid === "a" && r.hid === "1");
    assert.deepEqual(
      { requests: one?.requests, pending: one?.pending, inProgress: one?.inProgress, completed: one?.completed, emergencies: one?.emergencies },
      { requests: 3, pending: 1, inProgress: 1, completed: 1, emergencies: 2 },
    );
    assert.equal(one?.lastEmergencyAt?.toISOString(), "2026-12-17T04:10:00.000Z");
    const two = rows.find((r) => r.hid === "2");
    assert.equal(two?.requests, 1);
    assert.equal(two?.emergencies, 1);
    assert.equal(rows[0]?.hid, "1");
  });
});
