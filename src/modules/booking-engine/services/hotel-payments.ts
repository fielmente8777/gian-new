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

  private async call(keys: RazorpayKeys, method: string, path: string, body?: unknown): Promise<unknown> {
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
}
