import { UnauthorizedError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";
import type { ProfileRecord } from "../../profiles/index.js";
import { SubscriptionRule, type SubscriptionRecord } from "../../subscriptions/index.js";
import type { UserRecord } from "../../users/index.js";
import type {
  SessionAccount,
  SessionProperty,
  SessionSources,
  SessionSubscription,
  SessionView,
} from "../types/session.types.js";

/**
 * Builds the hotel dashboard's start-up answer in one go, replacing nexon's getuser,
 * user-details and cms/get/navbar plus gian's subscription/my.
 *
 * All four reads run at the same time. The person is read fresh from the database (not from
 * the token), so access changed by an owner shows at the next start-up, not after the token
 * expires. Access is the signed-in person's own: nexon's getuser gave every member the
 * first user's (the owner's) flags.
 */
export class SessionViewService {
  constructor(
    private readonly sources: SessionSources,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async load(auth: AuthContext): Promise<SessionView> {
    const [user, profile, links, subscription, logos] = await Promise.all([
      this.sources.users.findById(auth.userId),
      this.sources.profiles.findByNdid(auth.ndid),
      this.sources.links.findByNdid(auth.ndid),
      this.sources.subscriptions.findByNdid(auth.ndid),
      // a missing logo never stops the dashboard from opening
      this.sources.logos?.findByNdid(auth.ndid).catch(() => ({})) ?? Promise.resolve({}),
    ]);
    // removed or switched off since the token was issued; a moved user must sign in again
    if (!user || !user.isActive || user.ndid !== auth.ndid) throw new UnauthorizedError();

    const properties = SessionViewService.properties(user, profile, logos as Record<string, string>);
    const account: SessionAccount | null = profile
      ? {
          ndid: profile.ndid,
          name: profile.hotelName,
          domain: profile.domain,
          email: profile.hotelEmail,
          phone: profile.hotelPhone,
          currency: profile.currency,
          links: { website: links?.website ?? null, bookingEngine: links?.bookingEngine ?? null },
        }
      : null;

    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.displayName ?? user.userName,
        phone: user.phone,
        role: user.role,
        isOwner: user.isAdmin,
      },
      perms: [...user.scopes],
      account,
      properties,
      subscription: subscription ? this.subscription(subscription) : null,
      needsOnboarding: !profile || !profile.hotelName || profile.properties.length === 0,
      switchedBy: auth.actor ? { id: auth.actor.sub, email: auth.actor.email } : null,
    };
  }

  /**
   * Same rule as AuthContext.can: an owner opens every property (with the property's own
   * flags when assigned to it, else the account flags); a member only the assigned ones.
   * An assigned hid the profile no longer has is left out.
   */
  private static properties(user: UserRecord, profile: ProfileRecord | null, logos: Record<string, string> = {}): SessionProperty[] {
    if (!profile) return [];
    const assigned = new Map(user.locations.map((l) => [l.hid, l.scopes]));
    return profile.properties
      .filter((p) => user.isAdmin || assigned.has(p.hid))
      .map((p) => ({
        hid: p.hid,
        name: p.name,
        city: p.city,
        state: p.state,
        country: p.country,
        pinCode: p.pinCode,
        logoUrl: logos[p.hid] ?? null,
        perms: [...(assigned.get(p.hid) ?? user.scopes)],
      }));
  }

  private subscription(s: SubscriptionRecord): SessionSubscription {
    const now = this.now();
    return {
      plan: s.plan ? { id: s.plan.id, name: s.plan.name } : null,
      status: s.status,
      state: SubscriptionRule.state(s, now),
      startDate: s.startDate.toISOString(),
      endDate: s.endDate.toISOString(),
      autoRenew: s.autoRenew,
      stopped: s.staffStop ? { kind: s.staffStop.kind, at: s.staffStop.at.toISOString(), reason: s.staffStop.reason } : null,
      apps: s.apps.map((a) => ({
        code: a.code,
        name: a.name,
        isTrial: a.isTrial,
        endDate: a.endDate.toISOString(),
        active: a.endDate > now,
      })),
      appAccess: { ...s.appAccess },
    };
  }
}
