import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { BillingController } from "../controllers/billing.controller.js";
import {
  accountSchema,
  AiCreditCheckoutDto,
  aiCreditCheckoutSchema,
  aiCreditConfirmSchema,
  aiCreditShopSchema,
  AutoRenewDto,
  BillingDetailsDto,
  billingDetailsSchema,
  InvoiceParamsDto,
  autoRenewSchema,
  catalogueSchema,
  CheckoutDto,
  checkoutSchema,
  ConfirmAutoRenewDto,
  ConfirmPaymentDto,
  PurchaseChoiceDto,
  quoteSchema,
} from "../dtos/billing.dto.js";

const CHOICE_ERRORS = { 400: "PLAN_NOT_AVAILABLE, CYCLE_NOT_AVAILABLE, APP_NOT_AVAILABLE" };

/**
 * /api/v1/billing/*. Hotel routes take the dashboard's own token (old nexon tokens work too,
 * see the auth module). Staff routes for the same data are under /api/v1/admin/billing.
 */
export class BillingRoutes extends BaseRoutes {
  constructor(c: BillingController, auth: AuthenticateMiddleware) {
    super("/billing", { tag: "Billing" });
    const signedIn = auth.require();

    this.get(
      "/zoho/callback",
      {
        summary: "Zoho Books sign-in comes back here",
        description:
          "Not for apps: Zoho's sign-in redirects the browser here after a super admin connects Zoho Books from " +
          "the admin console. Sends it back to the console's Zoho screen with ?zoho=connected (or why it failed).",
        envelope: false,
        response: { description: "302 redirect to the admin console" },
      },
      c.zohoCallback,
    );
    this.post(
      "/webhooks/zoho",
      {
        summary: "Zoho Books webhook (invoice paid)",
        description:
          "Set up in Zoho Books → Settings → Automation → Workflow rules (Invoices, when paid) → Webhook: POST to " +
          'this URL with ?token=<ZOHO_WEBHOOK_TOKEN> and a body holding the invoice id (e.g. {"invoice_id": ' +
          '"${invoice.invoice_id}"}). The invoice is read back from Zoho\'s API; nothing else in the body is trusted.',
        errors: { 400: "WEBHOOK_SIGNATURE_INVALID", 503: "ZOHO_NOT_CONFIGURED, ZOHO_NOT_CONNECTED" },
      },
      c.zohoWebhook,
    );

    this.get(
      "/catalogue",
      {
        summary: "Plans, apps, billing cycles and offers (public)",
        description: "What the website's pricing page shows. Prices are rupees per month before GST.",
        response: { schema: catalogueSchema },
      },
      c.publicCatalogue,
    );
    this.get(
      "/account",
      {
        summary: "The hotel's plan, what it can use, the plans it can buy and its payments",
        description: "Everything the dashboard's plans and subscription pages need, in one call.",
        response: { schema: accountSchema },
      },
      signedIn,
      c.account,
    );
    this.post(
      "/quote",
      {
        summary: "Price a plan choice",
        description:
          "kind: new (no paid plan running), renew (same plan, apps and seats: added after the current end) or " +
          "change (starts today, with a credit for the unused part of the current period). An offer that doesn't " +
          "apply is explained in offerError.",
        body: PurchaseChoiceDto,
        response: { schema: quoteSchema },
        errors: CHOICE_ERRORS,
      },
      signedIn,
      c.quote,
    );
    this.post(
      "/checkout",
      {
        summary: "Start paying for a plan choice",
        description:
          "Prices the choice again on the server and creates a Razorpay order for that amount. Open Razorpay " +
          "checkout with the answer, then send its result to /checkout/confirm. A total of 0 (fully covered by " +
          "credit) is applied at once (status applied). Account owners only.",
        body: CheckoutDto,
        response: { schema: checkoutSchema },
        errors: {
          ...CHOICE_ERRORS,
          400: `${CHOICE_ERRORS[400]}, OFFER_INVALID`,
          403: "BILLING_OWNER_ONLY",
          409: "PRICE_CHANGED",
          503: "BILLING_NOT_CONFIGURED",
        },
      },
      signedIn,
      c.start,
    );
    this.post(
      "/checkout/confirm",
      {
        summary: "Confirm a payment (Razorpay checkout's handler result)",
        description: "Checks Razorpay's signature and applies the plan. Safe to repeat; the webhook does the same.",
        body: ConfirmPaymentDto,
        response: { schema: accountSchema },
        errors: { 400: "PAYMENT_SIGNATURE_INVALID", 404: "ORDER_NOT_FOUND" },
      },
      signedIn,
      c.confirm,
    );
    this.post(
      "/auto-renew",
      {
        summary: "Turn auto-renew on or off",
        description:
          "On: creates a Razorpay subscription for the current plan's renewal price, first charged at the current " +
          "end date. Open Razorpay checkout with subscription_id to authorise it, then call /auto-renew/confirm. " +
          "Off: cancels it at Razorpay.",
        body: AutoRenewDto,
        response: { schema: autoRenewSchema },
        errors: { 403: "BILLING_OWNER_ONLY", 422: "AUTO_RENEW_UNAVAILABLE", 503: "BILLING_NOT_CONFIGURED" },
      },
      signedIn,
      c.setAutoRenew,
    );
    this.post(
      "/auto-renew/confirm",
      {
        summary: "Confirm the auto-renew authorisation",
        body: ConfirmAutoRenewDto,
        response: { schema: accountSchema },
        errors: { 400: "PAYMENT_SIGNATURE_INVALID" },
      },
      signedIn,
      c.confirmAutoRenew,
    );
    this.get(
      "/ai-credits",
      {
        summary: "AI credit recharge packages, with GST, and the hotel's AI wallet",
        description:
          "Package prices are set in the admin console (AI credits → Packages) in rupees before GST; the " +
          "answer gives each one in paise: pricePaise, gstPaise and totalPaise (what the hotel pays).",
        response: { schema: aiCreditShopSchema },
      },
      signedIn,
      c.aiCreditShop,
    );
    this.post(
      "/ai-credits/checkout",
      {
        summary: "Start paying for an AI credit package",
        description:
          "Prices the package on the server (price + GST) and creates a Razorpay order. Open Razorpay checkout " +
          "with the answer, then send its result to /ai-credits/confirm. The payment shows in the hotel's " +
          "payments with kind ai_credits and gets a GST invoice. Account owners only.",
        body: AiCreditCheckoutDto,
        response: { schema: aiCreditCheckoutSchema },
        errors: {
          400: "AI_CREDIT_PACKAGE_NOT_AVAILABLE",
          403: "BILLING_OWNER_ONLY, AI_WALLET_SUSPENDED",
          409: "PRICE_CHANGED",
          503: "BILLING_NOT_CONFIGURED",
        },
      },
      signedIn,
      c.aiCreditCheckout,
    );
    this.post(
      "/ai-credits/confirm",
      {
        summary: "Confirm an AI credit payment (Razorpay checkout's handler result)",
        description:
          "Checks Razorpay's signature and adds the credits to the AI wallet. Safe to repeat; the webhook does " +
          "the same, and the credits go in once.",
        body: ConfirmPaymentDto,
        response: { schema: aiCreditConfirmSchema },
        errors: { 400: "PAYMENT_SIGNATURE_INVALID", 404: "ORDER_NOT_FOUND", 503: "BILLING_NOT_CONFIGURED" },
      },
      signedIn,
      c.aiCreditConfirm,
    );
    this.get(
      "/invoices/:id/pdf",
      {
        summary: "Download an invoice (PDF)",
        description: "One GST invoice per successful payment; the ids are in /account → payments[].invoice.",
        params: InvoiceParamsDto,
        envelope: false,
        response: { description: "application/pdf" },
        errors: { 404: "INVOICE_NOT_FOUND" },
      },
      signedIn,
      c.invoicePdf,
    );
    this.get(
      "/details",
      { summary: "The name, GSTIN and address on the hotel's invoices", response: { schema: billingDetailsSchema } },
      signedIn,
      c.billingDetails,
    );
    this.put(
      "/details",
      {
        summary: "Change the name, GSTIN and address on future invoices",
        description: "Invoices already issued never change. Account owners only.",
        body: BillingDetailsDto,
        response: { schema: billingDetailsSchema },
        errors: { 403: "BILLING_OWNER_ONLY" },
      },
      signedIn,
      c.saveBillingDetails,
    );
    this.post(
      "/webhooks/razorpay",
      {
        summary: "Razorpay webhook",
        description: "Signed with RAZORPAY_WEBHOOK_SECRET (X-Razorpay-Signature over the raw body).",
        validate: false,
        envelope: false,
        errors: { 400: "WEBHOOK_SIGNATURE_INVALID", 503: "WEBHOOK_NOT_CONFIGURED" },
      },
      c.razorpayWebhook,
    );
  }
}
