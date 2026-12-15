import type { Mailer } from "../../../integrations/mail/mailer.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { StayDates } from "../domain/stay-dates.js";
import type { BookingDoc } from "../repositories/booking.repository.js";
import type { EnquiryRequest } from "../types/engine.types.js";
import type { InvoiceFile } from "./booking-invoice.service.js";
import type { HotelContext } from "./hotel-catalog.service.js";

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

/**
 * The booking engine's emails: one to the guest and one to the hotel per event, from Eazotel's
 * address with the hotel's name ("Hotel X via Eazotel"), replies going to the hotel. Booking
 * emails are sent after the answer (never slowing or failing the booking); codes are awaited.
 */
export class EngineNotifier {
  constructor(
    private readonly mailer: Mailer,
    private readonly logger: Logger,
  ) {}

  get delivers(): boolean {
    return this.mailer.delivers;
  }

  static hotelEmail(ctx: HotelContext): string | null {
    const email = ctx.setup.details.Footer?.Email || ctx.setup.profile?.hotelEmail || "";
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? email.trim() : null;
  }

  /** A 6-digit code to log in or to confirm a cancellation. */
  async code(name: string, to: string, code: string, purpose: "login" | "cancel", ref?: string): Promise<void> {
    const what = purpose === "login" ? `log in to your bookings at ${name}` : `cancel booking ${ref} at ${name}`;
    await this.mailer.send({
      to,
      subject: `${code} is your code for ${name}`,
      fromName: `${name} via Eazotel`,
      text: `Your code to ${what} is ${code}.\n\nIt works for 10 minutes. Don't share it with anyone: the hotel will never ask for it.\nIf you didn't ask for this code, you can ignore this email.`,
    });
  }

  /** A 6-digit code to see or replace the hotel's Razorpay keys on the dashboard. */
  async keysCode(hotel: string, to: string, code: string, purpose: "view" | "change"): Promise<void> {
    const what = purpose === "view" ? `see the Razorpay keys of ${hotel}` : `change the Razorpay keys of ${hotel}`;
    await this.mailer.send({
      to,
      subject: `${code} is your Eazotel code to ${purpose === "view" ? "see" : "change"} payment keys`,
      fromName: "Eazotel",
      text: [
        `Your code to ${what} on the Eazotel dashboard is ${code}.`,
        "",
        "It works for 10 minutes. Don't share it with anyone: Eazotel will never ask for it.",
        "If you didn't ask for this code, someone may be using your dashboard login. Change your password and tell your Eazotel contact.",
      ].join("\n"),
    });
  }

  bookingConfirmed(ctx: HotelContext, doc: BookingDoc, inventoryShort = false, invoice: InvoiceFile | null = null): void {
    const e = doc.engine;
    const p = ctx.property;
    const stay = `${StayDates.range(e.request.checkIn, e.request.checkOut)} · ${e.quote.lines.filter((l) => l.kind === "room").map((l) => l.label).join(", ")}`;
    const money = [
      `Total: ${rupees(e.quote.total)}`,
      `Paid online: ${rupees(e.paid)}`,
      `Due at the hotel: ${rupees(Math.max(0, e.quote.total - e.paid))}`,
      ...(invoice ? [`Invoice: ${invoice.number} (attached)`] : []),
    ].join("\n");
    const attachments = invoice ? [{ filename: invoice.filename, content: invoice.pdf, contentType: "application/pdf" }] : undefined;
    const hotelEmail = EngineNotifier.hotelEmail(ctx);
    this.fireAndForget({
      to: e.guest.email,
      ...(attachments ? { attachments } : {}),
      subject: `Booking confirmed · ${p.name} · ${doc.bookingId}`,
      fromName: `${p.name} via Eazotel`,
      ...(hotelEmail ? { replyTo: hotelEmail } : {}),
      text: [
        `Dear ${e.guest.fullName},`,
        "",
        `Your stay at ${p.name} is confirmed.`,
        "",
        `Booking ID: ${doc.bookingId}`,
        `Stay: ${stay}`,
        `Check-in from 2:00 PM · Check-out by 11:00 AM`,
        money,
        "",
        p.contact.phone ? `Questions? Call the hotel on ${p.contact.phone}.` : "Questions? Reply to this email.",
        p.address ? `Address: ${p.address}` : "",
      ].filter((l) => l !== null).join("\n"),
    });
    if (hotelEmail) {
      this.fireAndForget({
        to: hotelEmail,
        ...(attachments ? { attachments } : {}),
        subject: `New booking ${doc.bookingId} · ${e.guest.fullName} · ${StayDates.range(e.request.checkIn, e.request.checkOut)}`,
        fromName: "Eazotel booking engine",
        replyTo: e.guest.email,
        text: [
          `A new booking came in on your booking engine.`,
          inventoryShort ? "\nATTENTION: the rooms ran out while the guest was paying. Please check the front desk and contact the guest." : "",
          "",
          `Booking ID: ${doc.bookingId}`,
          `Guest: ${e.guest.fullName} · ${e.guest.phone} · ${e.guest.email}`,
          `Stay: ${stay}`,
          `Guests: ${e.request.rooms.map((r, i) => `room ${i + 1}: ${r.adults} adults${r.children ? `, ${r.children} children` : ""}`).join("; ")}`,
          money,
          e.guest.arrivalTime ? `Arrival: ${e.guest.arrivalTime}` : "",
          e.guest.specialRequests ? `Requests: ${e.guest.specialRequests}` : "",
          e.guest.companyName ? `Company: ${e.guest.companyName}${e.guest.gstNumber ? ` · GSTIN ${e.guest.gstNumber}` : ""}` : "",
          "",
          "It's in your dashboard under Bookings.",
        ].filter(Boolean).join("\n"),
      });
    }
  }

  bookingCancelled(ctx: HotelContext, doc: BookingDoc, reason: string | null): void {
    const e = doc.engine;
    const p = ctx.property;
    const hotelEmail = EngineNotifier.hotelEmail(ctx);
    this.fireAndForget({
      to: e.guest.email,
      subject: `Booking cancelled · ${p.name} · ${doc.bookingId}`,
      fromName: `${p.name} via Eazotel`,
      ...(hotelEmail ? { replyTo: hotelEmail } : {}),
      text: `Dear ${e.guest.fullName},\n\nYour booking ${doc.bookingId} at ${p.name} (${StayDates.range(e.request.checkIn, e.request.checkOut)}) is cancelled.\n${
        e.paid > 0 ? `\nAny refund of the ${rupees(e.paid)} you paid follows the hotel's cancellation policy. The hotel will contact you about it.\n` : ""
      }`,
    });
    if (hotelEmail) {
      this.fireAndForget({
        to: hotelEmail,
        subject: `Booking cancelled by the guest · ${doc.bookingId}`,
        fromName: "Eazotel booking engine",
        replyTo: e.guest.email,
        text: `${e.guest.fullName} (${e.guest.phone}) cancelled booking ${doc.bookingId} for ${StayDates.range(e.request.checkIn, e.request.checkOut)} on the booking engine.\nPaid online: ${rupees(e.paid)}.${
          e.paid > 0 ? " Please decide any refund as per your policy and refund it from your Razorpay dashboard." : ""
        }${reason ? `\nReason: ${reason}` : ""}\nThe rooms are free again in your inventory.`,
      });
    }
  }

  enquiry(ctx: HotelContext, body: EnquiryRequest): void {
    const hotelEmail = EngineNotifier.hotelEmail(ctx);
    if (hotelEmail) {
      this.fireAndForget({
        to: hotelEmail,
        subject: `New ${body.type} enquiry · ${body.fullName}`,
        fromName: "Eazotel booking engine",
        replyTo: body.email,
        text: [
          `A new enquiry from your booking engine.`,
          "",
          `Type: ${body.type}`,
          `Name: ${body.fullName}`,
          `Email: ${body.email}`,
          `Phone: ${body.phone}`,
          body.company ? `Company: ${body.company}` : "",
          `Dates: ${body.dates}`,
          `Rooms / guests: ${body.roomsGuests}`,
          body.requirements ? `Requirements: ${body.requirements}` : "",
        ].filter(Boolean).join("\n"),
      });
    }
    this.fireAndForget({
      to: body.email,
      subject: `We've received your enquiry · ${ctx.property.name}`,
      fromName: `${ctx.property.name} via Eazotel`,
      ...(hotelEmail ? { replyTo: hotelEmail } : {}),
      text: `Dear ${body.fullName},\n\nThank you for your enquiry. ${ctx.property.name} will contact you with availability and a quote.\n\nThis is an enquiry, not a confirmed reservation.`,
    });
  }

  private fireAndForget(message: Parameters<Mailer["send"]>[0]): void {
    this.mailer.send(message).catch((err: unknown) => this.logger.error({ err, subject: message.subject }, "booking engine email failed"));
  }
}
