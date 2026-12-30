import type { PaymentGateway } from "../../../integrations/razorpay/razorpay.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { WebhookNotConfiguredError, WebhookSignatureInvalidError } from "../errors/billing.errors.js";
import type { PaymentStore } from "../types/billing.types.js";
import { AiCreditCheckoutService } from "./ai-credit-checkout.service.js";
import type { AiPaymentLinkService } from "./ai-payment-link.service.js";
import type { AutoRenewService } from "./auto-renew.service.js";
import type { CheckoutService } from "./checkout.service.js";

interface PaymentEntity {
  id?: string;
  order_id?: string | null;
  amount?: number;
  method?: string | null;
  error_description?: string | null;
}

interface WebhookBody {
  event?: string;
  payload?: {
    payment?: { entity?: PaymentEntity };
    payment_link?: { entity?: { id?: string; status?: string } };
    subscription?: { entity?: { id?: string; notes?: { ndid?: string } | unknown[] } };
  };
}

/**
 * Razorpay's webhook (Account & Settings → Webhooks → our URL). It confirms payments when the
 * browser never came back (closed tab, lost network) and drives auto-renew. Events for orders
 * that are not ours (gian's old checkout uses the same Razorpay account) are ignored.
 *
 * Subscribe to: payment.captured, payment.failed, order.paid, payment_link.paid,
 * payment_link.expired, payment_link.cancelled, subscription.authenticated,
 * subscription.activated, subscription.charged, subscription.halted, subscription.paused,
 * subscription.resumed, subscription.cancelled, subscription.completed.
 */
export class BillingWebhookService {
  constructor(
    private readonly gateway: PaymentGateway | null,
    private readonly checkout: CheckoutService,
    private readonly autoRenew: AutoRenewService,
    private readonly logger: Logger,
    private readonly aiCredits: AiCreditCheckoutService | null = null,
    private readonly payments: Pick<PaymentStore, "findByOrderId"> | null = null,
    private readonly paymentLinks: Pick<AiPaymentLinkService, "onWebhook"> | null = null,
  ) {}

  async handle(rawBody: Buffer | undefined, signature: string | undefined): Promise<void> {
    if (!this.gateway?.webhookEnabled) throw new WebhookNotConfiguredError();
    if (!rawBody || !signature || !this.gateway.verifyWebhook(rawBody, signature)) throw new WebhookSignatureInvalidError();

    const body = JSON.parse(rawBody.toString("utf8")) as WebhookBody;
    const event = body.event ?? "";
    const payment = body.payload?.payment?.entity;
    this.logger.info({ event, paymentId: payment?.id, orderId: payment?.order_id }, "razorpay webhook");

    // AI wallet payment links staff sent from the admin console
    if (event.startsWith("payment_link.")) {
      const link = body.payload?.payment_link?.entity;
      if (link && this.paymentLinks) await this.paymentLinks.onWebhook(event, link, payment ?? null);
      return;
    }

    if (event.startsWith("subscription.")) {
      const entity = body.payload?.subscription?.entity;
      if (!entity?.id) return;
      const notes = entity.notes && !Array.isArray(entity.notes) ? entity.notes : {};
      await this.autoRenew.onEvent({
        event,
        subscriptionId: entity.id,
        notesNdid: (notes as { ndid?: string }).ndid ?? null,
        payment:
          payment?.id && typeof payment.amount === "number"
            ? { id: payment.id, orderId: payment.order_id ?? null, amount: payment.amount, method: payment.method ?? null }
            : null,
      });
      return;
    }

    if (!payment?.id || !payment.order_id) return;
    if (event === "payment.captured" || event === "order.paid") {
      // AI credit recharges share the payments list; they add credits instead of a plan period
      if (this.aiCredits && this.payments && AiCreditCheckoutService.owns(await this.payments.findByOrderId(payment.order_id))) {
        await this.aiCredits.applyPaid(payment.order_id, {
          paymentId: payment.id,
          method: payment.method ?? null,
          paidAt: new Date(),
        });
        return;
      }
      await this.checkout.applyPaid(payment.order_id, {
        paymentId: payment.id,
        method: payment.method ?? null,
        paidAt: new Date(),
      });
    } else if (event === "payment.failed") {
      await this.checkout.failed(payment.order_id, payment.error_description ?? "Payment failed", payment.id);
    }
  }
}
