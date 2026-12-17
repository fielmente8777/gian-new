import mongoose from "mongoose";

import type {
  EmergencyDoc,
  FeedbackDoc,
  FoundBooking,
  FoundRoom,
  GrmPropertySummary,
  GuestRequestDoc,
  GrmSetupDoc,
  GuestRequestsStore,
  RequestFilter,
  RequestStatus,
} from "../types/guest-requests.types.js";

const HIDE = { projection: { _id: 0, __v: 0 } };
const OPEN: RequestStatus[] = ["Pending", "In Progress"];
const BOOKING_FIELDS = {
  bookingId: 1, checkIn: 1, checkOut: 1, roomNumbers: 1, Bookings: 1, "payment.Status": 1, "engine.status": 1,
  isCheckedIn: 1, checked_in: 1, isCheckedOut: 1, checked_out: 1, "guestInfo.guestName": 1, "guestInfo.Phone": 1,
};

/**
 * GRM's collections, kept in HMSBackend's shapes (`requests`, `locationshareds`), and the
 * nexon rows a guest logs in with: Rooms.roomNumbers (rooms of the property) and Bookings.
 * Every read and write is scoped by ndid + hid. HMSBackend listed a hotel's requests by ndid
 * only (every property of the account) and looked rooms up in `roomids`, which has no hotel.
 */
export class GuestRequestsRepository implements GuestRequestsStore {
  private col(name: string) {
    return mongoose.connection.collection(name);
  }

  async hotelName(ndid: string, hid: string): Promise<string | null> {
    const doc = await this.col("BookingEngineData").findOne(
      { ndid, $or: [{ hId: hid }, { [`hotels.${hid}`]: { $exists: true } }] },
      { projection: { "Details.HotelName": 1 } },
    );
    if (!doc) return null;
    return String((doc.Details as { HotelName?: unknown } | undefined)?.HotelName ?? "");
  }

  async findRoom(ndid: string, hid: string, room: string): Promise<FoundRoom | null> {
    const wanted = room.trim().toLowerCase();
    const rows = await this.col("Rooms")
      .find({ ndid, hId: hid }, { projection: { roomNumbers: 1, roomName: 1, roomTypeLabel: 1, roomTypeName: 1 } })
      .limit(50)
      .toArray();
    for (const row of rows) {
      const numbers = Array.isArray(row.roomNumbers) ? row.roomNumbers.map((n: unknown) => String(n)) : [];
      const match = numbers.find((n: string) => n.trim().toLowerCase() === wanted);
      if (match) return { room: match, roomType: String(row.roomTypeLabel || row.roomName || row.roomTypeName || "") };
    }
    return null;
  }

  async findBooking(ndid: string, hid: string, bookingId: string): Promise<FoundBooking | null> {
    const doc = await this.col("Bookings").findOne({ ndid, hId: hid, bookingId }, { projection: BOOKING_FIELDS });
    return doc ? GuestRequestsRepository.toBooking(doc) : null;
  }

  async staysInRoom(ndid: string, hid: string, room: string, day: string): Promise<FoundBooking[]> {
    // dates are "YYYY-MM-DD" text, which sorts like the date
    const docs = await this.col("Bookings")
      .find({ ndid, hId: hid, roomNumbers: { $in: /^\d+$/.test(room) ? [room, Number(room)] : [room] }, checkIn: { $lte: day }, checkOut: { $gte: day } }, { projection: BOOKING_FIELDS })
      .limit(20)
      .toArray();
    return docs.map(GuestRequestsRepository.toBooking).filter((b) => !b.cancelled);
  }

  async checkOutTime(ndid: string, hid: string): Promise<string | null> {
    const doc = await this.col("booking_engine_settings").findOne({ ndid, hid }, { projection: { "settings.checkOutTime": 1 } });
    const time = (doc?.settings as { checkOutTime?: unknown } | undefined)?.checkOutTime;
    return typeof time === "string" ? time : null;
  }

  private static toBooking(doc: Record<string, unknown>): FoundBooking {
    const lines = Array.isArray(doc.Bookings) ? (doc.Bookings as { RoomName?: unknown; RoomType?: unknown; Qty?: unknown }[]) : [];
    const booked = lines.find((l) => Number(l.Qty) > 0);
    const status = String((doc.payment as { Status?: unknown } | undefined)?.Status ?? "");
    const guest = (doc.guestInfo ?? {}) as { guestName?: unknown; Phone?: unknown };
    const yes = (v: unknown) => v === true || String(v).toLowerCase() === "true";
    return {
      bookingId: String(doc.bookingId),
      checkIn: String(doc.checkIn ?? ""),
      checkOut: String(doc.checkOut ?? ""),
      cancelled: /cancel/i.test(status) || (doc.engine as { status?: string } | undefined)?.status === "cancelled",
      checkedIn: yes(doc.isCheckedIn) || yes(doc.checked_in),
      checkedOut: yes(doc.isCheckedOut) || yes(doc.checked_out),
      roomNumbers: Array.isArray(doc.roomNumbers) ? doc.roomNumbers.map((n: unknown) => String(n)) : [],
      roomType: String(booked?.RoomName ?? booked?.RoomType ?? ""),
      guestName: String(guest.guestName ?? ""),
      phone: String(guest.Phone ?? ""),
    };
  }

  async saveFeedback(doc: FeedbackDoc): Promise<void> {
    const { createdAt, ...rest } = doc;
    await this.col("guest_feedback").updateOne(
      { ndid: doc.ndid, hid: doc.hid, bookingId: doc.bookingId },
      { $set: rest, $setOnInsert: { createdAt } },
      { upsert: true },
    );
  }

  async feedback(ndid: string, hid: string, skip: number, limit: number): Promise<{ items: FeedbackDoc[]; total: number; average: number | null }> {
    const col = this.col("guest_feedback");
    const [items, total, avg] = await Promise.all([
      col.find({ ndid, hid }, HIDE).sort({ updatedAt: -1, _id: -1 }).skip(skip).limit(limit).toArray(),
      col.countDocuments({ ndid, hid }),
      col.aggregate([{ $match: { ndid, hid } }, { $group: { _id: null, average: { $avg: "$rating" } } }]).toArray(),
    ]);
    const average = typeof avg[0]?.average === "number" ? Math.round(avg[0].average * 10) / 10 : null;
    return { items: items as unknown as FeedbackDoc[], total, average };
  }

  async insertRequest(doc: GuestRequestDoc): Promise<void> {
    await this.col("requests").insertOne({ ...doc });
  }

  async requests(ndid: string, hid: string, f: RequestFilter): Promise<{ items: GuestRequestDoc[]; total: number }> {
    const query: Record<string, unknown> = { ndid, hid };
    if (f.status) query.status = f.status;
    if (f.phone) query.guestPhoneNumber = f.phone;
    const [items, total] = await Promise.all([
      this.col("requests").find(query, HIDE).sort({ createdAt: -1, _id: -1 }).skip(f.skip).limit(f.limit).toArray(),
      this.col("requests").countDocuments(query),
    ]);
    return { items: items as unknown as GuestRequestDoc[], total };
  }

  async openRequests(ndid: string, hid: string, phone: string): Promise<number> {
    return this.col("requests").countDocuments({ ndid, hid, guestPhoneNumber: phone, status: { $in: OPEN } });
  }

  async setStatus(ndid: string, hid: string, requestId: string, status: RequestStatus, at: Date): Promise<GuestRequestDoc | null> {
    const doc = await this.col("requests").findOneAndUpdate(
      { ndid, hid, requestId },
      { $set: { status, updatedAt: at } },
      { returnDocument: "after", ...HIDE },
    );
    return doc as unknown as GuestRequestDoc | null;
  }

  async insertEmergency(doc: EmergencyDoc): Promise<void> {
    await this.col("locationshareds").insertOne({ ...doc });
  }

  async emergencies(ndid: string, hid: string, limit: number): Promise<EmergencyDoc[]> {
    const docs = await this.col("locationshareds").find({ ndid, hid }, HIDE).sort({ createdAt: -1, _id: -1 }).limit(limit).toArray();
    return docs as unknown as EmergencyDoc[];
  }

  async lastEmergency(ndid: string, hid: string, phone: string): Promise<Date | null> {
    const doc = await this.col("locationshareds").findOne({ ndid, hid, guestPhoneNumber: phone }, { sort: { createdAt: -1 }, projection: { createdAt: 1 } });
    return doc?.createdAt instanceof Date ? doc.createdAt : null;
  }

  async summary(): Promise<GrmPropertySummary[]> {
    const [requests, alerts] = await Promise.all([
      this.col("requests")
        .aggregate([
          {
            $group: {
              _id: { ndid: "$ndid", hid: "$hid" },
              requests: { $sum: 1 },
              pending: { $sum: { $cond: [{ $eq: ["$status", "Pending"] }, 1, 0] } },
              inProgress: { $sum: { $cond: [{ $eq: ["$status", "In Progress"] }, 1, 0] } },
              completed: { $sum: { $cond: [{ $eq: ["$status", "Completed"] }, 1, 0] } },
              cancelled: { $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] } },
              lastRequestAt: { $max: "$createdAt" },
            },
          },
        ])
        .toArray(),
      this.col("locationshareds")
        .aggregate([{ $group: { _id: { ndid: "$ndid", hid: "$hid" }, emergencies: { $sum: 1 }, lastEmergencyAt: { $max: "$createdAt" } } }])
        .toArray(),
    ]);
    const byProperty = new Map<string, GrmPropertySummary>();
    const entry = (id: { ndid?: unknown; hid?: unknown }) => {
      const ndid = String(id.ndid ?? ""), hid = String(id.hid ?? "");
      const key = `${ndid}|${hid}`;
      let row = byProperty.get(key);
      if (!row) {
        row = { ndid, hid, requests: 0, pending: 0, inProgress: 0, completed: 0, cancelled: 0, lastRequestAt: null, emergencies: 0, lastEmergencyAt: null };
        byProperty.set(key, row);
      }
      return row;
    };
    for (const r of requests) {
      Object.assign(entry(r._id), {
        requests: r.requests, pending: r.pending, inProgress: r.inProgress, completed: r.completed, cancelled: r.cancelled,
        lastRequestAt: r.lastRequestAt instanceof Date ? r.lastRequestAt : null,
      });
    }
    for (const a of alerts) Object.assign(entry(a._id), { emergencies: a.emergencies, lastEmergencyAt: a.lastEmergencyAt instanceof Date ? a.lastEmergencyAt : null });
    return [...byProperty.values()].filter((r) => r.ndid && r.hid).sort((a, b) => b.pending + b.inProgress - (a.pending + a.inProgress) || b.requests - a.requests);
  }

  /** made on start: the lists the dashboard and the guest site read */
  async setup(ndid: string, hid: string): Promise<GrmSetupDoc | null> {
    return (await this.col("grm_settings").findOne({ ndid, hid }, HIDE)) as GrmSetupDoc | null;
  }

  async saveSetup(doc: GrmSetupDoc): Promise<void> {
    await this.col("grm_settings").updateOne({ ndid: doc.ndid, hid: doc.hid }, { $set: doc }, { upsert: true });
  }

  async ensureIndexes(): Promise<void> {
    await this.col("grm_settings").createIndex({ ndid: 1, hid: 1 }, { unique: true });
    await this.col("requests").createIndex({ ndid: 1, hid: 1, createdAt: -1 });
    await this.col("requests").createIndex({ ndid: 1, hid: 1, guestPhoneNumber: 1 });
    await this.col("locationshareds").createIndex({ ndid: 1, hid: 1, createdAt: -1 });
    await this.col("guest_feedback").createIndex({ ndid: 1, hid: 1, bookingId: 1 }, { unique: true });
    await this.col("guest_feedback").createIndex({ ndid: 1, hid: 1, updatedAt: -1 });
  }
}
