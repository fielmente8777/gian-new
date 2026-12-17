import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose from "mongoose";

import { AuthContext } from "../../auth/index.js";
import { FrontDeskRepository } from "../repositories/front-desk.repository.js";
import { FrontDeskService } from "../services/front-desk.service.js";

// The front desk against a real MongoDB, on rooms and bookings shaped like nexon's:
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

const NDID = "lake";
const HID = "11111111";
const ctx = (isAdmin: boolean, props: { hid: string; perms: string[] }[] = []) =>
  new AuthContext({ userId: "u1", ndid: NDID, email: "x@lake.test", role: "admin", isAdmin, perms: [], props, isStaff: false, actor: null, source: "legacy", sessionId: null } as never);
const owner = ctx(true);

describe("front desk against MongoDB (nexon's Rooms and Bookings)", { skip }, () => {
  const service = new FrontDeskService(new FrontDeskRepository());
  const rooms = () => mongoose.connection.collection("Rooms");
  const bookings = () => mongoose.connection.collection("Bookings");
  const deluxe = () => rooms().findOne({ ndid: NDID, roomType: "1" });

  before(async () => {
    await mongoose.connect(URI!, { dbName: `frontdesk_test_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    await rooms().deleteMany({});
    await bookings().deleteMany({});
    await rooms().insertMany([
      { ndid: NDID, hId: HID, roomType: "1", roomName: "Deluxe", noOfRooms: "2", roomNumbers: ["101", "102"], inMaintanance: [], inventoryStatus: { "2026-12-08": 1 }, changedPrice: { "2026-12-31": "9000" } },
      { ndid: NDID, hId: HID, roomType: "3", roomName: "Suite", noOfRooms: "1", roomNumbers: ["301"], inMaintanance: [{ roomNumber: "301", Message: "Paint", start: "2026-12-20", end: "2026-12-21" }] },
      { ndid: "other", hId: HID, roomType: "1", roomName: "Not mine", noOfRooms: "1", roomNumbers: ["101"], inMaintanance: [] },
    ]);
    await bookings().insertMany([
      { ndid: NDID, hId: HID, bookingId: "B1", checkIn: "2026-12-10", checkOut: "2026-12-12", roomNumbers: ["101"], Bookings: [{ RoomType: "1", Qty: 1 }], guestInfo: { guestName: "Asha" }, payment: { Status: "SUCCESS" }, price: { Total: 9000, amountPay: 9000 } },
      { ndid: NDID, hId: HID, bookingId: "B2", checkIn: "2026-12-14", checkOut: "2026-12-15", roomNumbers: [], Bookings: [{ RoomType: "1", Qty: 1 }], guestInfo: { guestName: "Ravi" }, payment: { Status: "ADVANCED" } },
      { ndid: NDID, hId: HID, bookingId: "B3", checkIn: "2026-12-14", checkOut: "2026-12-16", roomNumbers: ["102"], guestInfo: { guestName: "Gone" }, payment: { Status: "CANCELLED" } },
    ]);
  });

  it("reads room types, blocks and stays that are not over yet", async () => {
    const view = await service.view(owner, HID, "2026-12-11");
    assert.deepEqual(view.rooms.map((r) => r.name), ["Deluxe", "Suite"]);
    assert.deepEqual(view.rooms[1]!.blocks, [{ roomNumber: "301", reason: "Paint", start: "2026-12-20", end: "2026-12-21" }]);
    assert.deepEqual(view.bookings.map((b) => b.bookingId).sort(), ["B1", "B2", "B3"]);
    assert.equal((await service.view(owner, HID, "2026-12-13")).bookings.some((b) => b.bookingId === "B1"), false);
  });

  it("blocks a room as nexon stores it, and takes one room off the stock of each day (as nexon does)", async () => {
    await service.addBlock(owner, HID, "102", "2026-12-08", "2026-12-09", "AC repair");
    const doc = (await deluxe())!;
    assert.deepEqual(doc.inMaintanance, [{ roomNumber: "102", Message: "AC repair", start: "2026-12-08", end: "2026-12-09" }]);
    // the 8th had 1 left -> 0; the 9th had no entry -> noOfRooms - 1 = 1
    assert.deepEqual(doc.inventoryStatus, { "2026-12-08": 0, "2026-12-09": 1 });
    // nothing else on the room changed
    assert.deepEqual(doc.changedPrice, { "2026-12-31": "9000" });
  });

  it("refuses to block a booked or blocked room", async () => {
    await assert.rejects(service.addBlock(owner, HID, "101", "2026-12-11", "2026-12-11", "x"), { code: "ROOM_NOT_FREE" });
    await assert.rejects(service.addBlock(owner, HID, "301", "2026-12-21", "2026-12-22", "x"), { code: "ROOM_NOT_FREE" });
    // the checkout day is free, and a cancelled stay never takes a room
    await service.addBlock(owner, HID, "101", "2026-12-12", "2026-12-12", "Deep clean");
    await service.addBlock(owner, HID, "102", "2026-12-14", "2026-12-15", "Deep clean");
  });

  it("removes exactly that block and gives the stock back (days without an entry stay without one)", async () => {
    await service.addBlock(owner, HID, "102", "2026-12-08", "2026-12-09", "AC repair");
    await mongoose.connection.collection("Rooms").updateOne({ ndid: NDID, roomType: "1" }, { $unset: { "inventoryStatus.2026-12-09": 1 } });
    await service.removeBlock(owner, HID, { roomNumber: "102", reason: "AC repair", start: "2026-12-08", end: "2026-12-09" });
    const doc = (await deluxe())!;
    assert.deepEqual(doc.inMaintanance, []);
    assert.deepEqual(doc.inventoryStatus, { "2026-12-08": 1 });
    await assert.rejects(service.removeBlock(owner, HID, { roomNumber: "102", reason: "AC repair", start: "2026-12-08", end: "2026-12-09" }), { code: "BLOCK_NOT_FOUND" });
  });

  it("moves a block to another room and nights, same length", async () => {
    const moved = await service.moveBlock(owner, HID, { roomNumber: "301", reason: "Paint", start: "2026-12-20", end: "2026-12-21" }, "102", "2026-12-24");
    assert.deepEqual(moved, { roomNumber: "102", reason: "Paint", start: "2026-12-24", end: "2026-12-25" });
    assert.deepEqual((await rooms().findOne({ roomType: "3" }))!.inMaintanance, []);
    assert.equal((await deluxe())!.inMaintanance.length, 1);
  });

  it("moves a stay to a free room (same nights) and assigns a first room", async () => {
    const moved = await service.moveStay(owner, HID, "B1", "101", "102");
    assert.deepEqual(moved.roomNumbers, ["102"]);
    const b1 = (await bookings().findOne({ bookingId: "B1" }))!;
    assert.deepEqual({ in: b1.checkIn, out: b1.checkOut, total: b1.price.Total, pay: b1.payment.Status }, { in: "2026-12-10", out: "2026-12-12", total: 9000, pay: "SUCCESS" });
    assert.deepEqual((await service.moveStay(owner, HID, "B2", null, "101")).roomNumbers, ["101"]);
    await assert.rejects(service.moveStay(owner, HID, "B3", "102", "101"), { code: "BOOKING_NOT_MOVABLE" });
  });

  it("refuses a move into a taken room", async () => {
    await rooms().updateOne({ roomType: "3" }, { $set: { inMaintanance: [{ roomNumber: "301", Message: "Paint", start: "2026-12-11", end: "2026-12-11" }] } });
    await assert.rejects(service.moveStay(owner, HID, "B1", "101", "301"), { code: "ROOM_NOT_FREE" });
  });

  it("who may: reading needs the property; changes need the owner or Front desk access", async () => {
    const desk = ctx(false, [{ hid: HID, perms: ["frontDesk"] }]);
    const leads = ctx(false, [{ hid: HID, perms: ["enquiriesManagement"] }]);
    assert.equal((await service.view(leads, HID, "2026-12-01")).rooms.length, 2);
    await assert.rejects(service.addBlock(leads, HID, "102", "2026-12-08", "2026-12-08", "x"), { code: "PERMISSION_DENIED" });
    await service.addBlock(desk, HID, "102", "2026-12-08", "2026-12-08", "x");
    await assert.rejects(service.view(ctx(false, []), HID, "2026-12-01"), { code: "PROPERTY_ACCESS_DENIED" });
  });

  describe("changing a stay's nights (moved, extended, shortened)", () => {
    // the booking engine's prices: 4,000 a night for Deluxe + 12% tax
    const priced: { slot: string; qty: number }[][] = [];
    const pricing = async (_n: string, _h: string, checkIn: string, checkOut: string, booked: { slot: string; qty: number }[]) => {
      priced.push(booked);
      const nights = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86_400_000);
      const principal = booked.reduce((s, b) => s + b.qty * nights * 4000, 0);
      return { principal, tax: principal * 0.12, total: principal * 1.12 };
    };
    const desk = new FrontDeskService(new FrontDeskRepository(), pricing, () => new Date("2026-12-11T06:00:00Z"));

    it("extends the check-out: re-priced, paid amount kept, status follows it, stock taken for the new nights only", async () => {
      // B1: 10th-12th, paid 9,000 in full; one more night
      const after = await desk.changeStay(owner, HID, "B1", { checkIn: "2026-12-10", checkOut: "2026-12-13" });
      assert.equal(after.checkOut, "2026-12-13");
      const b1 = (await bookings().findOne({ bookingId: "B1" }))!;
      assert.deepEqual(b1.price, { Total: 13440, amountPay: 9000, Principal: 12000, Tax: 1440 });
      assert.equal(b1.payment.Status, "ADVANCED");
      assert.equal(b1.stayChanges.length, 1);
      assert.deepEqual(b1.stayChanges[0].from, { checkIn: "2026-12-10", checkOut: "2026-12-12", roomNumbers: ["101"], total: 9000 });
      assert.equal(b1.stayChanges[0].by, "x@lake.test");
      // only the 12th is new: no entry yet -> 2 rooms - 1
      assert.deepEqual((await deluxe())!.inventoryStatus, { "2026-12-08": 1, "2026-12-12": 1 });
    });

    it("moves a stay to other nights and room; the nights it leaves get their room back", async () => {
      await rooms().updateOne({ roomType: "1" }, { $set: { "inventoryStatus.2026-12-10": 1, "inventoryStatus.2026-12-11": "1" } });
      await desk.changeStay(owner, HID, "B1", { checkIn: "2026-12-11", checkOut: "2026-12-13", fromRoom: "101", toRoom: "102" });
      const b1 = (await bookings().findOne({ bookingId: "B1" }))!;
      assert.deepEqual([b1.checkIn, b1.checkOut, b1.roomNumbers], ["2026-12-11", "2026-12-13", ["102"]]);
      assert.deepEqual((await deluxe())!.inventoryStatus, { "2026-12-08": 1, "2026-12-10": 2, "2026-12-11": "1", "2026-12-12": 1 });
    });

    it("a stay with nothing paid keeps its status; a shorter paid stay is a refund", async () => {
      await desk.changeStay(owner, HID, "B2", { checkIn: "2026-12-14", checkOut: "2026-12-16" });
      assert.equal((await bookings().findOne({ bookingId: "B2" }))!.payment.Status, "ADVANCED");
      await bookings().updateOne({ bookingId: "B1" }, { $set: { checkOut: "2026-12-13", "price.amountPay": 20000 } });
      await desk.changeStay(owner, HID, "B1", { checkIn: "2026-12-10", checkOut: "2026-12-12" });
      assert.equal((await bookings().findOne({ bookingId: "B1" }))!.payment.Status, "REFUND");
    });

    it("refuses taken rooms, an in-house arrival change, cancelled stays and bad dates", async () => {
      await rooms().updateOne({ roomType: "1" }, { $set: { inMaintanance: [{ roomNumber: "101", Message: "Leak", start: "2026-12-12", end: "2026-12-12" }] } });
      await assert.rejects(desk.changeStay(owner, HID, "B1", { checkIn: "2026-12-10", checkOut: "2026-12-13" }), { code: "ROOM_NOT_FREE" });
      await bookings().updateOne({ bookingId: "B1" }, { $set: { isCheckedIn: true } });
      await assert.rejects(desk.changeStay(owner, HID, "B1", { checkIn: "2026-12-09", checkOut: "2026-12-12" }), { code: "BOOKING_IN_HOUSE" });
      await assert.rejects(desk.changeStay(owner, HID, "B3", { checkIn: "2026-12-14", checkOut: "2026-12-17" }), { code: "BOOKING_NOT_MOVABLE" });
      await assert.rejects(desk.changeStay(owner, HID, "B1", { checkIn: "2026-12-12", checkOut: "2026-12-12" }), { code: "STAY_DATES_INVALID" });
      await assert.rejects(desk.changeStay(ctx(false, [{ hid: HID, perms: ["cms"] }]), HID, "B1", { checkIn: "2026-12-10", checkOut: "2026-12-11" }), { code: "PERMISSION_DENIED" });
    });

    it("an in-house guest's check-out can still be extended; without prices the total stays", async () => {
      await bookings().updateOne({ bookingId: "B1" }, { $set: { isCheckedIn: true } });
      const plain = new FrontDeskService(new FrontDeskRepository());
      await plain.changeStay(owner, HID, "B1", { checkIn: "2026-12-10", checkOut: "2026-12-14" });
      const b1 = (await bookings().findOne({ bookingId: "B1" }))!;
      assert.deepEqual([b1.checkOut, b1.price.Total, b1.payment.Status], ["2026-12-14", 9000, "SUCCESS"]);
    });
  });

  it("never touches another account", async () => {
    await service.addBlock(owner, HID, "101", "2026-12-24", "2026-12-24", "x");
    assert.deepEqual((await rooms().findOne({ ndid: "other" }))!.inMaintanance, []);
  });
});
