import type { HotelLinksPort, HotelLogosPort, ProfilesPort } from "../../profiles/index.js";
import type { SubscriptionsPort, SubscriptionState } from "../../subscriptions/index.js";
import type { UsersPort } from "../../users/index.js";

/** What the session module reads from other modules. Tests pass in-memory fakes. */
export interface SessionSources {
  users: Pick<UsersPort, "findById">;
  profiles: Pick<ProfilesPort, "findByNdid">;
  links: HotelLinksPort;
  /** optional: without it no property has a logo (older tests) */
  logos?: HotelLogosPort;
  subscriptions: Pick<SubscriptionsPort, "findByNdid">;
}

/** The signed-in person (never the password hash). */
export interface SessionUser {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  role: string | null;
  /** the account holder or an account admin: every property, Team management */
  isOwner: boolean;
}

/** One property the signed-in person may open, with what they may do there. */
export interface SessionProperty {
  hid: string;
  name: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  pinCode: string | null;
  /** the property's logo (its website's footer logo), or null: the dashboard then shows the initial */
  logoUrl: string | null;
  /** access-scope flags that are on for this person here, e.g. "bookingEngine" */
  perms: string[];
}

export interface SessionAccount {
  ndid: string;
  name: string | null;
  domain: string | null;
  email: string | null;
  phone: string | null;
  currency: string | null;
  links: { website: string | null; bookingEngine: string | null };
}

export interface SessionSubscription {
  plan: { id: string; name: string } | null;
  status: string;
  /** active | ending (7 days or less) | ended | stopped (paused or expired by staff) */
  state: SubscriptionState;
  startDate: string;
  endDate: string;
  autoRenew: boolean;
  stopped: { kind: "paused" | "expired"; at: string; reason: string | null } | null;
  apps: { code: string | null; name: string | null; isTrial: boolean; endDate: string; active: boolean }[];
  /** what the dashboard unlocks, by app code (and some older keys) */
  appAccess: Record<string, boolean>;
}

/** GET /api/v1/session: everything the hotel dashboard needs at start-up. */
export interface SessionView {
  user: SessionUser;
  /** account-level access-scope flags of this person */
  perms: string[];
  account: SessionAccount | null;
  /** only the properties this person may open */
  properties: SessionProperty[];
  subscription: SessionSubscription | null;
  /** no profile, no hotel name or no property yet: the dashboard sends the user to onboarding */
  needsOnboarding: boolean;
  /** the Eazotel staff member working inside this account, or null */
  switchedBy: { id: string; email: string } | null;
}
