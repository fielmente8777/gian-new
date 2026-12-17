import mongoose from "mongoose";

import type { BookingRow, FrontDeskStore, PropertyKey, RoomRow, StayChange, StoredBlock } from "../types/front-desk.types.js";

const BOOKING_FIELDS = {
  _id: 0,
  bookingId: 1,
  checkIn: 1,
  checkOut: 1,
  roomNumbers: 1,
  guestInfo: 1,
  Adults: 1,
  Kids: 1,
  Bookings: 1,
  payment: 1,
  price: 1,
  isCheckedIn: 1,
  checked_in: 1,
  isCheckedOut: 1,
  checked_out: 1,
  createdVia: 1,
};

const stockSet = (stock: Record<string, number>) =>
  Object.fromEntries(Object.entries(stock).map(([day, n]) => [`inventoryStatus.${day}`, n]));

/**
 * nexon's Rooms and Bookings, shared with nexon and the live booking engine. Every query is
 * scoped to the account and the property (ndid + hId), and writes change only the named fields,
 * in nexon's own shapes.
 */
export class FrontDeskRepository implements FrontDeskStore {
  private get roomsCollection() {
    return mongoose.connection.collection("Rooms");
  }

  private get bookingsCollection() {
    return mongoose.connection.collection("Bookings");
  }

  async rooms({ ndid, hid }: PropertyKey): Promise<RoomRow[]> {
    return (await this.roomsCollection
      .find({ ndid, hId: hid }, { projection: { roomType: 1, roomName: 1, roomTypeName: 1, roomTypeLabel: 1, noOfRooms: 1, roomNumbers: 1, inMaintanance: 1, inventoryStatus: 1 } })
      .toArray()) as RoomRow[];
  }

  async bookings({ ndid, hid }: PropertyKey, fromDay: string): Promise<BookingRow[]> {
    // nexon stores the dates as "YYYY-MM-DD" text, which sorts like a date
    return (await this.bookingsCollection
      .find({ ndid, hId: hid, checkOut: { $gte: fromDay } }, { projection: BOOKING_FIELDS })
      .toArray()) as BookingRow[];
  }

  async booking({ ndid, hid }: PropertyKey, bookingId: string): Promise<BookingRow | null> {
    return (await this.bookingsCollection.findOne({ ndid, hId: hid, bookingId }, { projection: BOOKING_FIELDS })) as BookingRow | null;
  }

  async addBlock({ ndid, hid }: PropertyKey, block: StoredBlock, stock: Record<string, number>): Promise<boolean> {
    const result = await this.roomsCollection.updateOne(
      { ndid, hId: hid, roomNumbers: block.roomNumber },
      { $push: { inMaintanance: block }, ...(Object.keys(stock).length ? { $set: stockSet(stock) } : {}) } as never,
    );
    return result.matchedCount === 1;
  }

  async removeBlock({ ndid, hid }: PropertyKey, block: StoredBlock, stock: Record<string, number>): Promise<boolean> {
    const result = await this.roomsCollection.updateOne(
      { ndid, hId: hid, roomNumbers: block.roomNumber, inMaintanance: { $elemMatch: block } },
      { $pull: { inMaintanance: block }, ...(Object.keys(stock).length ? { $set: stockSet(stock) } : {}) } as never,
    );
    return result.modifiedCount === 1;
  }

  async moveBookingRoom({ ndid, hid }: PropertyKey, bookingId: string, fromRoom: string | null, toRoom: string): Promise<boolean> {
    const filter = { ndid, hId: hid, bookingId };
    // as nexon's update-booking does: the old room out, the new room in (the dates stay)
    if (fromRoom) {
      const pulled = await this.bookingsCollection.updateOne({ ...filter, roomNumbers: fromRoom }, { $pull: { roomNumbers: fromRoom } } as never);
      if (pulled.matchedCount !== 1) return false;
    }
    const pushed = await this.bookingsCollection.updateOne(filter, { $push: { roomNumbers: toRoom } } as never);
    return pushed.matchedCount === 1;
  }

  async changeStay(
    { ndid, hid }: PropertyKey,
    bookingId: string,
    expect: { checkIn: string; checkOut: string; roomNumbers: string[] },
    set: Record<string, unknown>,
    change: StayChange,
  ): Promise<boolean> {
    // only the stay as it was read: a second person changing it at the same moment gets "changed meanwhile"
    const rooms = expect.roomNumbers.length ? { $size: expect.roomNumbers.length, $all: expect.roomNumbers } : { $in: [null, []] };
    const result = await this.bookingsCollection.updateOne(
      { ndid, hId: hid, bookingId, checkIn: expect.checkIn, checkOut: expect.checkOut, roomNumbers: rooms },
      { $set: set, $push: { stayChanges: change } } as never,
    );
    return result.matchedCount === 1;
  }

  async shiftStock({ ndid, hid }: PropertyKey, slot: string, take: string[], give: string[], qty: number): Promise<void> {
    if (!(qty > 0) || (!take.length && !give.length)) return;
    const filter = { ndid, hId: hid, roomType: slot };
    const room = await this.roomsCollection.findOne(filter, { projection: { noOfRooms: 1, inventoryStatus: 1 } });
    if (!room) return;
    const units = Math.max(0, Math.floor(Number(room.noOfRooms) || 0));
    // an old row may hold inventoryStatus: null, which a dotted path can't go into
    if (!room.inventoryStatus || typeof room.inventoryStatus !== "object") await this.roomsCollection.updateOne(filter, { $set: { inventoryStatus: {} } });
    // stored as numbers or text; a night not stored yet means every room is free
    const current = (day: string) => ({ $convert: { input: `$inventoryStatus.${day}`, to: "int", onError: units, onNull: units } });
    for (const day of take) {
      await this.roomsCollection.updateOne(filter, [{ $set: { [`inventoryStatus.${day}`]: { $max: [0, { $subtract: [current(day), qty] }] } } }]);
    }
    for (const day of give) {
      // a night never stored already counts every room as free
      await this.roomsCollection.updateOne({ ...filter, [`inventoryStatus.${day}`]: { $exists: true } }, [
        { $set: { [`inventoryStatus.${day}`]: { $min: [units, { $add: [current(day), qty] }] } } },
      ]);
    }
  }
}
