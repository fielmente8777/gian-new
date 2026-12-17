import { z } from "zod";

import type { RazorpayKeys } from "../domain/nexon-hotel.js";

const API = "https://api.razorpay.com/v1";
const TIMEOUT_MS = 15_000;

/** What the payment check found for an order. */
export interface OrderCheck {
  /** "paid": money captured for the full order amount; "failed": every attempt failed; else still open */
  state: "paid" | "failed" | "open";
  paymentId: string | null;
  amountPaid: number;
}

/** Payments into the hotel's own Razorpay account (the keys it saved in nexon). Tests use a fake. */
export interface HotelPayments {
  createOrder(keys: RazorpayKeys, input: { amountPaise: number; receipt: string; notes: Record<string, string> }): Promise<{ id: string; amount: number }>;
  checkOrder(keys: RazorpayKeys, orderId: string): Promise<OrderCheck>;
}

export class HotelPaymentsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HotelPaymentsError";
  }
}

const orderSchema = z.object({ id: z.string(), amount: z.number() });
const paymentsSchema = z.object({
  items: z.array(z.object({ id: z.string(), status: z.string(), amount: z.number(), currency: z.string().optional() })),
});

/**
 * Razorpay's REST API with the hotel's keys, over fetch with a timeout. A booking is confirmed
 * only from what Razorpay itself answers here (never from the browser): an order is paid when
 * a payment for its full amount is captured. An authorised payment is captured here, so a
 * hotel account set to manual capture doesn't leave guests' money hanging.
 */
export class RazorpayHotelPayments implements HotelPayments {
  async createOrder(keys: RazorpayKeys, input: { amountPaise: number; receipt: string; notes: Record<string, string> }) {
    return orderSchema.parse(
      await this.call(keys, "POST", "/orders", {
        amount: input.amountPaise,
        currency: "INR",
        receipt: input.receipt.slice(0, 40),
        notes: input.notes,
        payment_capture: 1,
      }),
    );
  }

  async checkOrder(keys: RazorpayKeys, orderId: string): Promise<OrderCheck> {
    const order = orderSchema.parse(await this.call(keys, "GET", `/orders/${encodeURIComponent(orderId)}`));
    const { items } = paymentsSchema.parse(await this.call(keys, "GET", `/orders/${encodeURIComponent(orderId)}/payments`));
    const captured = items.find((p) => p.status === "captured" && p.amount === order.amount);
    if (captured) return { state: "paid", paymentId: captured.id, amountPaid: captured.amount };
    const authorized = items.find((p) => p.status === "authorized" && p.amount === order.amount);
    if (authorized) {
      await this.call(keys, "POST", `/payments/${encodeURIComponent(authorized.id)}/capture`, { amount: authorized.amount, currency: "INR" });
      return { state: "paid", paymentId: authorized.id, amountPaid: authorized.amount };
    }
    const failed = items.length > 0 && items.every((p) => p.status === "failed");
    return { state: failed ? "failed" : "open", paymentId: null, amountPaid: 0 };
  }

  private call(keys: RazorpayKeys, method: string, path: string, body?: unknown): Promise<unknown> {
    return razorpayCall(keys, method, path, body);
  }
}

/** Razorpay's REST API with the hotel's keys, over fetch with a 15 s timeout. Throws HotelPaymentsError when Razorpay says no. */
export async function razorpayCall(keys: RazorpayKeys, method: string, path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(API + path, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString("base64")}`,
      "content-type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    const description = (data as { error?: { description?: string } })?.error?.description;
    throw new HotelPaymentsError(res.status, description ?? `Razorpay answered ${res.status}`);
  }
  return data;
}

/** One page of the hotel's Razorpay payments, newest first. */
export interface PaymentsPage {
  count: number;
  items: Record<string, unknown>[];
}

/** Read-only look into the hotel's Razorpay account, for the dashboard's Payments page. Tests use a fake. */
export interface PaymentsLedger {
  payments(keys: RazorpayKeys, skip: number, count: number): Promise<PaymentsPage>;
  /** a payment (pay_…) or an order (order_…); null when Razorpay has no such id */
  find(keys: RazorpayKeys, id: string): Promise<Record<string, unknown> | null>;
}

const pageSchema = z.object({ count: z.number(), items: z.array(z.record(z.string(), z.unknown())) });
const entitySchema = z.record(z.string(), z.unknown());

/** Replaces nexon /razorpay/v1/payments and /v1/filtered/orders|payments, which did the same with the keys. */
export class RazorpayLedger implements PaymentsLedger {
  async payments(keys: RazorpayKeys, skip: number, count: number): Promise<PaymentsPage> {
    return pageSchema.parse(await razorpayCall(keys, "GET", `/payments?skip=${skip}&count=${count}`));
  }

  async find(keys: RazorpayKeys, id: string): Promise<Record<string, unknown> | null> {
    const path = id.startsWith("order_") ? `/orders/${encodeURIComponent(id)}` : `/payments/${encodeURIComponent(id)}`;
    try {
      return entitySchema.parse(await razorpayCall(keys, "GET", path));
    } catch (err) {
      if (err instanceof HotelPaymentsError && (err.status === 400 || err.status === 404)) return null;
      throw err;
    }
  }
}
