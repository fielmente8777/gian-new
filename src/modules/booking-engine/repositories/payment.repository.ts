import mongoose from "mongoose";

import type { ISODate, Paise, PaymentOption, QuoteLine } from "../types/engine.types.js";

/** The invoice of one payment, as it was when issued: later hotel or price changes never alter it. */
export interface BookingInvoice {
  /** e.g. "INV/26-27/00001", running per property and financial year */
  number: string;
  issuedAt: Date;
  hotel: { name: string; address: string; phone: string | null; email: string | null };
  guest: { name: string; email: string; phone: string; company: string | null; gstin: string | null };
  stay: { checkIn: ISODate; checkOut: ISODate; nights: number; guests: string };
  lines: QuoteLine[];
  subtotal: Paise;
  discount: Paise;
  tax: Paise;
  taxLabel: string;
  total: Paise;
  paid: Paise;
  due: Paise;
}

/** One Razorpay order for a booking: every attempt is kept, paid or not. */
export interface BookingPayment {
  ndid: string;
  hid: string;
  bookingRef: string;
  orderId: string;
  paymentId: string | null;
  option: PaymentOption;
  /** what this order takes (the deposit for "part") */
  amount: Paise;
  /** the whole booking */
  total: Paise;
  currency: "INR";
  status: "created" | "failed" | "paid";
  createdAt: Date;
  paidAt: Date | null;
  invoice: BookingInvoice | null;
}

export type NewPayment = Omit<BookingPayment, "status" | "paymentId" | "paidAt" | "invoice">;

export interface PaymentStore {
  opened(p: NewPayment): Promise<void>;
  failed(orderId: string): Promise<void>;
  /** Records the money, also when the order's row is missing (bookings paid before this collection). */
  paid(p: NewPayment, paymentId: string | null, at: Date): Promise<void>;
  byOrder(orderId: string): Promise<BookingPayment | null>;
  nextNumber(counter: string): Promise<number>;
  /** Saves the invoice unless the payment already has one; answers the one that stands. */
  attachInvoice(orderId: string, invoice: BookingInvoice): Promise<BookingInvoice>;
}

/** `booking_engine_payments` (one row per Razorpay order, with its invoice) and `booking_engine_counters`. */
export class PaymentRepository implements PaymentStore {
  private get payments() {
    return mongoose.connection.collection("booking_engine_payments");
  }

  async ensureIndexes(): Promise<void> {
    await this.payments.createIndex({ orderId: 1 }, { unique: true });
    await this.payments.createIndex({ ndid: 1, hid: 1, createdAt: -1 });
    await this.payments.createIndex({ ndid: 1, bookingRef: 1 });
    await this.payments.createIndex(
      { ndid: 1, hid: 1, "invoice.number": 1 },
      { unique: true, partialFilterExpression: { "invoice.number": { $type: "string" } } },
    );
  }

  async opened(p: NewPayment): Promise<void> {
    await this.payments.updateOne(
      { orderId: p.orderId },
      { $setOnInsert: { ...p, status: "created", paymentId: null, paidAt: null, invoice: null } },
      { upsert: true },
    );
  }

  async failed(orderId: string): Promise<void> {
    await this.payments.updateOne({ orderId, status: "created" }, { $set: { status: "failed" } });
  }

  async paid(p: NewPayment, paymentId: string | null, at: Date): Promise<void> {
    await this.payments.updateOne(
      { orderId: p.orderId },
      { $set: { status: "paid", paymentId, paidAt: at }, $setOnInsert: { ...p, invoice: null } },
      { upsert: true },
    );
  }

  async byOrder(orderId: string): Promise<BookingPayment | null> {
    return (await this.payments.findOne({ orderId })) as unknown as BookingPayment | null;
  }

  async nextNumber(counter: string): Promise<number> {
    const row = await mongoose.connection
      .collection<{ _id: string; seq: number }>("booking_engine_counters")
      .findOneAndUpdate({ _id: counter }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: "after" });
    return row!.seq;
  }

  async attachInvoice(orderId: string, invoice: BookingInvoice): Promise<BookingInvoice> {
    await this.payments.updateOne({ orderId, invoice: null }, { $set: { invoice } });
    return (await this.byOrder(orderId))!.invoice!;
  }
}
