import type {
  GoogleBusinessLocation,
  GoogleReview,
  StarRating,
} from "../../../integrations/google-business/google-business.client.js";

export type Tone = "professional" | "friendly" | "luxury";
export type ReviewFilter = "all" | "unreplied" | "replied" | "positive" | "negative";
export type ReplyStatus = "none" | "pending_approval" | "posted" | "auto_posted";

/** One Google account a hotel signed in with (gbplogins). The refresh token is sealed. */
export interface BusinessLogin {
  ndid: string;
  googleAccountId: string;
  googleEmail: string | null;
  isConnected: boolean;
}

/** A Business Profile listing (gbplocations), as the dashboard reads it. */
export interface LocationRecord {
  ndid: string;
  googleAccountId: string;
  gbpAccountId: string;
  /** "accounts/123/locations/456" */
  locationId: string;
  locationName: string;
  websiteUri: string | null;
  phoneNumbers: { primaryPhone: string | null };
  address: GoogleBusinessLocation["address"];
  categories: { primaryCategory: { displayName: string } | null };
  isVerified: boolean;
  averageRating: number | null;
  totalReviewCount: number | null;
  lastSyncTime: Date | null;
}

/** A review (gbpreviews), with our reply state. */
export interface ReviewRecord {
  ndid: string;
  locationId: string;
  reviewId: string;
  reviewerDisplayName: string;
  reviewerPhotoUrl: string | null;
  starRating: StarRating;
  comment: string;
  createTime: Date;
  updateTime: Date;
  replyComment: string | null;
  replyUpdateTime: Date | null;
  hasReply: boolean;
  aiReplyDraft: string | null;
  replyStatus: ReplyStatus;
  isAutoReplied: boolean;
}

/** What the AI does on its own for one listing (google_business_settings). */
export interface AutopilotSettings {
  autoReplyEnabled: boolean;
  /** 1–5: reviews with fewer stars wait for a person */
  autoReplyMinStars: number;
  autoReplyTone: Tone;
  autoReplySignature: string;
}

export const DEFAULT_SETTINGS: AutopilotSettings = {
  autoReplyEnabled: false,
  autoReplyMinStars: 4,
  autoReplyTone: "professional",
  autoReplySignature: "",
};

export interface ConnectStart {
  ndid: string;
  userId: string;
  /** the dashboard page that started it: the sign-in window reports back there */
  origin: string;
}

export interface ReviewPageResult {
  reviews: ReviewRecord[];
  total: number;
  page: number;
  limit: number;
}

/** Where the module keeps its data. One Mongo repository; tests use an in-memory one. */
export interface GoogleBusinessStore {
  // sign-ins
  saveLogin(
    ndid: string,
    login: { googleAccountId: string; googleEmail: string | null; sealedToken: string },
  ): Promise<void>;
  sealedToken(ndid: string, googleAccountId: string): Promise<string | null>;
  logins(ndid: string): Promise<BusinessLogin[]>;
  /** Forgets the sign-in and everything read with it (listings, reviews, settings). Answers the sealed token. */
  removeLogin(ndid: string, googleAccountId: string): Promise<string | null>;

  // listings
  /** Replaces the sign-in's listings with these; listings Google no longer shows are removed. */
  replaceLocations(
    ndid: string,
    googleAccountId: string,
    locations: GoogleBusinessLocation[],
    now: Date,
  ): Promise<void>;
  locations(ndid: string): Promise<LocationRecord[]>;
  location(ndid: string, locationId: string): Promise<LocationRecord | null>;
  setLocationStats(
    ndid: string,
    locationId: string,
    stats: { averageRating: number | null; totalReviewCount: number | null },
    now: Date,
  ): Promise<void>;

  // reviews
  /** Saves Google's copy; our draft and reply state are kept. */
  upsertReviews(ndid: string, locationId: string, reviews: GoogleReview[]): Promise<void>;
  reviews(
    ndid: string,
    locationId: string,
    filter: ReviewFilter,
    page: number,
    limit: number,
  ): Promise<ReviewPageResult>;
  review(ndid: string, reviewId: string): Promise<ReviewRecord | null>;
  saveDraft(ndid: string, reviewId: string, draft: string): Promise<void>;
  /**
   * Claims a review for replying: only one reply is ever posted, even with two clicks, two
   * servers or the autopilot at the same time. False when it is already replied or claimed.
   */
  claimReply(ndid: string, reviewId: string, now: Date): Promise<boolean>;
  releaseReply(ndid: string, reviewId: string): Promise<void>;
  markReplied(ndid: string, reviewId: string, reply: string, auto: boolean, now: Date): Promise<void>;

  // settings
  settings(ndid: string, locationId: string): Promise<AutopilotSettings>;
  saveSettings(ndid: string, locationId: string, changes: Partial<AutopilotSettings>): Promise<AutopilotSettings>;
  /** listings with auto-reply on, a page at a time */
  autopilotListings(
    after: string | null,
    limit: number,
  ): Promise<{ key: string; ndid: string; locationId: string; settings: AutopilotSettings }[]>;

  // sign-in windows
  startConnect(start: ConnectStart, ttlMs: number): Promise<string>;
  takeConnect(state: string): Promise<ConnectStart | null>;

  /** one runner for the autopilot across servers: true when this server holds the lease */
  lease(name: string, holder: string, ttlMs: number): Promise<boolean>;
}
