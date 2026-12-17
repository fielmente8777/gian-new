import { UNLIMITED } from "../constants/billing.constants.js";
import type { SubscriptionBillingPort } from "../../subscriptions/index.js";
import type { CatalogueStore } from "../types/billing.types.js";
import { PriceCalculator } from "./price-calculator.js";
import { PurchasePlanner } from "./purchase-planner.js";

/** How many people a hotel's plan pays for. -1 = unlimited. */
export interface SeatAllowance {
  /**
   * false = nothing is counted: no subscription, the free trial, a period that was not bought
   * on the plans page (older payments and staff renewals don't say how many users), or a plan
   * that has ended or was stopped (the dashboard is locked then anyway).
   */
  enforced: boolean;
  planName: string | null;
  /** full users, the account holder counted: the plan's own plus the extra ones bought */
  fullUsers: number;
  /** front-desk users bought; -1 when the plan includes them (a price of 0) */
  frontDeskUsers: number;
  /** rupees per month for one more, so the dashboard can say what adding someone costs */
  extraUserPrice: number;
  frontDeskUserPrice: number;
}

const OPEN: Omit<SeatAllowance, "extraUserPrice" | "frontDeskUserPrice"> = {
  enforced: false,
  planName: null,
  fullUsers: UNLIMITED,
  frontDeskUsers: UNLIMITED,
};

/**
 * Reads what the hotel bought on the plans page (the subscription's `billing` period) and turns
 * it into user limits for the team module. Only periods bought here are counted, so no hotel
 * that paid before users were sold is ever blocked from its own team.
 */
export class SeatAllowanceService {
  constructor(
    private readonly subscriptions: Pick<SubscriptionBillingPort, "snapshot">,
    private readonly catalogue: Pick<CatalogueStore, "plan" | "settings">,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async forNdid(ndid: string): Promise<SeatAllowance> {
    const [snapshot, settings] = await Promise.all([this.subscriptions.snapshot(ndid), this.catalogue.settings()]);
    const prices = { extraUserPrice: settings.seatPrice, frontDeskUserPrice: settings.frontDeskSeatPrice };
    if (!snapshot?.billing) return { ...OPEN, ...prices };
    const phase = PurchasePlanner.phase(snapshot, this.now());
    if (phase !== "active" && phase !== "ending") return { ...OPEN, ...prices };

    const plan = await this.catalogue.plan(snapshot.billing.planId);
    if (!plan) return { ...OPEN, ...prices };
    const users = PriceCalculator.users(settings, plan, snapshot.billing.seats, snapshot.billing.frontDeskSeats ?? 0);
    return {
      enforced: users.full >= 0 || users.frontDeskUserPrice > 0,
      planName: plan.name,
      fullUsers: users.full,
      frontDeskUsers: users.frontDeskUserPrice === 0 ? UNLIMITED : users.frontDesk,
      extraUserPrice: users.extraUserPrice,
      frontDeskUserPrice: users.frontDeskUserPrice,
    };
  }
}
