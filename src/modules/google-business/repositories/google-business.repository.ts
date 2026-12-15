import { createHash, randomBytes } from "node:crypto";

import mongoose from "mongoose";

import type {
  GoogleBusinessLocation,
  GoogleReview,
} from "../../../integrations/google-business/google-business.client.js";
import {
  DEFAULT_SETTINGS,
  type AutopilotSettings,
  type BusinessLogin,
  type ConnectStart,
  type GoogleBusinessStore,
  type LocationRecord,
  type ReviewFilter,
  type ReviewPageResult,
  type ReviewRecord,
} from "../types/google-business.types.js";

/** a reply claim older than this was left by a crashed run and may be taken again */
const CLAIM_TTL_MS = 5 * 60_000;
const POSITIVE = ["FOUR", "FIVE"];
const NEGATIVE = ["ONE", "TWO", "THREE"];

type Doc = Record<string, unknown>;
/** settings and leases are keyed by text ids */
type KeyedDoc = { _id: string } & Record<string, unknown>;

/**
 * The Google reviews data, in gian's collections (gian built this feature first; gian-new's
 * Integrations page already counts gbplocations):
 *
 *   gbplogins                      one per Google sign-in of a client (refresh token sealed)
 *   gbplocations                   the listings of those sign-ins
 *   gbpreviews                     their reviews, with our AI draft and reply state
 *   google_business_settings       auto-reply settings per listing, and the autopilot lease
 *   google_business_connect_sessions  sign-ins under way (TTL)
 *
 * Every query is scoped by ndid: one client never reads another's listings.
 */
export class GoogleBusinessRepository implements GoogleBusinessStore {
  private col(name: string) {
    return mongoose.connection.collection<Doc>(name);
  }
  private get loginsCol() {
    return this.col("gbplogins");
  }
  private get locationsCol() {
    return this.col("gbplocations");
  }
  private get reviewsCol() {
    return this.col("gbpreviews");
  }
  private get settingsCol() {
    return mongoose.connection.collection<KeyedDoc>("google_business_settings");
  }
  private get sessionsCol() {
    return mongoose.connection.collection<{
      _id: string;
      ndid: string;
      userId: string;
      origin: string;
      expiresAt: Date;
    }>("google_business_connect_sessions");
  }

  async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.loginsCol.createIndex({ ndid: 1, googleAccountId: 1 }, { unique: true }),
      this.locationsCol.createIndex({ ndid: 1, locationId: 1 }, { unique: true }),
      this.reviewsCol.createIndex({ ndid: 1, reviewId: 1 }, { unique: true }),
      this.reviewsCol.createIndex({ ndid: 1, locationId: 1, createTime: -1 }),
      this.settingsCol.createIndex({ autoReplyEnabled: 1, _id: 1 }),
      this.sessionsCol.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    ]);
  }

  // ── sign-ins ──────────────────────────────────────────────────────────────

  async saveLogin(
    ndid: string,
    l: { googleAccountId: string; googleEmail: string | null; sealedToken: string },
  ): Promise<void> {
    const now = new Date();
    await this.loginsCol.updateOne(
      { ndid, googleAccountId: l.googleAccountId },
      {
        $set: { googleEmail: l.googleEmail, refreshToken: l.sealedToken, isConnected: true, updatedAt: now },
        $unset: { accessToken: "", accessTokenExpiry: "" },
        $setOnInsert: { ndid, googleAccountId: l.googleAccountId, createdAt: now },
      },
      { upsert: true },
    );
  }

  async sealedToken(ndid: string, googleAccountId: string): Promise<string | null> {
    const doc = await this.loginsCol.findOne(
      { ndid, googleAccountId, isConnected: true },
      { projection: { refreshToken: 1 } },
    );
    return typeof doc?.refreshToken === "string" ? doc.refreshToken : null;
  }

  async logins(ndid: string): Promise<BusinessLogin[]> {
    const docs = await this.loginsCol
      .find({ ndid, isConnected: true }, { projection: { refreshToken: 0, accessToken: 0 } })
      .limit(20)
      .toArray();
    return docs.map((d) => ({
      ndid,
      googleAccountId: String(d.googleAccountId),
      googleEmail: typeof d.googleEmail === "string" ? d.googleEmail : null,
      isConnected: true,
    }));
  }

  async removeLogin(ndid: string, googleAccountId: string): Promise<string | null> {
    const login = await this.loginsCol.findOneAndDelete({ ndid, googleAccountId });
    const locationIds = (
      await this.locationsCol
        .find({ ndid, googleAccountId }, { projection: { locationId: 1 } })
        .limit(1000)
        .toArray()
    ).map((l) => String(l.locationId));
    await Promise.all([
      this.locationsCol.deleteMany({ ndid, googleAccountId }),
      this.reviewsCol.deleteMany({ ndid, locationId: { $in: locationIds } }),
      this.settingsCol.deleteMany({ ndid, locationId: { $in: locationIds } }),
    ]);
    return typeof login?.refreshToken === "string" ? login.refreshToken : null;
  }

  // ── listings ──────────────────────────────────────────────────────────────

  async replaceLocations(
    ndid: string,
    googleAccountId: string,
    locations: GoogleBusinessLocation[],
    now: Date,
  ): Promise<void> {
    if (locations.length) {
      await this.locationsCol.bulkWrite(
        locations.map((l) => ({
          updateOne: {
            filter: { ndid, locationId: l.locationId },
            update: {
              $set: {
                googleAccountId,
                gbpAccountId: l.accountId,
                locationName: l.locationName,
                websiteUri: l.websiteUri,
                phoneNumbers: { primaryPhone: l.primaryPhone },
                address: l.address,
                categories: { primaryCategory: l.primaryCategory ? { displayName: l.primaryCategory } : null },
                isVerified: l.isVerified,
                updatedAt: now,
              },
              $setOnInsert: { ndid, locationId: l.locationId, createdAt: now },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      );
    }
    const keep = locations.map((l) => l.locationId);
    const gone = (
      await this.locationsCol
        .find({ ndid, googleAccountId, locationId: { $nin: keep } }, { projection: { locationId: 1 } })
        .limit(1000)
        .toArray()
    ).map((l) => String(l.locationId));
    if (gone.length) {
      await Promise.all([
        this.locationsCol.deleteMany({ ndid, locationId: { $in: gone } }),
        this.reviewsCol.deleteMany({ ndid, locationId: { $in: gone } }),
        this.settingsCol.deleteMany({ ndid, locationId: { $in: gone } }),
      ]);
    }
  }

  async locations(ndid: string): Promise<LocationRecord[]> {
    const docs = await this.locationsCol.find({ ndid }).sort({ locationName: 1 }).limit(500).toArray();
    return docs.map(GoogleBusinessRepository.location);
  }

  async location(ndid: string, locationId: string): Promise<LocationRecord | null> {
    const doc = await this.locationsCol.findOne({ ndid, locationId });
    return doc ? GoogleBusinessRepository.location(doc) : null;
  }

  async setLocationStats(
    ndid: string,
    locationId: string,
    stats: { averageRating: number | null; totalReviewCount: number | null },
    now: Date,
  ): Promise<void> {
    await this.locationsCol.updateOne({ ndid, locationId }, { $set: { ...stats, lastSyncTime: now, updatedAt: now } });
  }

  // ── reviews ───────────────────────────────────────────────────────────────

  async upsertReviews(ndid: string, locationId: string, reviews: GoogleReview[]): Promise<void> {
    if (!reviews.length) return;
    await this.reviewsCol.bulkWrite(
      reviews.map((r) => ({
        updateOne: {
          filter: { ndid, reviewId: r.reviewId },
          update: {
            $set: {
              locationId,
              reviewerDisplayName: r.reviewerDisplayName,
              reviewerPhotoUrl: r.reviewerPhotoUrl,
              starRating: r.starRating,
              comment: r.comment,
              createTime: r.createTime,
              updateTime: r.updateTime,
              // a reply made on Google itself counts too
              ...(r.replyComment
                ? { replyComment: r.replyComment, replyUpdateTime: r.replyUpdateTime, hasReply: true }
                : {}),
            },
            $setOnInsert: {
              ndid,
              reviewId: r.reviewId,
              aiReplyDraft: null,
              isAutoReplied: false,
              ...(r.replyComment
                ? { replyStatus: "posted" }
                : { replyComment: null, replyUpdateTime: null, hasReply: false, replyStatus: "none" }),
            },
          },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  }

  async reviews(
    ndid: string,
    locationId: string,
    filter: ReviewFilter,
    page: number,
    limit: number,
  ): Promise<ReviewPageResult> {
    const query: Doc = { ndid, locationId };
    if (filter === "replied") query.hasReply = true;
    else if (filter === "unreplied") query.hasReply = { $ne: true };
    else if (filter === "positive") query.starRating = { $in: POSITIVE };
    else if (filter === "negative") query.starRating = { $in: NEGATIVE };
    const [docs, total] = await Promise.all([
      this.reviewsCol
        .find(query)
        .sort({ createTime: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .toArray(),
      this.reviewsCol.countDocuments(query),
    ]);
    return { reviews: docs.map(GoogleBusinessRepository.review), total, page, limit };
  }

  async review(ndid: string, reviewId: string): Promise<ReviewRecord | null> {
    const doc = await this.reviewsCol.findOne({ ndid, reviewId });
    return doc ? GoogleBusinessRepository.review(doc) : null;
  }

  async saveDraft(ndid: string, reviewId: string, draft: string): Promise<void> {
    await this.reviewsCol.updateOne(
      { ndid, reviewId, hasReply: { $ne: true } },
      { $set: { aiReplyDraft: draft, replyStatus: "pending_approval" } },
    );
  }

  async claimReply(ndid: string, reviewId: string, now: Date): Promise<boolean> {
    const result = await this.reviewsCol.updateOne(
      {
        ndid,
        reviewId,
        hasReply: { $ne: true },
        $or: [
          { replyClaimedAt: { $exists: false } },
          { replyClaimedAt: null },
          { replyClaimedAt: { $lt: new Date(now.getTime() - CLAIM_TTL_MS) } },
        ],
      },
      { $set: { replyClaimedAt: now } },
    );
    return result.modifiedCount === 1;
  }

  async releaseReply(ndid: string, reviewId: string): Promise<void> {
    await this.reviewsCol.updateOne({ ndid, reviewId }, { $set: { replyClaimedAt: null } });
  }

  async markReplied(ndid: string, reviewId: string, reply: string, auto: boolean, now: Date): Promise<void> {
    await this.reviewsCol.updateOne(
      { ndid, reviewId },
      {
        $set: {
          replyComment: reply,
          replyUpdateTime: now,
          hasReply: true,
          replyStatus: auto ? "auto_posted" : "posted",
          isAutoReplied: auto,
          aiReplyDraft: null,
          replyClaimedAt: null,
        },
      },
    );
  }

  // ── settings ──────────────────────────────────────────────────────────────

  async settings(ndid: string, locationId: string): Promise<AutopilotSettings> {
    const doc = await this.settingsCol.findOne({ _id: GoogleBusinessRepository.settingsId(ndid, locationId) });
    return GoogleBusinessRepository.settingsOf(doc);
  }

  async saveSettings(
    ndid: string,
    locationId: string,
    changes: Partial<AutopilotSettings>,
  ): Promise<AutopilotSettings> {
    const doc = await this.settingsCol.findOneAndUpdate(
      { _id: GoogleBusinessRepository.settingsId(ndid, locationId) },
      { $set: { ...changes, updatedAt: new Date() }, $setOnInsert: { ndid, locationId } },
      { upsert: true, returnDocument: "after" },
    );
    return GoogleBusinessRepository.settingsOf(doc);
  }

  async autopilotListings(after: string | null, limit: number) {
    const docs = await this.settingsCol
      .find({ autoReplyEnabled: true, ...(after ? { _id: { $gt: after } } : {}) })
      .sort({ _id: 1 })
      .limit(limit)
      .toArray();
    return docs.map((d) => ({
      key: String(d._id),
      ndid: String(d.ndid),
      locationId: String(d.locationId),
      settings: GoogleBusinessRepository.settingsOf(d),
    }));
  }

  // ── sign-in windows ───────────────────────────────────────────────────────

  async startConnect(start: ConnectStart, ttlMs: number): Promise<string> {
    const state = randomBytes(24).toString("base64url");
    await this.sessionsCol.insertOne({
      _id: GoogleBusinessRepository.hash(state),
      ...start,
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return state;
  }

  async takeConnect(state: string): Promise<ConnectStart | null> {
    const doc = await this.sessionsCol.findOneAndDelete({
      _id: GoogleBusinessRepository.hash(state),
      expiresAt: { $gt: new Date() },
    });
    return doc ? { ndid: doc.ndid, userId: doc.userId, origin: doc.origin } : null;
  }

  async lease(name: string, holder: string, ttlMs: number): Promise<boolean> {
    const now = new Date();
    try {
      await this.settingsCol.updateOne(
        { _id: `lease:${name}`, $or: [{ until: { $lt: now } }, { holder }] },
        { $set: { holder, until: new Date(now.getTime() + ttlMs) } },
        { upsert: true },
      );
      return true;
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return false;
      throw err;
    }
  }

  // ── mapping ───────────────────────────────────────────────────────────────

  private static settingsId(ndid: string, locationId: string): string {
    return `${ndid}|${locationId}`;
  }

  private static settingsOf(doc: Doc | null): AutopilotSettings {
    if (!doc) return { ...DEFAULT_SETTINGS };
    return {
      autoReplyEnabled: doc.autoReplyEnabled === true,
      autoReplyMinStars:
        typeof doc.autoReplyMinStars === "number" ? doc.autoReplyMinStars : DEFAULT_SETTINGS.autoReplyMinStars,
      autoReplyTone:
        doc.autoReplyTone === "friendly" || doc.autoReplyTone === "luxury"
          ? doc.autoReplyTone
          : DEFAULT_SETTINGS.autoReplyTone,
      autoReplySignature: typeof doc.autoReplySignature === "string" ? doc.autoReplySignature : "",
    };
  }

  private static location(d: Doc): LocationRecord {
    const category = (d.categories as { primaryCategory?: { displayName?: string } | null } | undefined)
      ?.primaryCategory;
    return {
      ndid: String(d.ndid),
      googleAccountId: String(d.googleAccountId),
      gbpAccountId: String(d.gbpAccountId ?? ""),
      locationId: String(d.locationId),
      locationName: String(d.locationName ?? ""),
      websiteUri: typeof d.websiteUri === "string" ? d.websiteUri : null,
      phoneNumbers: { primaryPhone: (d.phoneNumbers as { primaryPhone?: string } | undefined)?.primaryPhone ?? null },
      address: (d.address as LocationRecord["address"]) ?? null,
      categories: { primaryCategory: category?.displayName ? { displayName: category.displayName } : null },
      isVerified: d.isVerified === true,
      averageRating: typeof d.averageRating === "number" ? d.averageRating : null,
      totalReviewCount: typeof d.totalReviewCount === "number" ? d.totalReviewCount : null,
      lastSyncTime: d.lastSyncTime instanceof Date ? d.lastSyncTime : null,
    };
  }

  private static review(d: Doc): ReviewRecord {
    const date = (v: unknown) => (v instanceof Date ? v : null);
    return {
      ndid: String(d.ndid),
      locationId: String(d.locationId),
      reviewId: String(d.reviewId),
      reviewerDisplayName: String(d.reviewerDisplayName ?? "Anonymous"),
      reviewerPhotoUrl: typeof d.reviewerPhotoUrl === "string" ? d.reviewerPhotoUrl : null,
      starRating: d.starRating as ReviewRecord["starRating"],
      comment: typeof d.comment === "string" ? d.comment : "",
      createTime: date(d.createTime) ?? new Date(0),
      updateTime: date(d.updateTime) ?? new Date(0),
      replyComment: typeof d.replyComment === "string" ? d.replyComment : null,
      replyUpdateTime: date(d.replyUpdateTime),
      hasReply: d.hasReply === true,
      aiReplyDraft: typeof d.aiReplyDraft === "string" ? d.aiReplyDraft : null,
      replyStatus: (d.replyStatus as ReviewRecord["replyStatus"]) ?? "none",
      isAutoReplied: d.isAutoReplied === true,
    };
  }

  private static hash(text: string): string {
    return createHash("sha256").update(text).digest("base64url");
  }
}
