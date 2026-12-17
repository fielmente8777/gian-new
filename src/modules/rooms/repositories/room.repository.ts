import mongoose, { Types } from "mongoose";

import type { PropertyKey, RoomDocument, RoomStore } from "../types/rooms.types.js";

/**
 * nexon's `Rooms` collection, shared with nexon and the live booking engine (phase 1). Every
 * query is scoped to the account and the property (`ndid` + `hId`); writes $set named fields
 * only, so fields gian-new doesn't know (adultPricing, inventoryStatus, …) are never touched.
 */
export class RoomRepository implements RoomStore {
  private get rooms() {
    return mongoose.connection.collection("Rooms");
  }

  private static scope({ ndid, hid }: PropertyKey, id?: string): Record<string, unknown> {
    const filter: Record<string, unknown> = { ndid, hId: hid };
    if (id !== undefined) filter._id = Types.ObjectId.isValid(id) ? new Types.ObjectId(id) : null;
    return filter;
  }

  async list(key: PropertyKey): Promise<RoomDocument[]> {
    const docs = await this.rooms.find(RoomRepository.scope(key)).toArray();
    // in slot order, as the live engine lists them
    return (docs as unknown as RoomDocument[]).sort((a, b) => Number(a.roomType) - Number(b.roomType));
  }

  async findById(key: PropertyKey, id: string): Promise<RoomDocument | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return (await this.rooms.findOne(RoomRepository.scope(key, id))) as unknown as RoomDocument | null;
  }

  async insert(doc: Record<string, unknown>): Promise<string> {
    const result = await this.rooms.insertOne(doc);
    return result.insertedId.toString();
  }

  async update(key: PropertyKey, id: string, set: Record<string, unknown>): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    const result = await this.rooms.updateOne(RoomRepository.scope(key, id), { $set: set });
    return result.matchedCount === 1;
  }

  async remove(key: PropertyKey, id: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id)) return false;
    return (await this.rooms.deleteOne(RoomRepository.scope(key, id))).deletedCount === 1;
  }

  async slotUsers(key: PropertyKey, slot: string): Promise<string[]> {
    const docs = await this.rooms.find({ ...RoomRepository.scope(key), roomType: slot }, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray();
    return docs.map((d) => d._id.toString());
  }

  async upcomingBookings({ ndid, hid }: PropertyKey, slot: string, fromDay: string): Promise<number> {
    // nexon stores the dates as "YYYY-MM-DD" text, which sorts like a date
    return mongoose.connection.collection("Bookings").countDocuments({
      ndid,
      hId: hid,
      checkOut: { $gte: fromDay },
      Bookings: { $elemMatch: { RoomType: slot, Qty: { $gt: 0 } } },
    });
  }
}
