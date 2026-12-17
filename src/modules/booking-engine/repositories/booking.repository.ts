import mongoose from "mongoose";

import { isAllHotels } from "../domain/scope.js";

import type {
  BookingStatus,
  CancellationTerms,
  GuestDetails,
  Paise,
  PaymentOption,
  PaymentPlan,
  QuoteLine,
  QuoteRequest,
} from "../types/engine.types.js";

/** What gian-new keeps about an engine booking, inside nexon's Bookings document (field `engine`). */
export interface EngineBookingData {
  version: 1;
  status: BookingStatus;
  accessTokenHash: string;
  /** the access tokens handed out (a retried create gets a fresh one), hashed */
  accessTokenHashes: string[];
  idempotencyKey: string | null;
  phoneDigits: string;
  paymentOption: PaymentOption;
  payNow: Paise;
  paid: Paise;
  request: QuoteRequest;
  quote: {
    /** the promo code that was applied, if any */
    promo?: { code: string; applied: boolean; message: string };
    lines: QuoteLine[];
    subtotal: Paise;
    discount: Paise;
    tax: Paise;
    taxLabel: string;
    total: Paise;
    cancellation: CancellationTerms & { chargeAfterDeadline?: Paise };
    paymentPlans: PaymentPlan[];
  };
  guest: GuestDetails;
  /** room slot → how many, for giving rooms back */
  slots: Record<string, number>;
  /** true once the rooms were taken off the inventory */
  roomsTaken: boolean;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  lastPaymentCheckAt: Date | null;
  createdAt: Date;
  /** when the current Razorpay order was made (the payment window counts from here) */
  orderAt: Date;
  /** set when the payment came in after the rooms had run out */
  inventoryShort?: boolean;
  confirmedAt: Date | null;
  cancelledAt: Date | null;
  cancelReason: string | null;
  cancelOtp: { hash: string; expiresAt: Date; attempts: number; sentAt: Date } | null;
}

/** A nexon Bookings document made by the new engine. */
export interface BookingDoc {
  ndid: string;
  hId: string;
  bookingId: string;
  checkIn: string;
  checkOut: string;
  guestInfo: { guestName: string; EmailId: string; Phone: string; [key: string]: unknown };
  engine: EngineBookingData;
  [key: string]: unknown;
}

export interface BookingStore {
  /** nexon's booking id for today: "B" + yyyymmdd + 5-digit count, made unique. */
  nextRef(now: Date): Promise<string>;
  insert(doc: BookingDoc): Promise<void>;
  byRef(ndid: string, ref: string): Promise<BookingDoc | null>;
  byIdempotencyKey(ndid: string, key: string): Promise<BookingDoc | null>;
  /** Atomic: only changes a booking whose engine.status is one of `from`. */
  update(ndid: string, ref: string, from: BookingStatus[], set: Record<string, unknown>): Promise<boolean>;
  /** Unconditional field changes (payment check times). */
  touch(ndid: string, ref: string, set: Record<string, unknown>): Promise<void>;
  forPhone(ndid: string, phoneDigits: string): Promise<BookingDoc[]>;
  /** Gives the stay free room numbers of its room types, so the front desk calendar shows it. */
  assignRooms(doc: BookingDoc): Promise<string[]>;
}

/** nexon's `Bookings` collection: the dashboard and front desk read engine bookings from here. */
export class BookingRepository implements BookingStore {
  private get bookings() {
    return mongoose.connection.collection("Bookings");
  }

  async nextRef(now: Date): Promise<string> {
    const day = now.toISOString().slice(0, 10);
    // nexon counts the day's bookings by their bookingDate text ("YYYY-MM-DD hh:mm:ss")
    const count = await this.bookings.countDocuments({ bookingDate: { $gte: `${day} 00:00`, $lte: `${day} 23:59` } });
    const prefix = `B${day.replace(/-/g, "")}`;
    for (let n = count + 1; n < count + 200; n++) {
      const ref = `${prefix}${String(n).padStart(5, "0")}`;
      if (!(await this.bookings.findOne({ bookingId: ref }, { projection: { _id: 1 } }))) return ref;
    }
    return `${prefix}${String(Date.now() % 100_000).padStart(5, "0")}`;
  }

  async insert(doc: BookingDoc): Promise<void> {
    await this.bookings.insertOne({ ...doc });
  }

  async byRef(ndid: string, ref: string): Promise<BookingDoc | null> {
    return (await this.bookings.findOne({ ...(isAllHotels(ndid) ? {} : { ndid }), bookingId: ref, engine: { $exists: true } })) as unknown as BookingDoc | null;
  }

  async byIdempotencyKey(ndid: string, key: string): Promise<BookingDoc | null> {
    return (await this.bookings.findOne({ ndid, "engine.idempotencyKey": key })) as unknown as BookingDoc | null;
  }

  async update(ndid: string, ref: string, from: BookingStatus[], set: Record<string, unknown>): Promise<boolean> {
    const r = await this.bookings.updateOne({ ndid, bookingId: ref, "engine.status": { $in: from } }, { $set: set });
    return r.modifiedCount === 1;
  }

  async touch(ndid: string, ref: string, set: Record<string, unknown>): Promise<void> {
    await this.bookings.updateOne({ ndid, bookingId: ref, engine: { $exists: true } }, { $set: set });
  }

  /**
   * The first free room numbers of each booked type: not blocked, and not held by another stay on
   * those nights. Two bookings confirmed at the same moment may pick the same room, so each looks
   * again after writing: whoever finds a clash gives its rooms up and picks anew. Rooms that can't
   * be found are left out (the front desk lists the stay as not assigned).
   */
  async assignRooms(doc: BookingDoc): Promise<string[]> {
    const me = { ndid: doc.ndid, bookingId: doc.bookingId };
    const overlapping = {
      ndid: doc.ndid,
      hId: doc.hId,
      bookingId: { $ne: doc.bookingId },
      checkIn: { $lt: doc.checkOut },
      checkOut: { $gt: doc.checkIn },
      "payment.Status": { $nin: ["CANCELLED", "CANCELED", "Cancelled", "cancelled"] },
    };
    const types = await mongoose.connection
      .collection("Rooms")
      .find({ ndid: doc.ndid, hId: doc.hId }, { projection: { roomType: 1, roomNumbers: 1, inMaintanance: 1 } })
      .limit(50)
      .toArray();
    for (let attempt = 0; attempt < 5; attempt++) {
      const others = await this.bookings.find(overlapping, { projection: { roomNumbers: 1 } }).limit(2000).toArray();
      const held = new Set(others.flatMap((b) => (Array.isArray(b.roomNumbers) ? b.roomNumbers.map(String) : [])));
      const picked: string[] = [];
      for (const type of types) {
        const blocks = (Array.isArray(type.inMaintanance) ? type.inMaintanance : []) as { roomNumber?: unknown; start?: unknown; end?: unknown }[];
        // a block's last night is included
        for (const b of blocks) if (String(b?.start) < doc.checkOut && String(b?.end) >= doc.checkIn) held.add(String(b.roomNumber));
        const numbers = (Array.isArray(type.roomNumbers) ? type.roomNumbers : []).map(String);
        picked.push(...numbers.filter((n) => !held.has(n) && !picked.includes(n)).slice(0, doc.engine.slots[String(type.roomType)] ?? 0));
      }
      if (!picked.length) return [];
      const set = await this.bookings.updateOne({ ...me, "engine.status": "confirmed", roomNumbers: { $size: 0 } }, { $set: { roomNumbers: picked } });
      if (set.modifiedCount !== 1) return []; // cancelled meanwhile, or the hotel gave it rooms itself
      if (!(await this.bookings.findOne({ ...overlapping, roomNumbers: { $in: picked } }, { projection: { _id: 1 } }))) return picked;
      await this.bookings.updateOne({ ...me, roomNumbers: picked }, { $set: { roomNumbers: [] } });
      await new Promise((r) => setTimeout(r, Math.random() * 80));
    }
    return [];
  }

  async forPhone(ndid: string, phoneDigits: string): Promise<BookingDoc[]> {
    return (await this.bookings
      .find({ ...(isAllHotels(ndid) ? {} : { ndid }), "engine.phoneDigits": phoneDigits })
      .sort({ _id: -1 })
      .limit(100)
      .toArray()) as unknown as BookingDoc[];
  }
}
