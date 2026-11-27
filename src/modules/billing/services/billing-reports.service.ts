import type { SubscriptionBillingPort, SubscriptionBillingStats } from "../../subscriptions/index.js";
import type { NdidFilter, PaymentPage, PaymentQuery, PaymentStore, RevenueSummary } from "../types/billing.types.js";

export interface BillingOverview {
  revenue: RevenueSummary;
  subscriptions: SubscriptionBillingStats;
}

/** The admin console's billing screens: who pays, how much, and what renews next. */
export class BillingReportsService {
  constructor(
    private readonly paymentStore: PaymentStore,
    private readonly subscriptions: SubscriptionBillingPort,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** `excludeNdids`: hotels whose money and subscriptions are not counted (test accounts) */
  async overview(filter: { excludeNdids?: string[] } = {}): Promise<BillingOverview> {
    const now = this.now();
    const [revenue, subscriptions] = await Promise.all([
      this.paymentStore.revenue(now, filter),
      this.subscriptions.stats(now, filter),
    ]);
    return { revenue, subscriptions };
  }

  /** Revenue of these hotels only (the test accounts, shown apart). */
  revenue(filter: NdidFilter): Promise<RevenueSummary> {
    return this.paymentStore.revenue(this.now(), filter);
  }

  payments(query: PaymentQuery): Promise<PaymentPage> {
    return this.paymentStore.list(query);
  }
}
