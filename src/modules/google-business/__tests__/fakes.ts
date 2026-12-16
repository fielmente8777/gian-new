import type { GianAi, ReviewReplyInput } from "../../../integrations/gian/gian-ai.client.js";
import type {
  GoogleBusinessApi,
  GoogleBusinessLocation,
  GoogleReview,
  ReviewPage,
} from "../../../integrations/google-business/google-business.client.js";
import { AppError } from "../../../shared/errors/app-error.js";
import {
  DEFAULT_SETTINGS,
  type AutopilotSettings,
  type BusinessLogin,
  type ConnectStart,
  type GoogleBusinessStore,
  type LocationRecord,
  type ReviewFilter,
  type ReviewRecord,
} from "../types/google-business.types.js";

const POSITIVE = ["FOUR", "FIVE"];

/** The Mongo repository's rules, in memory. */
export class InMemoryBusinessStore implements GoogleBusinessStore {
  logins_ = new Map<string, BusinessLogin & { sealed: string }>();
  locations_ = new Map<string, LocationRecord>();
  reviews_ = new Map<string, ReviewRecord & { claimedAt?: Date }>();
  settings_ = new Map<string, AutopilotSettings>();
  sessions = new Map<string, ConnectStart>();
  leases = new Map<string, { holder: string; until: number }>();

  async saveLogin(ndid: string, login: { googleAccountId: string; googleEmail: string | null; sealedToken: string }) {
    this.logins_.set(`${ndid}|${login.googleAccountId}`, {
      ndid,
      googleAccountId: login.googleAccountId,
      googleEmail: login.googleEmail,
      isConnected: true,
      sealed: login.sealedToken,
    });
  }
  async sealedToken(ndid: string, googleAccountId: string) {
    return this.logins_.get(`${ndid}|${googleAccountId}`)?.sealed ?? null;
  }
  async logins(ndid: string) {
    return [...this.logins_.values()].filter((l) => l.ndid === ndid).map(({ sealed: _s, ...l }) => l);
  }
  async removeLogin(ndid: string, googleAccountId: string) {
    const login = this.logins_.get(`${ndid}|${googleAccountId}`);
    this.logins_.delete(`${ndid}|${googleAccountId}`);
    for (const [k, l] of this.locations_) {
      if (l.ndid === ndid && l.googleAccountId === googleAccountId) {
        this.locations_.delete(k);
        for (const [rk, r] of this.reviews_)
          if (r.ndid === ndid && r.locationId === l.locationId) this.reviews_.delete(rk);
      }
    }
    return login?.sealed ?? null;
  }
  async replaceLocations(ndid: string, googleAccountId: string, locations: GoogleBusinessLocation[], now: Date) {
    for (const [k, l] of this.locations_)
      if (l.ndid === ndid && l.googleAccountId === googleAccountId) this.locations_.delete(k);
    for (const l of locations) {
      this.locations_.set(`${ndid}|${l.locationId}`, {
        ndid,
        googleAccountId,
        gbpAccountId: l.accountId,
        locationId: l.locationId,
        locationName: l.locationName,
        websiteUri: l.websiteUri,
        phoneNumbers: { primaryPhone: l.primaryPhone },
        address: l.address,
        categories: { primaryCategory: l.primaryCategory ? { displayName: l.primaryCategory } : null },
        isVerified: l.isVerified,
        averageRating: null,
        totalReviewCount: null,
        lastSyncTime: now,
      });
    }
  }
  async locations(ndid: string) {
    return [...this.locations_.values()].filter((l) => l.ndid === ndid);
  }
  async location(ndid: string, locationId: string) {
    return this.locations_.get(`${ndid}|${locationId}`) ?? null;
  }
  async setLocationStats(
    ndid: string,
    locationId: string,
    stats: { averageRating: number | null; totalReviewCount: number | null },
  ) {
    const l = this.locations_.get(`${ndid}|${locationId}`);
    if (l) Object.assign(l, stats);
  }
  async upsertReviews(ndid: string, locationId: string, reviews: GoogleReview[]) {
    for (const r of reviews) {
      const old = this.reviews_.get(`${ndid}|${r.reviewId}`);
      this.reviews_.set(`${ndid}|${r.reviewId}`, {
        aiReplyDraft: null,
        replyStatus: "none",
        isAutoReplied: false,
        ...old,
        ...r,
        ndid,
        locationId,
        hasReply: Boolean(r.replyComment) || Boolean(old?.hasReply),
        replyComment: r.replyComment ?? old?.replyComment ?? null,
      });
    }
  }
  async reviews(ndid: string, locationId: string, filter: ReviewFilter, page: number, limit: number) {
    const all = [...this.reviews_.values()]
      .filter((r) => r.ndid === ndid && r.locationId === locationId)
      .filter((r) =>
        filter === "replied"
          ? r.hasReply
          : filter === "unreplied"
            ? !r.hasReply
            : filter === "positive"
              ? POSITIVE.includes(r.starRating)
              : filter === "negative"
                ? !POSITIVE.includes(r.starRating)
                : true,
      )
      .sort((a, b) => b.createTime.getTime() - a.createTime.getTime());
    return { reviews: all.slice((page - 1) * limit, page * limit), total: all.length, page, limit };
  }
  async review(ndid: string, reviewId: string) {
    return this.reviews_.get(`${ndid}|${reviewId}`) ?? null;
  }
  async saveDraft(ndid: string, reviewId: string, draft: string) {
    const r = this.reviews_.get(`${ndid}|${reviewId}`);
    if (r) Object.assign(r, { aiReplyDraft: draft, replyStatus: "pending_approval" });
  }
  async claimReply(ndid: string, reviewId: string, now: Date) {
    const r = this.reviews_.get(`${ndid}|${reviewId}`);
    if (!r || r.hasReply || (r.claimedAt && now.getTime() - r.claimedAt.getTime() < 5 * 60_000)) return false;
    r.claimedAt = now;
    return true;
  }
  async releaseReply(ndid: string, reviewId: string) {
    const r = this.reviews_.get(`${ndid}|${reviewId}`);
    if (r) delete r.claimedAt;
  }
  async markReplied(ndid: string, reviewId: string, reply: string, auto: boolean, now: Date) {
    const r = this.reviews_.get(`${ndid}|${reviewId}`);
    if (r)
      Object.assign(r, {
        hasReply: true,
        replyComment: reply,
        replyUpdateTime: now,
        replyStatus: auto ? "auto_posted" : "posted",
        isAutoReplied: auto,
      });
  }
  async settings(ndid: string, locationId: string) {
    return this.settings_.get(`${ndid}|${locationId}`) ?? { ...DEFAULT_SETTINGS };
  }
  async saveSettings(ndid: string, locationId: string, changes: Partial<AutopilotSettings>) {
    const next = { ...(await this.settings(ndid, locationId)), ...changes };
    this.settings_.set(`${ndid}|${locationId}`, next);
    return next;
  }
  async autopilotListings(after: string | null, limit: number) {
    return [...this.settings_.entries()]
      .filter(([k, s]) => s.autoReplyEnabled && (after === null || k > after))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .slice(0, limit)
      .map(([key, settings]) => {
        const [ndid, locationId] = key.split("|") as [string, string];
        return { key, ndid, locationId, settings };
      });
  }
  async startConnect(start: ConnectStart) {
    const state = `state-${this.sessions.size + 1}`;
    this.sessions.set(state, start);
    return state;
  }
  async takeConnect(state: string) {
    const s = this.sessions.get(state) ?? null;
    this.sessions.delete(state);
    return s;
  }
  async lease(name: string, holder: string, ttlMs: number) {
    const now = Date.now();
    const lease = this.leases.get(name);
    if (lease && lease.until > now && lease.holder !== holder) return false;
    this.leases.set(name, { holder, until: now + ttlMs });
    return true;
  }
}

export const review = (
  locationId: string,
  id: string,
  stars: GoogleReview["starRating"],
  ageDays: number,
  now: Date,
  reply: string | null = null,
): GoogleReview => ({
  reviewId: `${locationId}/reviews/${id}`,
  reviewerDisplayName: `Guest ${id}`,
  reviewerPhotoUrl: null,
  starRating: stars,
  comment: `Stay ${id}`,
  createTime: new Date(now.getTime() - ageDays * 86_400_000),
  updateTime: new Date(now.getTime() - ageDays * 86_400_000),
  replyComment: reply,
  replyUpdateTime: null,
});

/** Google Business Profile with one account and the listings/reviews put here. */
export class FakeBusinessApi implements GoogleBusinessApi {
  listings: GoogleBusinessLocation[] = [];
  reviewsOf = new Map<string, GoogleReview[]>();
  replies: { reviewId: string; comment: string }[] = [];
  replyError: Error | null = null;
  replyDelayMs = 0;

  async accounts() {
    return [{ name: "accounts/1", accountName: "Lake" }];
  }
  async locations() {
    return this.listings;
  }
  async reviews(_token: string, locationId: string): Promise<ReviewPage> {
    const reviews = this.reviewsOf.get(locationId) ?? [];
    return { reviews, averageRating: 4.5, totalReviewCount: reviews.length, truncated: false };
  }
  async reply(_token: string, reviewId: string, comment: string) {
    if (this.replyDelayMs) await new Promise((r) => setTimeout(r, this.replyDelayMs));
    if (this.replyError) throw this.replyError;
    this.replies.push({ reviewId, comment });
  }
}

export class FakeAi implements GianAi {
  configured = true;
  calls: ReviewReplyInput[] = [];
  /** ndids without AI credits */
  broke = new Set<string>();
  async reviewReply(input: ReviewReplyInput) {
    if (this.broke.has(input.ndid)) throw new AppError(402, "AI_CREDITS_INSUFFICIENT", "Not enough AI credits");
    this.calls.push(input);
    return `Thank you, ${input.reviewerName}!`;
  }
}

export const listing = (n: number): GoogleBusinessLocation => ({
  locationId: `accounts/1/locations/${n}`,
  accountId: "accounts/1",
  locationName: `Lake Hotel ${n}`,
  websiteUri: null,
  primaryPhone: null,
  address: null,
  primaryCategory: "Hotel",
  isVerified: true,
});
