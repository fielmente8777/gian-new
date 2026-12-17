import { randomUUID } from "node:crypto";

import type { GuestPass } from "../domain/guest-pass.js";
import { StayWindow } from "../domain/stay-window.js";
import { GuestRequestsError } from "../errors/guest-requests.errors.js";
import type {
  EmergencyDoc,
  FeedbackDoc,
  FoundBooking,
  GuestClaims,
  GuestRequestDoc,
  GuestRequestsPort,
  GuestRequestsStore,
  RequestedItem,
  RequestStatus,
} from "../types/guest-requests.types.js";

const DAY_MS = 86_400_000;
/** after check-out the pass still sends feedback for this long; nothing else */
const FEEDBACK_MS = 3 * DAY_MS;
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

export interface NewFeedback {
  rating: number;
  comment: string;
  suggestion: string;
}

/** The stay a guest is logged in for, as the guest site shows it. */
export interface StayView {
  checkIn: string;
  checkOut: string;
  /** the hotel's check-out time, "11:00" */
  checkOutTime: string;
  /** when the site signs the guest out and asks for feedback (ISO) */
  endsAt: string;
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

  /**
   * The guest site's login, tied to a stay (a booking of this property):
   * - with the booking id: any guest of that booking;
   * - with the room number: the stay in that room now, and the phone must be the booking's.
   * Only from the check-in day (or once the hotel checks the guest in) until the hotel's check-out
   * time on the check-out day. The pass works a few days longer, only to send feedback.
   */
  async login(input: GuestLogin) {
    const now = this.now();
    const hotelName = await this.store.hotelName(input.ndid, input.hid);
    if (hotelName === null) throw GuestRequestsError.propertyNotFound();
    const reference = input.reference.trim();
    const checkOutTime = await this.store.checkOutTime(input.ndid, input.hid);

    let booking: FoundBooking;
    let room: string;
    let roomType: string;
    if (/^B\d{9,}$/i.test(reference)) {
      const found = await this.store.findBooking(input.ndid, input.hid, reference.toUpperCase());
      if (!found) throw GuestRequestsError.bookingNotFound();
      booking = found;
      room = found.roomNumbers[0] ?? "";
      roomType = found.roomType;
    } else {
      const found = await this.store.findRoom(input.ndid, input.hid, reference);
      if (!found) throw GuestRequestsError.roomNotFound();
      // the stay in this room right now (the leaving guest until check-out time, then the arriving one)
      const today = StayWindow.today(now);
      const stays = (await this.store.staysInRoom(input.ndid, input.hid, found.room, today))
        .filter((b) => StayWindow.of(b, checkOutTime)?.state(now) === "staying")
        .sort((a, b) => Number(b.checkedIn) - Number(a.checkedIn) || b.checkIn.localeCompare(a.checkIn));
      if (!stays.length) throw GuestRequestsError.noStayInRoom();
      const mine = stays.find((b) => GuestRequestsService.samePhone(b.phone, input.phone));
      if (!mine) throw GuestRequestsError.notOnBooking();
      booking = mine;
      room = found.room;
      roomType = found.roomType || mine.roomType;
    }

    const window = StayWindow.of(booking, checkOutTime);
    const state = window?.state(now) ?? "ended";
    if (state === "before") throw GuestRequestsError.notStaying(booking.checkIn);
    if (state === "ended" || !window) throw GuestRequestsError.stayEnded();

    const claims: GuestClaims = {
      ndid: input.ndid,
      hid: input.hid,
      room,
      roomType,
      name: input.name,
      phone: input.phone,
      bookingId: booking.bookingId,
      expiresAt: window.endsAt + FEEDBACK_MS,
    };
    return {
      pass: this.passes.issue(claims),
      expiresAt: new Date(claims.expiresAt).toISOString(),
      guest: { name: claims.name, room: claims.room, roomType: claims.roomType, bookingId: claims.bookingId },
      hotel: { name: hotelName },
      stay: GuestRequestsService.stayView(booking, window),
    };
  }

  /**
   * The guest behind a pass (the X-Guest-Pass header), still within their stay. The booking is
   * read every time: an extended stay goes on, a stay past its check-out time, checked out or
   * cancelled answers GUEST_STAY_ENDED (the site then asks for feedback).
   */
  async guest(pass: string | undefined): Promise<{ claims: GuestClaims; stay: StayView | null; renewed: { pass: string; expiresAt: string } | null }> {
    const claims = this.passes.verify(pass, this.now());
    if (!claims) throw GuestRequestsError.signedOut();
    // passes from before stays were checked (room logins) carry no booking: they end on their own within a day
    if (!claims.bookingId) return { claims, stay: null, renewed: null };
    const booking = await this.store.findBooking(claims.ndid, claims.hid, claims.bookingId);
    const window = booking ? StayWindow.of(booking, await this.store.checkOutTime(claims.ndid, claims.hid)) : null;
    if (!booking || !window || window.state(this.now()) !== "staying") throw GuestRequestsError.stayOver();
    // the stay was extended past the pass: a new pass that lasts to the new check-out (+ feedback days)
    const expiresAt = window.endsAt + FEEDBACK_MS;
    if (expiresAt > claims.expiresAt) {
      const next = { ...claims, expiresAt };
      return { claims: next, stay: GuestRequestsService.stayView(booking, window), renewed: { pass: this.passes.issue(next), expiresAt: new Date(expiresAt).toISOString() } };
    }
    return { claims, stay: GuestRequestsService.stayView(booking, window), renewed: null };
  }

  /** feedback at the end of the stay: allowed during the stay and a few days after (the pass's life) */
  async feedback(pass: string | undefined, input: NewFeedback): Promise<FeedbackDoc> {
    const claims = this.passes.verify(pass, this.now());
    if (!claims) throw GuestRequestsError.signedOut();
    if (!claims.bookingId) throw GuestRequestsError.noBookingForFeedback();
    const at = this.now();
    const doc: FeedbackDoc = {
      ndid: claims.ndid,
      hid: claims.hid,
      bookingId: claims.bookingId,
      roomNumber: claims.room,
      guestName: claims.name,
      guestPhoneNumber: claims.phone,
      rating: input.rating,
      comment: input.comment.trim(),
      suggestion: input.suggestion.trim(),
      createdAt: at,
      updatedAt: at,
    };
    await this.store.saveFeedback(doc);
    return doc;
  }

  private static stayView(booking: FoundBooking, window: StayWindow): StayView {
    return { checkIn: booking.checkIn, checkOut: booking.checkOut, checkOutTime: window.checkOutTime, endsAt: new Date(window.endsAt).toISOString() };
  }

  /** the same phone, however it was typed: the last 10 digits */
  static samePhone(a: string, b: string): boolean {
    const digits = (v: string) => v.replace(/\D/g, "").slice(-10);
    return digits(a).length >= 6 && digits(a) === digits(b);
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

  /** guests' feedback for the property, newest first, with the average rating */
  async feedbackList(ndid: string, hid: string, q: { page: number; limit: number }) {
    const { items, total, average } = await this.store.feedback(ndid, hid, (q.page - 1) * q.limit, q.limit);
    return { items, page: q.page, limit: q.limit, total, average };
  }

  /** every property using GRM, busiest first (admin console) */
  summary() {
    return this.store.summary();
  }
}
