import { randomUUID } from "node:crypto";

import type { GuestPass } from "../domain/guest-pass.js";
import { GuestRequestsError } from "../errors/guest-requests.errors.js";
import type {
  EmergencyDoc,
  GuestClaims,
  GuestRequestDoc,
  GuestRequestsPort,
  GuestRequestsStore,
  RequestedItem,
  RequestStatus,
} from "../types/guest-requests.types.js";

const TIMEZONE = "Asia/Kolkata";
const DAY_MS = 86_400_000;
/** a pass from a room number lasts a day; from a booking, until the end of its check-out day */
const ROOM_PASS_MS = DAY_MS;
/** open requests one guest may have at once (stops a stuck button or a script flooding the desk) */
const MAX_OPEN_REQUESTS = 20;
/** one emergency alert per guest per minute; the first one already reached the hotel */
const EMERGENCY_GAP_MS = 60_000;

export interface GuestLogin {
  ndid: string;
  hid: string;
  /** the room number, or the booking id (B…) */
  reference: string;
  name: string;
  phone: string;
}

export interface NewRequest {
  items: RequestedItem[];
  specialRequest: string;
}

export interface NewEmergency {
  latitude?: number;
  longitude?: number;
  /** what the guest typed, when they don't share their location */
  message?: string;
}

/**
 * GRM: guests in the hotel ask for services and raise emergency alerts from the room QR site;
 * hotel staff see and handle them on the dashboard. Replaces HMSBackend (suspended on Render)
 * over the same collections, and fixes its holes: a guest logs in to their own hotel's room or
 * booking and gets a signed pass; staff routes need a hotel sign-in. See README.md.
 */
export class GuestRequestsService implements GuestRequestsPort {
  constructor(
    private readonly store: GuestRequestsStore,
    private readonly passes: GuestPass,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private static today(now: Date): string {
    return new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  }

  private static addDays(iso: string, days: number): string {
    return new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
  }

  /** the guest site's login: room number or booking id of this property, plus name and phone */
  async login(input: GuestLogin) {
    const now = this.now();
    const hotelName = await this.store.hotelName(input.ndid, input.hid);
    if (hotelName === null) throw GuestRequestsError.propertyNotFound();
    const reference = input.reference.trim();
    let claims: GuestClaims;

    if (/^B\d{9,}$/i.test(reference)) {
      const booking = await this.store.findBooking(input.ndid, input.hid, reference.toUpperCase());
      if (!booking) throw GuestRequestsError.bookingNotFound();
      // the day before check-in (early arrivals) up to the check-out day
      const today = GuestRequestsService.today(now);
      const staying = !booking.cancelled && booking.checkIn && booking.checkOut
        && today >= GuestRequestsService.addDays(booking.checkIn, -1) && today <= booking.checkOut;
      if (!staying) throw GuestRequestsError.notStaying();
      // the pass ends at midnight after check-out day, India time (UTC+5:30)
      const end = Date.parse(`${GuestRequestsService.addDays(booking.checkOut, 1)}T00:00:00+05:30`);
      claims = {
        ndid: input.ndid,
        hid: input.hid,
        room: booking.roomNumbers[0] ?? "",
        roomType: booking.roomType,
        name: input.name,
        phone: input.phone,
        bookingId: booking.bookingId,
        expiresAt: end,
      };
    } else {
      const room = await this.store.findRoom(input.ndid, input.hid, reference);
      if (!room) throw GuestRequestsError.roomNotFound();
      claims = { ndid: input.ndid, hid: input.hid, room: room.room, roomType: room.roomType, name: input.name, phone: input.phone, bookingId: "", expiresAt: now.getTime() + ROOM_PASS_MS };
    }

    return {
      pass: this.passes.issue(claims),
      expiresAt: new Date(claims.expiresAt).toISOString(),
      guest: { name: claims.name, room: claims.room, roomType: claims.roomType, bookingId: claims.bookingId },
      hotel: { name: hotelName },
    };
  }

  /** the guest behind a pass (the X-Guest-Pass header) */
  guest(pass: string | undefined): GuestClaims {
    const claims = this.passes.verify(pass, this.now());
    if (!claims) throw GuestRequestsError.signedOut();
    return claims;
  }

  async createRequest(guest: GuestClaims, input: NewRequest): Promise<GuestRequestDoc> {
    const items = input.items.filter((i) => i.item.trim() && i.quantity > 0);
    if (!items.length && !input.specialRequest.trim()) throw GuestRequestsError.emptyRequest();
    if ((await this.store.openRequests(guest.ndid, guest.hid, guest.phone)) >= MAX_OPEN_REQUESTS) {
      throw GuestRequestsError.tooManyOpen(MAX_OPEN_REQUESTS);
    }
    const at = this.now();
    const doc: GuestRequestDoc = {
      ndid: guest.ndid,
      hid: guest.hid,
      requestId: randomUUID(),
      guestName: guest.name,
      guestPhoneNumber: guest.phone,
      roomNumber: guest.room,
      roomType: guest.roomType,
      requestedItems: items.map((i) => ({ item: i.item.trim(), quantity: i.quantity })),
      specialRequest: input.specialRequest.trim(),
      status: "Pending",
      createdAt: at,
      updatedAt: at,
    };
    await this.store.insertRequest(doc);
    return doc;
  }

  /** the guest's own requests at this property, newest first */
  async myRequests(guest: GuestClaims) {
    return (await this.store.requests(guest.ndid, guest.hid, { phone: guest.phone, skip: 0, limit: 100 })).items;
  }

  async emergency(guest: GuestClaims, input: NewEmergency): Promise<EmergencyDoc> {
    const at = this.now();
    const last = await this.store.lastEmergency(guest.ndid, guest.hid, guest.phone);
    if (last && at.getTime() - last.getTime() < EMERGENCY_GAP_MS) throw GuestRequestsError.tooSoon();
    const located = input.latitude !== undefined && input.longitude !== undefined;
    const doc: EmergencyDoc = {
      ndid: guest.ndid,
      hid: guest.hid,
      requestId: randomUUID(),
      guestName: guest.name,
      guestPhoneNumber: guest.phone,
      roomNumber: guest.room,
      roomType: guest.roomType,
      // the same Google Maps link HMSBackend stored, which the dashboard opens
      request: located ? `https://www.google.com/maps?q=${input.latitude},${input.longitude}` : (input.message ?? "").trim() || "Emergency (no location shared)",
      createdAt: at,
      updatedAt: at,
    };
    await this.store.insertEmergency(doc);
    return doc;
  }

  // ---------- hotel staff (dashboard) ----------

  async list(ndid: string, hid: string, q: { status?: RequestStatus; page: number; limit: number }) {
    const { items, total } = await this.store.requests(ndid, hid, { status: q.status, skip: (q.page - 1) * q.limit, limit: q.limit });
    return { items, page: q.page, limit: q.limit, total };
  }

  async setStatus(ndid: string, hid: string, requestId: string, status: RequestStatus): Promise<GuestRequestDoc> {
    const doc = await this.store.setStatus(ndid, hid, requestId, status, this.now());
    if (!doc) throw GuestRequestsError.requestNotFound();
    return doc;
  }

  emergencies(ndid: string, hid: string, limit: number): Promise<EmergencyDoc[]> {
    return this.store.emergencies(ndid, hid, limit);
  }

  /** every property using GRM, busiest first (admin console) */
  summary() {
    return this.store.summary();
  }
}
