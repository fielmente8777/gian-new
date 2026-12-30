import { Types } from "mongoose";

import type { PaymentGateway } from "../../../integrations/razorpay/razorpay.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import {
  AiCreditPackageNotAvailableError,
  AiWalletSuspendedError,
  BillingNotConfiguredError,
  OrderNotFoundError,
  PaymentSignatureInvalidError,
  PriceChangedError,
} from "../errors/billing.errors.js";
import type { AiCreditsPurchase, PaymentRecord, PaymentStore } from "../types/billing.types.js";
import type { BillingCatalogueService } from "./billing-catalogue.service.js";
import type { BillingNotifier } from "./billing-notifier.js";
import { CheckoutService, type BillingActor } from "./checkout.service.js";
import type { InvoiceService } from "./invoice.service.js";
import type { PaymentProvider } from "../types/zoho.types.js";
import type { ZohoInvoicingService } from "./zoho-invoicing.service.js";

/** Zoho Books, when the admin console has switched payments to it (same switch as plans). */
export interface AiCreditZoho {
  provider(): Promise<PaymentProvider>;
  connected(): Promise<boolean>;
  invoicing: Pick<ZohoInvoicingService, "invoiceForItems">;
}

/** A recharge package as the ai-credits module keeps it (gian's aicreditpackages). Price in rupees, before GST. */
export interface AiCreditPackageRow {
  id: string;
  name: string;
  credits: number;
  price: number;
  currency: string;
  status: string;
  popular: boolean;
  sortOrder: number;
}

/**
 * What AI credit checkout needs from the ai-credits module: the packages, the wallet and a way
 * to add paid credits. The container wires it; tests use a fake.
 */
export interface AiCreditWallets {
  packages(): Promise<AiCreditPackageRow[]>;
  wallet(ndid: string): Promise<{ status: "active" | "suspended"; balance: number; available: number }>;
  /**
   * How a package is shown: tokens per ₹ of wallet balance (display only, set in the admin
   * console) and the price of one WhatsApp AI reply, for the "about N replies" estimate.
   */
  display(): Promise<{ tokensPerRupee: number; replyPrice: number }>;
  /** adds the credits once per order (ledger key purchase:<orderId>) */
  purchase(input: {
    ndid: string;
    credits: number;
    orderId: string;
    paymentId: string;
    description: string;
    amountPaise: number;
    currency: string;
  }): Promise<{ balanceAfter: number; replayed: boolean }>;
}

/**
 * One package as the dashboard shows it: the price before GST, the GST and the total, what it
 * adds to the wallet (credits, 1 credit = ₹1) and that amount shown as tokens and as WhatsApp
 * AI replies. Tokens and replies are estimates for display; the wallet is charged in ₹.
 */
export interface AiCreditOffer {
  id: string;
  name: string;
  credits: number;
  tokens: number;
  replies: number;
  popular: boolean;
  currency: string;
  pricePaise: number;
  gstPaise: number;
  totalPaise: number;
}

export interface AiCreditShopView {
  packages: AiCreditOffer[];
  gstPercent: number;
  tokensPerRupee: number;
  /** ₹ per WhatsApp AI reply */
  replyPrice: number;
  wallet: { status: "active" | "suspended"; balance: number; available: number };
  /** owner, account admin or Eazotel staff */
  canPay: boolean;
  /** the chosen way to pay is set up (Razorpay keys, or Zoho Books connected) */
  paymentsReady: boolean;
  /** razorpay: pay in the dashboard; zoho: pay the Zoho Books invoice checkout makes */
  paymentProvider: PaymentProvider;
}

export type AiCreditCheckoutStart =
  | {
      status: "pending";
      orderId: string;
      amountPaise: number;
      currency: string;
      keyId: string;
      description: string;
      prefill: { name: string | null; email: string };
      purchase: AiCreditsPurchase;
    }
  | {
      /** a Zoho Books invoice was made (and emailed): open `invoiceUrl` to pay; credits go in once Zoho says paid */
      status: "invoice";
      orderId: string;
      invoiceId: string;
      invoiceNumber: string;
      invoiceUrl: string | null;
      totalPaise: number;
      purchase: AiCreditsPurchase;
    };

export interface AiCreditConfirmResult {
  /** credits were added by this call or an earlier one (browser and webhook race) */
  credited: boolean;
  credits: number;
  balance: number | null;
}

/**
 * Buys AI credits the way plans are bought: the server prices the package (price + GST), opens
 * a Razorpay order, the browser pays, the signature (or Razorpay's webhook) confirms it, and the
 * credits go into the wallet exactly once. The payment sits in the same `payments` list as plan
 * payments (kind "ai_credits"), gets a GST invoice and a receipt email.
 */
export class AiCreditCheckoutService {
  constructor(
    private readonly wallets: AiCreditWallets,
    private readonly catalogue: BillingCatalogueService,
    private readonly payments: PaymentStore,
    private readonly invoices: InvoiceService,
    private readonly notifier: BillingNotifier,
    private readonly gateway: PaymentGateway | null,
    private readonly hotelName: (ndid: string) => Promise<string | null>,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
    private readonly zoho: AiCreditZoho | null = null,
  ) {}

  private async provider(): Promise<PaymentProvider> {
    return this.zoho ? this.zoho.provider() : "razorpay";
  }

  /** Everything the recharge screen needs: packages with GST, the wallet and whether paying works. */
  async view(actor: BillingActor): Promise<AiCreditShopView> {
    const [rows, settings, wallet, provider, zohoConnected, display] = await Promise.all([
      this.wallets.packages(),
      this.catalogue.settings(),
      this.wallets.wallet(actor.ndid),
      this.provider(),
      this.zoho ? this.zoho.connected() : false,
      this.wallets.display(),
    ]);
    return {
      packages: AiCreditCheckoutService.sellable(rows)
        .map((row) => AiCreditCheckoutService.offer(row, settings.gstPercent, display)),
      gstPercent: settings.gstPercent,
      tokensPerRupee: display.tokensPerRupee,
      replyPrice: display.replyPrice,
      wallet,
      canPay: actor.isAdmin || actor.staffEmail !== null,
      paymentsReady: provider === "zoho" ? zohoConnected : this.gateway !== null,
      paymentProvider: provider,
    };
  }

  /** Creates the Razorpay order (or the Zoho Books invoice) for one package, priced on the server. */
  async start(
    actor: BillingActor,
    request: { packageId: string; expectedTotalPaise?: number },
  ): Promise<AiCreditCheckoutStart> {
    CheckoutService.mustPay(actor);
    const provider = await this.provider();
    if (provider === "razorpay" && !this.gateway) throw new BillingNotConfiguredError();
    if (provider === "zoho" && !(this.zoho && (await this.zoho.connected()))) throw new BillingNotConfiguredError();
    const [rows, settings, wallet] = await Promise.all([
      this.wallets.packages(),
      this.catalogue.settings(),
      this.wallets.wallet(actor.ndid),
    ]);
    if (wallet.status === "suspended") throw new AiWalletSuspendedError();
    const row = AiCreditCheckoutService.sellable(rows).find((p) => p.id === request.packageId);
    if (!row) throw new AiCreditPackageNotAvailableError();

    const offer = AiCreditCheckoutService.offer(row, settings.gstPercent);
    if (request.expectedTotalPaise !== undefined && request.expectedTotalPaise !== offer.totalPaise)
      throw new PriceChangedError();
    const purchase: AiCreditsPurchase = {
      packageId: row.id,
      packageName: row.name,
      credits: row.credits,
      taxablePaise: offer.pricePaise,
      gstPercent: settings.gstPercent,
      gstPaise: offer.gstPaise,
      totalPaise: offer.totalPaise,
    };

    const now = this.now();
    if (provider === "zoho") return this.zohoInvoice(actor, row.currency, purchase, now);

    const gateway = this.gateway!;
    const order = await gateway.createOrder({
      amountPaise: purchase.totalPaise,
      currency: offer.currency,
      receipt: `ai_${actor.ndid.slice(0, 8)}_${now.getTime()}`,
      // purpose ai_credits: gian's own recharge webhook skips orders it didn't make
      notes: { ndid: actor.ndid, purpose: "ai_credits", package: row.name, credits: String(row.credits) },
    });
    await this.payments.create(AiCreditCheckoutService.newPayment(actor, order.id, offer.currency, purchase, null, now));
    return {
      status: "pending",
      orderId: order.id,
      amountPaise: order.amount,
      currency: order.currency,
      keyId: gateway.keyId,
      description: `${row.name}: ${row.credits.toLocaleString("en-IN")} AI credits`,
      prefill: { name: await this.hotelName(actor.ndid), email: actor.email },
      purchase,
    };
  }

  /** Zoho Books: an invoice for the package; Zoho's paid webhook (or the 30-minute check) adds the credits. */
  private async zohoInvoice(
    actor: BillingActor,
    currency: string,
    purchase: AiCreditsPurchase,
    now: Date,
  ): Promise<Extract<AiCreditCheckoutStart, { status: "invoice" }>> {
    // our order id is the invoice's reference: ZohoSync finds the payment again from it
    const orderId = `zinv_${new Types.ObjectId().toHexString()}`;
    await this.payments.create(AiCreditCheckoutService.newPayment(actor, orderId, currency, purchase, "zoho", now));
    const credits = purchase.credits.toLocaleString("en-IN");
    const invoice = await this.zoho!.invoicing.invoiceForItems({
      ndid: actor.ndid,
      orderId,
      by: actor.staffEmail ?? actor.email,
      emailTo: [actor.email],
      lines: [
        {
          name: `AI credits: ${purchase.packageName} package`,
          description: `${credits} AI credits for your Eazotel AI wallet`,
          amountPaise: purchase.taxablePaise,
        },
      ],
      discountPaise: 0,
      notes: `${credits} Eazotel AI credits (${purchase.packageName} package). The credits are added to your AI wallet as soon as this invoice is paid.`,
      expectedTotalPaise: purchase.totalPaise,
    });
    return {
      status: "invoice",
      orderId,
      invoiceId: invoice.invoiceId,
      invoiceNumber: invoice.number,
      invoiceUrl: invoice.invoiceUrl,
      totalPaise: invoice.totalPaise,
      purchase,
    };
  }

  private static newPayment(
    actor: BillingActor,
    orderId: string,
    currency: string,
    purchase: AiCreditsPurchase,
    method: string | null,
    now: Date,
  ) {
    return {
      ndid: actor.ndid,
      orderId,
      paymentId: null,
      planId: null,
      amount: purchase.totalPaise,
      currency,
      status: "created" as const,
      method,
      paidAt: null,
      createdAt: now,
      source: "gian-new",
      kind: "ai_credits" as const,
      terms: null,
      quote: null,
      offerCode: null,
      periodStart: null,
      periodEnd: null,
      autoRenewRequested: false,
      createdBy: actor.staffEmail ?? actor.email,
      aiCredits: purchase,
    };
  }

  /** Razorpay checkout's handler result: verified, then credited (once, even if the webhook was first). */
  async confirm(
    actor: BillingActor,
    paid: { orderId: string; paymentId: string; signature: string },
  ): Promise<AiCreditConfirmResult> {
    if (!this.gateway) throw new BillingNotConfiguredError();
    const payment = await this.payments.findByOrderId(paid.orderId);
    if (!payment || payment.ndid !== actor.ndid || !AiCreditCheckoutService.owns(payment)) throw new OrderNotFoundError();
    if (!this.gateway.verifyPayment(paid.orderId, paid.paymentId, paid.signature))
      throw new PaymentSignatureInvalidError();
    await this.applyPaid(paid.orderId, { paymentId: paid.paymentId, method: null, paidAt: this.now() });

    const [after, wallet] = await Promise.all([this.payments.findByOrderId(paid.orderId), this.wallets.wallet(actor.ndid)]);
    return {
      credited: after?.appliedAt != null,
      credits: payment.aiCredits?.credits ?? 0,
      balance: wallet.balance,
    };
  }

  /**
   * Adds a paid order's credits. Safe to call any number of times: the claim lets one caller in
   * (a crashed one is retried after 2 minutes), and the wallet's ledger key adds the credits once.
   */
  async applyPaid(orderId: string, paid: { paymentId: string; method: string | null; paidAt: Date }): Promise<boolean> {
    const now = this.now();
    const payment = await this.payments.claim(orderId, paid, now);
    if (!payment?.aiCredits) return false;
    const bought = payment.aiCredits;
    const credited = await this.wallets.purchase({
      ndid: payment.ndid,
      credits: bought.credits,
      orderId,
      paymentId: paid.paymentId,
      // a custom-amount payment link has no package
      description: bought.packageId === "custom" ? "Recharge by payment link" : `${bought.packageName} package recharge`,
      amountPaise: payment.amount,
      currency: payment.currency,
    });
    await this.payments.markApplied(orderId, now);
    this.logger.info(
      { ndid: payment.ndid, orderId, credits: bought.credits, amount: payment.amount, replayed: credited.replayed },
      "AI credits payment applied",
    );
    // a Zoho payment already has its GST invoice, in Zoho Books
    const viaZoho = payment.method === "zoho" || orderId.startsWith("zinv_");
    const invoice = viaZoho ? null : await this.invoices.issueQuietly(orderId);
    await this.notifier.aiCreditsReceived({
      ndid: payment.ndid,
      packageName: bought.packageName,
      credits: bought.credits,
      amountPaise: payment.amount,
      paymentId: paid.paymentId,
      balanceAfter: credited.balanceAfter,
      invoice,
    });
    return true;
  }

  /** An AI credit order made by this checkout (the webhook sends every order of the account). */
  static owns(payment: PaymentRecord | null): boolean {
    return payment?.source === "gian-new" && payment.kind === "ai_credits";
  }

  /** Active INR packages with credits and a price, cheapest first (as the console sorts them). */
  static sellable(rows: AiCreditPackageRow[]): AiCreditPackageRow[] {
    return rows
      .filter((p) => p.status === "active" && p.currency === "INR" && p.credits > 0 && p.price > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.price - b.price);
  }

  /** Package price (rupees, before GST) → paise with GST, rounded to the paisa like plan quotes. */
  static offer(
    row: AiCreditPackageRow,
    gstPercent: number,
    display: { tokensPerRupee: number; replyPrice: number } = { tokensPerRupee: 0, replyPrice: 0 },
  ): AiCreditOffer {
    const pricePaise = Math.round(row.price * 100);
    const gstPaise = Math.round((pricePaise * gstPercent) / 100);
    return {
      id: row.id,
      name: row.name,
      credits: row.credits,
      tokens: Math.round(row.credits * display.tokensPerRupee),
      replies: display.replyPrice > 0 ? Math.floor(row.credits / display.replyPrice) : 0,
      popular: row.popular,
      currency: row.currency,
      pricePaise,
      gstPaise,
      totalPaise: pricePaise + gstPaise,
    };
  }
}
