// AI wallet payment links: staff make a Razorpay link for one hotel in the admin console and
// send it by email or WhatsApp. Collection ai_payment_links (gian-new's own); the money is a
// normal `payments` row (kind ai_credits, orderId = the link id), so it gets the GST invoice,
// the receipt and the wallet credits exactly like a recharge from the dashboard.

export type PaymentLinkStatus = "created" | "paid" | "expired" | "cancelled";
export type PaymentLinkChannel = "email" | "whatsapp";

export interface PaymentLinkSend {
  channel: PaymentLinkChannel;
  to: string;
  at: Date;
  ok: boolean;
  error: string | null;
  by: string;
}

export interface PaymentLinkRecord {
  id: string;
  /** Razorpay's plink_… id; also the payments row's orderId */
  linkId: string;
  ndid: string;
  hotelName: string | null;
  url: string;
  status: PaymentLinkStatus;
  /** null: a custom amount */
  packageId: string | null;
  packageName: string;
  /** what goes into the wallet (₹, 1 credit = ₹1) */
  credits: number;
  taxablePaise: number;
  gstPercent: number;
  gstPaise: number;
  totalPaise: number;
  currency: string;
  note: string | null;
  expiresAt: Date;
  createdBy: string;
  createdAt: Date;
  paidAt: Date | null;
  paymentId: string | null;
  sends: PaymentLinkSend[];
}

export type NewPaymentLink = Omit<PaymentLinkRecord, "id" | "sends" | "paidAt" | "paymentId">;

export interface PaymentLinkQuery {
  ndid?: string;
  status?: PaymentLinkStatus;
  limit: number;
  /** `nextCursor` of the previous page */
  before?: string;
}

export interface PaymentLinkStore {
  create(link: NewPaymentLink): Promise<PaymentLinkRecord>;
  byId(id: string): Promise<PaymentLinkRecord | null>;
  byLinkId(linkId: string): Promise<PaymentLinkRecord | null>;
  list(query: PaymentLinkQuery): Promise<{ items: PaymentLinkRecord[]; nextCursor: string | null }>;
  /** only while the link is still open (created): a paid link never goes back */
  setStatus(linkId: string, status: Exclude<PaymentLinkStatus, "created">, paid?: { paymentId: string; at: Date }): Promise<void>;
  addSend(id: string, send: PaymentLinkSend): Promise<void>;
}
