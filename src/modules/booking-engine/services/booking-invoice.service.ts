import { InvoiceBuilder } from "../../billing/index.js";
import { Occupancy } from "../domain/pricing-calculator.js";
import { StayDates } from "../domain/stay-dates.js";
import { EngineError } from "../errors/engine.errors.js";
import type { BookingDoc } from "../repositories/booking.repository.js";
import type { BookingInvoice, NewPayment, PaymentStore } from "../repositories/payment.repository.js";
import { BookingInvoiceRenderer } from "./booking-invoice.renderer.js";
import type { HotelContext } from "./hotel-catalog.service.js";

export interface InvoiceFile {
  number: string;
  filename: string;
  pdf: Buffer;
}

interface BookingInvoiceDeps {
  store: PaymentStore;
  now: () => Date;
  onError: (err: unknown, context: string) => void;
}

/**
 * The record of every online payment, and the invoice of each paid one. The booking itself is
 * the source of truth for "paid": a problem here is logged and never fails a booking, and the
 * invoice is then made when it is first downloaded.
 */
export class BookingInvoiceService {
  constructor(private readonly deps: BookingInvoiceDeps) {}

  /** A Razorpay order was made for the booking (its first, or a retry). */
  async orderOpened(doc: BookingDoc, orderId: string): Promise<void> {
    await this.quietly(`payment record for ${doc.bookingId}`, () =>
      this.deps.store.opened(BookingInvoiceService.payment(doc, orderId, this.deps.now())),
    );
  }

  async orderFailed(doc: BookingDoc): Promise<void> {
    const orderId = doc.engine.razorpayOrderId;
    if (orderId) await this.quietly(`failed payment of ${doc.bookingId}`, () => this.deps.store.failed(orderId));
  }

  /** After a payment: records it and answers the invoice, or null (logged). */
  async issueQuietly(ctx: HotelContext, doc: BookingDoc): Promise<InvoiceFile | null> {
    return this.quietly(`invoice for ${doc.bookingId}`, () => this.file(ctx, doc));
  }

  /** The invoice of a paid booking, issued now if it has none yet. The same file every time. */
  async file(ctx: HotelContext, doc: BookingDoc): Promise<InvoiceFile> {
    const e = doc.engine;
    const orderId = e.razorpayOrderId;
    if (e.paid <= 0 || !orderId) throw EngineError.invoiceNotFound();
    const { store } = this.deps;
    let payment = await store.byOrder(orderId);
    if (payment?.status !== "paid") {
      const at = e.confirmedAt ?? this.deps.now();
      await store.paid(BookingInvoiceService.payment(doc, orderId, e.orderAt ?? at), e.razorpayPaymentId, at);
      payment = (await store.byOrder(orderId))!;
    }
    const invoice = payment.invoice ?? (await store.attachInvoice(orderId, await this.build(ctx, doc)));
    return {
      number: invoice.number,
      filename: `invoice-${doc.bookingId}.pdf`,
      pdf: BookingInvoiceRenderer.render(payment, invoice),
    };
  }

  private async build(ctx: HotelContext, doc: BookingDoc): Promise<BookingInvoice> {
    const { request, quote, guest, paid } = doc.engine;
    const p = ctx.property;
    const issuedAt = this.deps.now();
    const year = InvoiceBuilder.financialYear(issuedAt);
    const seq = await this.deps.store.nextNumber(`invoice:${doc.ndid}:${doc.hId}:${year}`);
    return {
      number: InvoiceBuilder.number("INV", year, seq),
      issuedAt,
      hotel: { name: p.name, address: p.address || p.city, phone: p.contact.phone ?? null, email: p.contact.email ?? null },
      guest: { name: guest.fullName, email: guest.email, phone: guest.phone, company: guest.companyName ?? null, gstin: guest.gstNumber ?? null },
      stay: {
        checkIn: request.checkIn,
        checkOut: request.checkOut,
        nights: StayDates.nights(request.checkIn, request.checkOut),
        guests: Occupancy.summary(request.rooms, false),
      },
      lines: quote.lines,
      subtotal: quote.subtotal,
      discount: quote.discount,
      tax: quote.tax,
      taxLabel: quote.taxLabel,
      total: quote.total,
      paid,
      due: Math.max(0, quote.total - paid),
    };
  }

  private static payment(doc: BookingDoc, orderId: string, createdAt: Date): NewPayment {
    const e = doc.engine;
    return {
      ndid: doc.ndid,
      hid: doc.hId,
      bookingRef: doc.bookingId,
      orderId,
      option: e.paymentOption,
      amount: e.payNow,
      total: e.quote.total,
      currency: "INR",
      createdAt,
    };
  }

  private async quietly<T>(what: string, work: () => Promise<T>): Promise<T | null> {
    try {
      return await work();
    } catch (err) {
      this.deps.onError(err, what);
      return null;
    }
  }
}
