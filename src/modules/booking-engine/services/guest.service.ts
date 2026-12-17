import { createHash, randomInt, timingSafeEqual } from "node:crypto";

import { isAllHotels } from "../domain/scope.js";
import { StayDates } from "../domain/stay-dates.js";
import { EngineError } from "../errors/engine.errors.js";
import type { BookingDoc, BookingStore } from "../repositories/booking.repository.js";
import type { EngineStore, StoredSession } from "../repositories/engine-store.repository.js";
import type { BookingSummary, CancellationPreview, EnquiryRequest, GuestSession } from "../types/engine.types.js";
import type { BookingInvoiceService, InvoiceFile } from "./booking-invoice.service.js";
import { BookingService } from "./booking.service.js";
import type { EngineNotifier } from "./engine-notifier.js";
import type { HotelCatalogService } from "./hotel-catalog.service.js";
import { StayService } from "./stay.service.js";

const CODE_MINUTES = 10;
const RESEND_SECONDS = 30;
const MAX_ATTEMPTS = 5;
const MAX_SENDS_PER_HOUR = 5;
const SESSION_DAYS = 7;

export interface OtpSent {
  sentTo: string;
  resendAfterSeconds: number;
}

interface GuestServiceDeps {
  catalog: HotelCatalogService;
  bookings: BookingService;
  invoices: BookingInvoiceService;
  bookingStore: BookingStore;
  store: EngineStore;
  notifier: EngineNotifier;
  now: () => Date;
}

/**
 * The guest's own login (mobile number + a 6-digit code by email), "My bookings", and cancelling
 * with a code. A code goes to the email on the number's latest booking when there is one, so
 * nobody can register someone else's number with their own email and read that guest's bookings.
 * Codes and sessions are stored hashed; a code allows 5 tries, 5 sends an hour, one per 30 s.
 */
export class GuestService {
  constructor(private readonly deps: GuestServiceDeps) {}

  static maskEmail(email: string): string {
    const [user = "", domain = ""] = email.split("@");
    return `${user.slice(0, 2)}${"•".repeat(Math.max(2, Math.min(6, user.length - 2)))}@${domain}`;
  }

  private static codeHash(key: string, code: string): string {
    return createHash("sha256").update(`${key}:${code}`).digest("hex");
  }

  private static same(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  }

  async sendLoginCode(ndid: string, hid: string | undefined, phone: string): Promise<OtpSent> {
    const digits = BookingService.phoneDigits(phone);
    if (digits.length !== 10) throw EngineError.invalidPhone();
    const sender = await this.senderName(ndid, hid);
    const target = (await this.deps.store.emailForPhone(ndid, digits)) ?? (await this.deps.store.guest(ndid, digits));
    if (!target?.email) throw EngineError.noAccount();
    return this.issue(sender, `login:${ndid}:${digits}`, target.email, null);
  }

  /** New guests: the code goes to the given email, unless the number already booked with another one. */
  async register(ndid: string, hid: string | undefined, body: { fullName: string; email: string; phone: string; marketing?: boolean }): Promise<OtpSent> {
    const digits = BookingService.phoneDigits(body.phone);
    const email = String(body.email ?? "").trim().toLowerCase();
    const name = String(body.fullName ?? "").trim().slice(0, 120);
    if (digits.length !== 10 || name.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw EngineError.invalidDetails();
    const sender = await this.senderName(ndid, hid);
    const booked = await this.deps.store.emailForPhone(ndid, digits);
    return this.issue(sender, `login:${ndid}:${digits}`, booked?.email ?? email, booked ? null : JSON.stringify({ name, email, marketing: body.marketing === true }));
  }

  async verify(ndid: string, phone: string, code: string): Promise<GuestSession> {
    const digits = BookingService.phoneDigits(phone);
    if (digits.length !== 10) throw EngineError.invalidPhone();
    const key = `login:${ndid}:${digits}`;
    const stored = await this.deps.store.code(key);
    if (!stored) throw EngineError.invalidCode();
    if (new Date(stored.expiresAt).getTime() < this.deps.now().getTime()) throw EngineError.codeExpired();
    if (stored.attempts >= MAX_ATTEMPTS) {
      await this.deps.store.dropCode(key);
      throw EngineError.codeExpired();
    }
    if (!/^\d{6}$/.test(String(code ?? "")) || !GuestService.same(stored.codeHash, GuestService.codeHash(key, String(code)))) {
      await this.deps.store.codeAttempt(key);
      throw EngineError.invalidCode();
    }
    await this.deps.store.dropCode(key);
    let name: string | null = null;
    let email: string | null = stored.email;
    if (stored.name) {
      const reg = JSON.parse(stored.name) as { name: string; email: string; marketing: boolean };
      await this.deps.store.saveGuest(ndid, digits, { name: reg.name, email: reg.email, phone, marketing: reg.marketing });
      name = reg.name;
      email = reg.email;
    } else {
      name = (await this.deps.store.emailForPhone(ndid, digits))?.name ?? (await this.deps.store.guest(ndid, digits))?.name ?? null;
    }
    const token = StayService.token();
    const expiresAt = new Date(this.deps.now().getTime() + SESSION_DAYS * 86_400_000);
    await this.deps.store.saveSession({ tokenHash: StayService.hash(token), ndid, phoneDigits: digits, phone, name, email, expiresAt });
    return { token, phone, ...(name ? { name } : {}), ...(email ? { email } : {}), expiresAt: expiresAt.toISOString() };
  }

  /** The signed-in guest from "Authorization: Bearer <token>". */
  async session(ndid: string, authorization: string | undefined): Promise<StoredSession> {
    const token = authorization?.replace(/^Bearer\s+/i, "").trim() ?? "";
    const s = token.length > 20 && token.length < 100 ? await this.deps.store.session(StayService.hash(token)) : null;
    // an Eazotel-wide login (ndid=all) is also good at every hotel
    if (!s || (s.ndid !== ndid && !isAllHotels(s.ndid)) || new Date(s.expiresAt).getTime() < this.deps.now().getTime()) throw EngineError.signedOut();
    return s;
  }

  async myBookings(session: StoredSession): Promise<BookingSummary[]> {
    const docs = await this.deps.bookingStore.forPhone(session.ndid, session.phoneDigits);
    const out: BookingSummary[] = [];
    for (const doc of docs) {
      try {
        const ctx = await this.deps.catalog.load(doc.ndid, doc.hId);
        out.push(this.deps.bookings.summary(ctx, await this.deps.bookings.refresh(ctx, doc)));
      } catch {
        // a property that was removed: leave its bookings out rather than failing the list
      }
    }
    return out;
  }

  async myBooking(session: StoredSession, ref: string): Promise<BookingSummary> {
    const doc = await this.own(session, ref);
    const ctx = await this.deps.catalog.load(doc.ndid, doc.hId);
    return this.deps.bookings.summary(ctx, await this.deps.bookings.refresh(ctx, doc));
  }

  /** The invoice (PDF) of one of the guest's bookings. */
  async invoice(session: StoredSession, ref: string): Promise<InvoiceFile> {
    const doc = await this.own(session, ref);
    return this.deps.invoices.file(await this.deps.catalog.load(doc.ndid, doc.hId), doc);
  }

  async cancellation(session: StoredSession, ref: string): Promise<CancellationPreview> {
    const doc = await this.own(session, ref);
    this.cancellable(doc);
    return this.preview(doc);
  }

  async sendCancelCode(session: StoredSession, ref: string): Promise<OtpSent> {
    const doc = await this.own(session, ref);
    this.cancellable(doc);
    const ctx = await this.deps.catalog.load(doc.ndid, doc.hId);
    const now = this.deps.now();
    const prev = doc.engine.cancelOtp;
    if (prev && now.getTime() - new Date(prev.sentAt).getTime() < RESEND_SECONDS * 1000) {
      throw EngineError.tooSoon(Math.ceil(RESEND_SECONDS - (now.getTime() - new Date(prev.sentAt).getTime()) / 1000));
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    const key = `cancel:${doc.ndid}:${doc.bookingId}`;
    await this.deps.bookingStore.touch(doc.ndid, doc.bookingId, {
      "engine.cancelOtp": { hash: GuestService.codeHash(key, code), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000), attempts: 0, sentAt: now },
    });
    try {
      await this.deps.notifier.code(ctx.property.name, doc.engine.guest.email, code, "cancel", doc.bookingId);
    } catch {
      throw EngineError.emailUnavailable();
    }
    return { sentTo: GuestService.maskEmail(doc.engine.guest.email), resendAfterSeconds: RESEND_SECONDS };
  }

  async cancel(session: StoredSession, ref: string, code: string, reason?: string): Promise<CancellationPreview> {
    const doc = await this.own(session, ref);
    this.cancellable(doc);
    const otp = doc.engine.cancelOtp;
    if (!otp) throw EngineError.otpRequired();
    const key = `cancel:${doc.ndid}:${doc.bookingId}`;
    if (new Date(otp.expiresAt).getTime() < this.deps.now().getTime() || otp.attempts >= MAX_ATTEMPTS) throw EngineError.codeExpired();
    if (!/^\d{6}$/.test(String(code ?? "")) || !GuestService.same(otp.hash, GuestService.codeHash(key, String(code)))) {
      await this.deps.bookingStore.touch(doc.ndid, doc.bookingId, { "engine.cancelOtp.attempts": otp.attempts + 1 });
      throw EngineError.invalidCode();
    }
    const preview = this.preview(doc);
    const why = typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 300) : null;
    const won = await this.deps.bookingStore.update(doc.ndid, doc.bookingId, ["confirmed"], {
      "engine.status": "cancelled",
      "engine.cancelledAt": this.deps.now(),
      "engine.cancelReason": why,
      "engine.cancelOtp": null,
      "payment.Status": "CANCELLED",
      roomNumbers: [],
    });
    if (!won) throw EngineError.cancelled();
    const ctx = await this.deps.catalog.load(doc.ndid, doc.hId);
    if (doc.engine.roomsTaken) {
      await this.deps.bookings.giveAll(ctx, doc.engine.slots, StayDates.stayNights(doc.engine.request.checkIn, doc.engine.request.checkOut));
      await this.deps.bookingStore.touch(doc.ndid, doc.bookingId, { "engine.roomsTaken": false });
    }
    this.deps.notifier.bookingCancelled(ctx, doc, why);
    return preview;
  }

  async enquiry(ndid: string, body: EnquiryRequest): Promise<{ enquiryId: string }> {
    const ctx = await this.deps.catalog.load(ndid, body.hid);
    if (!ctx.property.enquiriesEnabled) throw EngineError.enquiriesOff();
    const id = await this.deps.store.addEnquiry({
      ndid,
      hId: body.hid,
      Name: body.fullName,
      EmailId: body.email,
      Number: body.phone,
      Adults: "",
      Kids: "",
      Rooms: body.roomsGuests,
      Checkin: body.dates,
      Checkout: "",
      City: body.company ?? "",
      Message: [`Type: ${body.type}`, body.company ? `Company: ${body.company}` : "", body.requirements ?? ""].filter(Boolean).join("\n"),
      createdAt: this.deps.now(),
      source: "booking-engine",
    });
    this.deps.notifier.enquiry(ctx, body);
    return { enquiryId: `ENQ-${id.slice(-6).toUpperCase()}` };
  }

  /** Whose name the code email carries: the hotel's, or Eazotel's for an Eazotel-wide login. */
  private async senderName(ndid: string, hid: string | undefined): Promise<string> {
    if (isAllHotels(ndid)) return "Eazotel";
    return (await this.deps.catalog.load(ndid, hid ?? "")).property.name;
  }

  private async issue(sender: string, key: string, email: string, registration: string | null): Promise<OtpSent> {
    const now = this.deps.now();
    const prev = await this.deps.store.code(key);
    if (prev) {
      const since = now.getTime() - new Date(prev.sentAt).getTime();
      if (since < RESEND_SECONDS * 1000) throw EngineError.tooSoon(Math.ceil(RESEND_SECONDS - since / 1000));
    }
    const sameHour = prev && now.getTime() - new Date(prev.hourStartedAt).getTime() < 3_600_000;
    const sends = sameHour ? prev.sendsThisHour + 1 : 1;
    if (sends > MAX_SENDS_PER_HOUR) throw EngineError.tooManyCodes();
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    await this.deps.store.saveCode({
      key,
      codeHash: GuestService.codeHash(key, code),
      email,
      name: registration,
      attempts: 0,
      sentAt: now,
      sendsThisHour: sends,
      hourStartedAt: sameHour ? prev.hourStartedAt : now,
      expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000),
    });
    try {
      await this.deps.notifier.code(sender, email, code, "login");
    } catch {
      throw EngineError.emailUnavailable();
    }
    return { sentTo: GuestService.maskEmail(email), resendAfterSeconds: RESEND_SECONDS };
  }

  private async own(session: StoredSession, ref: string): Promise<BookingDoc> {
    const doc = typeof ref === "string" && /^B\d{13}$/.test(ref) ? await this.deps.bookingStore.byRef(session.ndid, ref) : null;
    if (!doc || doc.engine.phoneDigits !== session.phoneDigits) throw EngineError.bookingNotFound();
    return doc;
  }

  private cancellable(doc: BookingDoc): void {
    if (doc.engine.status === "cancelled") throw EngineError.cancelled();
    const today = StayDates.today("Asia/Kolkata", this.deps.now());
    if (doc.engine.status !== "confirmed" || doc.engine.request.checkIn <= today) throw EngineError.cantCancel();
  }

  /** nexon has no refund rules: whatever was paid stays with the hotel's policy; nothing more is charged. */
  private preview(doc: BookingDoc): CancellationPreview {
    const e = doc.engine;
    return {
      bookingRef: doc.bookingId,
      withinFreeWindow: false,
      amountPaid: e.paid,
      fee: e.paid,
      refund: 0,
      balanceWaived: Math.max(0, e.quote.total - e.paid),
      note:
        e.paid > 0
          ? "Any refund of the amount paid follows the hotel's cancellation policy. The hotel will contact you about it."
          : "Nothing is charged for cancelling this booking.",
    };
  }
}
