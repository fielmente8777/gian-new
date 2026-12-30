import { Types } from "mongoose";

import type { Mailer } from "../../../integrations/mail/mailer.js";
import type { PaymentLink, PaymentLinkGateway } from "../../../integrations/razorpay/razorpay.client.js";
import type { WhatsappSender } from "../../../integrations/whatsapp/whatsapp-cloud.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import {
  AiCreditPackageNotAvailableError,
  AiWalletSuspendedError,
  PaymentLinkClosedError,
  PaymentLinkNotFoundError,
  PaymentLinksNotConfiguredError,
  PaymentLinkWhatsappOffError,
} from "../errors/billing.errors.js";
import type {
  PaymentLinkChannel,
  PaymentLinkQuery,
  PaymentLinkRecord,
  PaymentLinkSend,
  PaymentLinkStore,
} from "../types/ai-payment-link.types.js";
import type { AiCreditsPurchase, PaymentStore } from "../types/billing.types.js";
import { AiCreditCheckoutService, type AiCreditWallets } from "./ai-credit-checkout.service.js";
import type { BillingCatalogueService } from "./billing-catalogue.service.js";
import type { HotelLookup } from "./invoice.service.js";

/** The package id a custom-amount link is recorded with. */
export const CUSTOM_PACKAGE_ID = "custom";
const DAY_MS = 86_400_000;

export interface PaymentLinkTemplate {
  name: string;
  language: string;
}

/**
 * The approved WhatsApp template the link goes out with, from Eazotel's number (through gian).
 * Body: {{1}} hotel, {{2}} what it buys, {{3}} amount with GST, {{4}} link, {{5}} works until.
 * It must be created and approved on Eazotel's WhatsApp account before WhatsApp sends work.
 */
export const DEFAULT_PAYMENT_LINK_TEMPLATE: PaymentLinkTemplate = { name: "ai_credit_payment_link", language: "en" };

export interface CreatePaymentLinkInput {
  ndid: string;
  /** a package from Pricing & packages; or leave it out and give `amount` */
  packageId?: string;
  /** ₹ before GST, added to the wallet ₹ for ₹ */
  amount?: number;
  expiresInDays: number;
  note?: string;
  by: string;
}

export interface SendResult {
  channel: PaymentLinkChannel;
  to: string;
  ok: boolean;
  error: string | null;
}

/** Who the dialog suggests sending to: the hotel's email and phone, and the owner's. */
export interface LinkContacts {
  hotelName: string | null;
  emails: string[];
  phones: string[];
}

const rupees = (paise: number) =>
  `₹${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/**
 * AI wallet payment links. Staff pick a hotel and a package (or type any amount), Razorpay
 * makes a pay page (no login), and staff send it by email or WhatsApp from Eazotel. The money
 * is a normal `payments` row (kind ai_credits, orderId = the link id): when Razorpay says it was
 * paid (webhook payment_link.paid, or "Check payment" in the console) AiCreditCheckoutService
 * adds the credits once, issues the GST invoice and emails the receipt, as for a dashboard recharge.
 */
export class AiPaymentLinkService {
  constructor(
    private readonly links: PaymentLinkStore,
    private readonly payments: PaymentStore,
    private readonly wallets: AiCreditWallets,
    private readonly catalogue: BillingCatalogueService,
    private readonly checkout: AiCreditCheckoutService,
    private readonly gateway: PaymentLinkGateway | null,
    private readonly hotel: HotelLookup,
    private readonly mailer: Mailer,
    private readonly whatsapp: WhatsappSender | null,
    private readonly logger: Logger,
    private readonly template: PaymentLinkTemplate = DEFAULT_PAYMENT_LINK_TEMPLATE,
    private readonly now: () => Date = () => new Date(),
  ) {}

  get configured(): boolean {
    return this.gateway !== null;
  }

  get whatsappReady(): boolean {
    return this.whatsapp !== null;
  }

  list(query: PaymentLinkQuery) {
    return this.links.list(query);
  }

  async get(id: string): Promise<PaymentLinkRecord> {
    const link = await this.links.byId(id);
    if (!link) throw new PaymentLinkNotFoundError();
    return link;
  }

  async contacts(ndid: string): Promise<LinkContacts> {
    const h = await this.hotel(ndid);
    const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => Boolean(x && x.trim())))];
    return { hotelName: h.hotelName, emails: uniq([h.hotelEmail, h.ownerEmail]), phones: uniq([h.hotelPhone]) };
  }

  /** Prices the link on the server (package or amount + GST), makes it at Razorpay and records it. */
  async create(input: CreatePaymentLinkInput): Promise<PaymentLinkRecord> {
    if (!this.gateway) throw new PaymentLinksNotConfiguredError();
    const [rows, settings, wallet, hotel] = await Promise.all([
      this.wallets.packages(),
      this.catalogue.settings(),
      this.wallets.wallet(input.ndid),
      this.hotel(input.ndid),
    ]);
    if (wallet.status === "suspended") throw new AiWalletSuspendedError();

    let packageId = CUSTOM_PACKAGE_ID;
    let packageName = "Custom amount";
    let credits: number;
    let pricePaise: number;
    if (input.packageId) {
      const row = AiCreditCheckoutService.sellable(rows).find((p) => p.id === input.packageId);
      if (!row) throw new AiCreditPackageNotAvailableError();
      packageId = row.id;
      packageName = row.name;
      credits = row.credits;
      pricePaise = Math.round(row.price * 100);
    } else {
      credits = Math.round(input.amount ?? 0);
      pricePaise = credits * 100;
    }
    const gstPaise = Math.round((pricePaise * settings.gstPercent) / 100);
    const totalPaise = pricePaise + gstPaise;
    const now = this.now();
    const expiresAt = new Date(now.getTime() + input.expiresInDays * DAY_MS);
    const what = AiPaymentLinkService.what(packageName, credits, packageId);

    const link = await this.gateway.createPaymentLink({
      amountPaise: totalPaise,
      currency: "INR",
      referenceId: `ai_${new Types.ObjectId().toHexString()}`,
      description: `Eazotel AI wallet: ${what} (GST included)`,
      customer: {
        ...(hotel.hotelName ? { name: hotel.hotelName } : {}),
        ...(hotel.hotelEmail || hotel.ownerEmail ? { email: (hotel.hotelEmail ?? hotel.ownerEmail)! } : {}),
      },
      expiresAt,
      // purpose ai_credits: gian's own recharge webhook skips what it didn't make
      notes: { ndid: input.ndid, purpose: "ai_credits", package: packageName, credits: String(credits), source: "payment_link" },
    });

    const purchase: AiCreditsPurchase = {
      packageId,
      packageName,
      credits,
      taxablePaise: pricePaise,
      gstPercent: settings.gstPercent,
      gstPaise,
      totalPaise,
    };
    await this.payments.create({
      ndid: input.ndid,
      orderId: link.id,
      paymentId: null,
      planId: null,
      amount: totalPaise,
      currency: "INR",
      status: "created",
      method: null,
      paidAt: null,
      createdAt: now,
      source: "gian-new",
      kind: "ai_credits",
      terms: null,
      quote: null,
      offerCode: null,
      periodStart: null,
      periodEnd: null,
      autoRenewRequested: false,
      createdBy: input.by,
      aiCredits: purchase,
    });
    const record = await this.links.create({
      linkId: link.id,
      ndid: input.ndid,
      hotelName: hotel.hotelName,
      url: link.url,
      status: "created",
      packageId: packageId === CUSTOM_PACKAGE_ID ? null : packageId,
      packageName,
      credits,
      taxablePaise: pricePaise,
      gstPercent: settings.gstPercent,
      gstPaise,
      totalPaise,
      currency: "INR",
      note: input.note?.trim() || null,
      expiresAt,
      createdBy: input.by,
      createdAt: now,
    });
    this.logger.info({ ndid: input.ndid, linkId: link.id, totalPaise, by: input.by }, "AI credits payment link made");
    return record;
  }

  /** Sends an open link to each address; every send is recorded, and one failure doesn't stop the rest. */
  async send(id: string, channel: PaymentLinkChannel, to: string[], by: string): Promise<SendResult[]> {
    const link = await this.get(id);
    if (link.status !== "created") throw new PaymentLinkClosedError(link.status);
    if (channel === "whatsapp" && !this.whatsapp) throw new PaymentLinkWhatsappOffError();
    const results: SendResult[] = [];
    for (const address of [...new Set(to.map((t) => t.trim()).filter(Boolean))]) {
      let error: string | null = null;
      try {
        if (channel === "email") await this.mailer.send(AiPaymentLinkService.email(link, address));
        else
          await this.whatsapp!.sendTemplate({
            to: address.replace(/[^\d]/g, ""),
            template: this.template.name,
            language: this.template.language,
            params: AiPaymentLinkService.whatsappParams(link),
          });
      } catch (e) {
        error = e instanceof Error ? e.message.slice(0, 300) : "Not sent";
        this.logger.warn({ err: e, linkId: link.linkId, channel }, "AI credits payment link not sent");
      }
      const sent: PaymentLinkSend = { channel, to: address, at: this.now(), ok: error === null, error, by };
      await this.links.addSend(link.id, sent);
      results.push({ channel, to: address, ok: sent.ok, error });
    }
    return results;
  }

  /** Asks Razorpay how the link stands, and adds the credits if it was paid (webhook missed). */
  async refresh(id: string): Promise<PaymentLinkRecord> {
    const link = await this.get(id);
    if (!this.gateway || link.status !== "created") return link;
    await this.apply(await this.gateway.fetchPaymentLink(link.linkId));
    return this.get(id);
  }

  async cancel(id: string): Promise<PaymentLinkRecord> {
    const link = await this.get(id);
    if (link.status !== "created") throw new PaymentLinkClosedError(link.status);
    if (!this.gateway) throw new PaymentLinksNotConfiguredError();
    const fresh = await this.gateway.fetchPaymentLink(link.linkId);
    // paid in the meantime: credit it instead of cancelling
    if (fresh.status === "paid") await this.apply(fresh);
    else await this.apply(await this.gateway.cancelPaymentLink(link.linkId));
    return this.get(id);
  }

  /** Razorpay's webhook: payment_link.paid / .expired / .cancelled. False when the link isn't ours. */
  async onWebhook(
    event: string,
    entity: { id?: string; status?: string },
    payment: { id?: string; method?: string | null } | null,
  ): Promise<boolean> {
    if (!entity.id) return false;
    const link = await this.links.byLinkId(entity.id);
    if (!link) return false;
    const status = event === "payment_link.paid" ? "paid" : event === "payment_link.expired" ? "expired" : event === "payment_link.cancelled" ? "cancelled" : null;
    if (!status) return true;
    await this.apply({
      id: entity.id,
      url: link.url,
      status,
      amountPaise: link.totalPaise,
      payments: payment?.id ? [{ paymentId: payment.id, method: payment.method ?? null }] : [],
    });
    return true;
  }

  private async apply(fresh: PaymentLink): Promise<void> {
    const now = this.now();
    if (fresh.status === "paid") {
      const paid = fresh.payments[0];
      if (!paid) return;
      // adds the credits once (claim + ledger key), issues the invoice and emails the receipt
      await this.checkout.applyPaid(fresh.id, { paymentId: paid.paymentId, method: paid.method, paidAt: now });
      await this.links.setStatus(fresh.id, "paid", { paymentId: paid.paymentId, at: now });
    } else if (fresh.status === "expired" || fresh.status === "cancelled") {
      await this.links.setStatus(fresh.id, fresh.status);
      await this.payments.markFailed(fresh.id, `Payment link ${fresh.status}`, null);
    }
  }

  static what(packageName: string, credits: number, packageId: string | null): string {
    const amount = `₹${credits.toLocaleString("en-IN")} of AI credits`;
    return packageId && packageId !== CUSTOM_PACKAGE_ID ? `${packageName} package (${amount})` : amount;
  }

  static whatsappParams(link: PaymentLinkRecord): string[] {
    return [
      link.hotelName ?? "there",
      AiPaymentLinkService.what(link.packageName, link.credits, link.packageId),
      `${rupees(link.totalPaise)} (GST included)`,
      link.url,
      day(link.expiresAt),
    ];
  }

  static email(link: PaymentLinkRecord, to: string) {
    const what = AiPaymentLinkService.what(link.packageName, link.credits, link.packageId);
    const text = [
      `Hello${link.hotelName ? ` ${link.hotelName}` : ""},`,
      "",
      `Here is your payment link to recharge your Eazotel AI wallet with ${what}.`,
      "",
      `Price: ${rupees(link.taxablePaise)} + GST ${link.gstPercent}% ${rupees(link.gstPaise)} = ${rupees(link.totalPaise)}`,
      "",
      `Pay here: ${link.url}`,
      `The link works until ${day(link.expiresAt)}.`,
      ...(link.note ? ["", link.note] : []),
      "",
      "The credits go into your AI wallet as soon as you pay, and you get a GST invoice by email.",
      "",
      "Team Eazotel",
    ].join("\n");
    return { to, subject: `Recharge your Eazotel AI wallet: ${rupees(link.totalPaise)}`, text };
  }
}
