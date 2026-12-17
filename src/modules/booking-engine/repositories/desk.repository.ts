import mongoose from "mongoose";

import type { NexonRoom } from "../domain/nexon-hotel.js";
import type { ISODate } from "../types/engine.types.js";

type Doc = Record<string, unknown>;

/** A room type as the price and inventory calendar reads it. */
export type DeskRoom = NexonRoom & { roomName?: unknown; roomTypeLabel?: unknown };

/** Which bookings the hotel's list shows. */
export interface BookingFilter {
  /** nexon payment.Status values (any of) */
  statuses?: string[];
  /** stays that have at least one night in [from, to] */
  from?: ISODate;
  to?: ISODate;
  ref?: string;
  /** room type slot booked (Bookings[].RoomType with Qty > 0) */
  slot?: string;
  skip: number;
  limit: number;
}

/** nexon's meal plans (`Meal_Packages`) and holiday packages (`Ads_Packages`). */
export type PackageKind = "meal" | "holiday";

export interface DeskStore {
  rooms(ndid: string, hid: string): Promise<DeskRoom[]>;
  /** $set changedPrice.<date> for each date; with `dropWeekendFormat` also isWeekendFormat false. False when the room type isn't there. */
  setPrices(ndid: string, hid: string, slot: string, prices: Record<ISODate, number>, dropWeekendFormat: boolean): Promise<boolean>;
  /** $set inventoryStatus.<date> for each date. False when the room type isn't there. */
  setInventory(ndid: string, hid: string, slot: string, left: Record<ISODate, number>): Promise<boolean>;
  bookings(ndid: string, hid: string, filter: BookingFilter): Promise<{ items: Doc[]; total: number }>;
  booking(ndid: string, hid: string, ref: string): Promise<Doc | null>;
  packages(kind: PackageKind, ndid: string, hid: string): Promise<Doc[]>;
  package(kind: PackageKind, ndid: string, hid: string, id: string): Promise<Doc | null>;
  /** ids made today with this prefix ("PLAN20261217"), to number the next one */
  packageIdsLike(kind: PackageKind, prefix: string): Promise<string[]>;
  insertPackage(kind: PackageKind, doc: Doc): Promise<void>;
  updatePackage(kind: PackageKind, ndid: string, hid: string, id: string, set: Doc): Promise<boolean>;
  deletePackage(kind: PackageKind, ndid: string, hid: string, id: string): Promise<boolean>;
  /** a lead of this property (ContactUs) by its _id or nexon's guest_id */
  lead(ndid: string, hid: string, by: { leadId?: string; guestId?: string }): Promise<DeskLead | null>;
  /** $set on that lead (it became Converted) */
  updateLead(ndid: string, hid: string, id: mongoose.Types.ObjectId, set: Doc): Promise<void>;
  insertBooking(doc: Doc): Promise<void>;
}

/** What a dashboard booking remembers of the lead it came from. */
export interface DeskLead {
  _id: mongoose.Types.ObjectId;
  status?: string;
  created_from?: string;
  assignee?: string;
  assigneeEmail?: string;
  assigneeNumber?: string;
  convertedBy?: string | null;
}

/** where each kind lives in nexon, and its id field */
export const PACKAGE_COLLECTIONS: Record<PackageKind, { collection: string; idField: string }> = {
  meal: { collection: "Meal_Packages", idField: "planId" },
  holiday: { collection: "Ads_Packages", idField: "packageId" },
};

/** gian-new's own engine fields on a booking that never leave the server */
const BOOKING_SECRETS = { _id: 0, "engine.accessTokenHash": 0, "engine.accessTokenHashes": 0, "engine.idempotencyKey": 0 };

/**
 * The hotel side of the booking engine over nexon's collections, in nexon's shapes, so the old
 * engine and the dashboard keep working: Rooms (changedPrice, inventoryStatus), Bookings,
 * Meal_Packages, Ads_Packages. Every read and write is scoped by ndid + hId. Writes set only the
 * named fields, never a whole object: nexon replaced the whole inventoryStatus on each save, which
 * could undo rooms the engine had just taken.
 */
export class DeskRepository implements DeskStore {
  private col(name: string) {
    return mongoose.connection.collection(name);
  }

  async rooms(ndid: string, hid: string): Promise<DeskRoom[]> {
    const docs = await this.col("Rooms")
      .find(
        { ndid, hId: hid },
        {
          projection: {
            roomType: 1, roomName: 1, roomTypeLabel: 1, noOfRooms: 1, adult: 1, child: 1, price: 1,
            isWeekendFormat: 1, changedPrice: 1, inventoryStatus: 1,
          },
        },
      )
      .limit(50)
      .toArray();
    return (docs as unknown as DeskRoom[]).sort((a, b) => Number(a.roomType) - Number(b.roomType));
  }

  async setPrices(ndid: string, hid: string, slot: string, prices: Record<ISODate, number>, dropWeekendFormat: boolean): Promise<boolean> {
    const set: Doc = Object.fromEntries(Object.entries(prices).map(([date, price]) => [`changedPrice.${date}`, price]));
    if (dropWeekendFormat) set.isWeekendFormat = false;
    // an old row may hold changedPrice: null, which a dotted $set can't go into
    await this.col("Rooms").updateOne({ ndid, hId: hid, roomType: slot, changedPrice: null }, { $set: { changedPrice: {} } });
    return (await this.col("Rooms").updateOne({ ndid, hId: hid, roomType: slot }, { $set: set })).matchedCount === 1;
  }

  async setInventory(ndid: string, hid: string, slot: string, left: Record<ISODate, number>): Promise<boolean> {
    const set: Doc = Object.fromEntries(Object.entries(left).map(([date, n]) => [`inventoryStatus.${date}`, n]));
    await this.col("Rooms").updateOne({ ndid, hId: hid, roomType: slot, inventoryStatus: null }, { $set: { inventoryStatus: {} } });
    return (await this.col("Rooms").updateOne({ ndid, hId: hid, roomType: slot }, { $set: set })).matchedCount === 1;
  }

  async bookings(ndid: string, hid: string, f: BookingFilter): Promise<{ items: Doc[]; total: number }> {
    const query: Doc = { ndid, hId: hid };
    if (f.statuses?.length) query["payment.Status"] = { $in: f.statuses };
    if (f.ref) query.bookingId = f.ref;
    if (f.slot) query.Bookings = { $elemMatch: { RoomType: f.slot, Qty: { $gt: 0 } } };
    // dates are stored as "YYYY-MM-DD" text, which sorts like the date
    if (f.to) query.checkIn = { $lte: f.to };
    if (f.from) query.checkOut = { $gt: f.from };
    const bookings = this.col("Bookings");
    const [items, total] = await Promise.all([
      bookings.find(query, { projection: BOOKING_SECRETS }).sort({ _id: -1 }).skip(f.skip).limit(f.limit).toArray(),
      bookings.countDocuments(query),
    ]);
    return { items: items as Doc[], total };
  }

  async booking(ndid: string, hid: string, ref: string): Promise<Doc | null> {
    return (await this.col("Bookings").findOne({ ndid, hId: hid, bookingId: ref }, { projection: BOOKING_SECRETS })) as Doc | null;
  }

  async packages(kind: PackageKind, ndid: string, hid: string): Promise<Doc[]> {
    const { collection } = PACKAGE_COLLECTIONS[kind];
    return (await this.col(collection).find({ ndid, hId: hid }, { projection: { _id: 0 } }).sort({ _id: -1 }).limit(100).toArray()) as Doc[];
  }

  async package(kind: PackageKind, ndid: string, hid: string, id: string): Promise<Doc | null> {
    const { collection, idField } = PACKAGE_COLLECTIONS[kind];
    return (await this.col(collection).findOne({ ndid, hId: hid, [idField]: id }, { projection: { _id: 0 } })) as Doc | null;
  }

  async packageIdsLike(kind: PackageKind, prefix: string): Promise<string[]> {
    const { collection, idField } = PACKAGE_COLLECTIONS[kind];
    const docs = await this.col(collection)
      .find({ [idField]: { $regex: `^${prefix}\\d+$` } }, { projection: { _id: 0, [idField]: 1 } })
      .limit(10_000)
      .toArray();
    return docs.map((d) => String(d[idField]));
  }

  async insertPackage(kind: PackageKind, doc: Doc): Promise<void> {
    await this.col(PACKAGE_COLLECTIONS[kind].collection).insertOne({ ...doc });
  }

  async updatePackage(kind: PackageKind, ndid: string, hid: string, id: string, set: Doc): Promise<boolean> {
    const { collection, idField } = PACKAGE_COLLECTIONS[kind];
    return (await this.col(collection).updateOne({ ndid, hId: hid, [idField]: id }, { $set: set })).matchedCount === 1;
  }

  async lead(ndid: string, hid: string, by: { leadId?: string; guestId?: string }): Promise<DeskLead | null> {
    const filter = by.leadId ? { _id: new mongoose.Types.ObjectId(by.leadId) } : by.guestId ? { guest_id: by.guestId } : null;
    if (!filter) return null;
    return (await this.col("ContactUs").findOne(
      { ...filter, ndid, hId: hid },
      { projection: { status: 1, created_from: 1, assignee: 1, assigneeEmail: 1, assigneeNumber: 1, convertedBy: 1 } },
    )) as DeskLead | null;
  }

  async updateLead(ndid: string, hid: string, id: mongoose.Types.ObjectId, set: Doc): Promise<void> {
    await this.col("ContactUs").updateOne({ _id: id, ndid, hId: hid }, { $set: set });
  }

  async insertBooking(doc: Doc): Promise<void> {
    await this.col("Bookings").insertOne({ ...doc });
  }

  async deletePackage(kind: PackageKind, ndid: string, hid: string, id: string): Promise<boolean> {
    const { collection, idField } = PACKAGE_COLLECTIONS[kind];
    return (await this.col(collection).deleteOne({ ndid, hId: hid, [idField]: id })).deletedCount === 1;
  }
}
