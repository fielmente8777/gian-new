import { z } from "zod";

import { GoogleApiError } from "../google-analytics/google-api.error.js";

const ACCOUNTS_API = "https://mybusinessaccountmanagement.googleapis.com/v1";
const INFO_API = "https://mybusinessinformation.googleapis.com/v1";
const REVIEWS_API = "https://mybusiness.googleapis.com/v4";
const TIMEOUT_MS = 20_000;
/** Pages read per list at most: 10 × 100 listings, 20 × 50 reviews (memory and time stay bounded). */
const MAX_ACCOUNT_PAGES = 5;
const MAX_LOCATION_PAGES = 10;
export const MAX_REVIEW_PAGES = 20;
const READ_MASK = "name,title,storefrontAddress,websiteUri,phoneNumbers,categories,metadata";

const accountsSchema = z.object({
  accounts: z
    .array(z.object({ name: z.string(), accountName: z.string().optional(), type: z.string().optional() }))
    .default([]),
  nextPageToken: z.string().optional(),
});

const locationSchema = z.object({
  name: z.string(),
  title: z.string().optional(),
  websiteUri: z.string().optional(),
  phoneNumbers: z.object({ primaryPhone: z.string().optional() }).optional(),
  storefrontAddress: z
    .object({
      addressLines: z.array(z.string()).optional(),
      locality: z.string().optional(),
      administrativeArea: z.string().optional(),
      postalCode: z.string().optional(),
      regionCode: z.string().optional(),
    })
    .optional(),
  categories: z
    .object({
      primaryCategory: z.object({ displayName: z.string().optional(), name: z.string().optional() }).optional(),
    })
    .optional(),
  metadata: z.object({ hasVoiceOfMerchant: z.boolean().optional() }).optional(),
});
const locationsSchema = z.object({
  locations: z.array(locationSchema).default([]),
  nextPageToken: z.string().optional(),
});

const STARS = ["ONE", "TWO", "THREE", "FOUR", "FIVE"] as const;
const reviewSchema = z.object({
  name: z.string(),
  reviewer: z.object({ displayName: z.string().optional(), profilePhotoUrl: z.string().optional() }).optional(),
  starRating: z.string(),
  comment: z.string().optional(),
  createTime: z.string(),
  updateTime: z.string().optional(),
  reviewReply: z.object({ comment: z.string().optional(), updateTime: z.string().optional() }).optional(),
});
const reviewsSchema = z.object({
  reviews: z.array(reviewSchema).default([]),
  averageRating: z.number().optional(),
  totalReviewCount: z.number().optional(),
  nextPageToken: z.string().optional(),
});

export type StarRating = (typeof STARS)[number];

export interface GoogleBusinessAccount {
  /** "accounts/123" */
  name: string;
  accountName: string | null;
}

export interface GoogleBusinessLocation {
  /** "accounts/123/locations/456": what the reviews API takes */
  locationId: string;
  accountId: string;
  locationName: string;
  websiteUri: string | null;
  primaryPhone: string | null;
  address: z.infer<typeof locationSchema>["storefrontAddress"] | null;
  primaryCategory: string | null;
  isVerified: boolean;
}

export interface GoogleReview {
  /** "accounts/…/locations/…/reviews/…" */
  reviewId: string;
  reviewerDisplayName: string;
  reviewerPhotoUrl: string | null;
  starRating: StarRating;
  comment: string;
  createTime: Date;
  updateTime: Date;
  replyComment: string | null;
  replyUpdateTime: Date | null;
}

export interface ReviewPage {
  reviews: GoogleReview[];
  averageRating: number | null;
  totalReviewCount: number | null;
  /** more pages were left unread (MAX_REVIEW_PAGES) */
  truncated: boolean;
}

/** Google Business Profile as the dashboard's Google reviews page needs it. Tests use a fake. */
export interface GoogleBusinessApi {
  accounts(accessToken: string): Promise<GoogleBusinessAccount[]>;
  locations(accessToken: string, accountId: string): Promise<GoogleBusinessLocation[]>;
  /** newest first, `maxPages` pages of 50 */
  reviews(accessToken: string, locationId: string, maxPages?: number): Promise<ReviewPage>;
  reply(accessToken: string, reviewId: string, comment: string): Promise<void>;
}

/**
 * The Business Profile APIs over fetch: Account Management and Business Information v1 for the
 * listings, My Business v4 for reviews (Google has no newer reviews API). Every call has a 20 s
 * limit, and lists are read for a bounded number of pages.
 */
export class GoogleBusinessClient implements GoogleBusinessApi {
  async accounts(accessToken: string): Promise<GoogleBusinessAccount[]> {
    const out: GoogleBusinessAccount[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_ACCOUNT_PAGES; page++) {
      const body = accountsSchema.parse(
        await this.call(accessToken, "GET", `${ACCOUNTS_API}/accounts`, {
          pageSize: "20",
          ...(pageToken ? { pageToken } : {}),
        }),
      );
      out.push(...body.accounts.map((a) => ({ name: a.name, accountName: a.accountName ?? null })));
      pageToken = body.nextPageToken;
      if (!pageToken) break;
    }
    return out;
  }

  async locations(accessToken: string, accountId: string): Promise<GoogleBusinessLocation[]> {
    const out: GoogleBusinessLocation[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_LOCATION_PAGES; page++) {
      const body = locationsSchema.parse(
        await this.call(accessToken, "GET", `${INFO_API}/${accountId}/locations`, {
          readMask: READ_MASK,
          pageSize: "100",
          ...(pageToken ? { pageToken } : {}),
        }),
      );
      for (const l of body.locations) {
        // the information API names a listing "locations/456"; reviews need the account too
        const id = l.name.replace(/^.*?(locations\/[^/]+)$/, "$1");
        out.push({
          locationId: `${accountId}/${id}`,
          accountId,
          locationName: l.title || id,
          websiteUri: l.websiteUri ?? null,
          primaryPhone: l.phoneNumbers?.primaryPhone ?? null,
          address: l.storefrontAddress ?? null,
          primaryCategory: l.categories?.primaryCategory?.displayName ?? null,
          isVerified: l.metadata?.hasVoiceOfMerchant ?? false,
        });
      }
      pageToken = body.nextPageToken;
      if (!pageToken) break;
    }
    return out;
  }

  async reviews(accessToken: string, locationId: string, maxPages = MAX_REVIEW_PAGES): Promise<ReviewPage> {
    const reviews: GoogleReview[] = [];
    let averageRating: number | null = null;
    let totalReviewCount: number | null = null;
    let pageToken: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const body = reviewsSchema.parse(
        await this.call(accessToken, "GET", `${REVIEWS_API}/${locationId}/reviews`, {
          pageSize: "50",
          orderBy: "updateTime desc",
          ...(pageToken ? { pageToken } : {}),
        }),
      );
      averageRating = body.averageRating ?? averageRating;
      totalReviewCount = body.totalReviewCount ?? totalReviewCount;
      for (const r of body.reviews) {
        const star = STARS.find((s) => s === r.starRating);
        if (!star) continue; // STAR_RATING_UNSPECIFIED
        reviews.push({
          reviewId: r.name,
          reviewerDisplayName: r.reviewer?.displayName || "Anonymous",
          reviewerPhotoUrl: r.reviewer?.profilePhotoUrl ?? null,
          starRating: star,
          comment: r.comment ?? "",
          createTime: new Date(r.createTime),
          updateTime: new Date(r.updateTime ?? r.createTime),
          replyComment: r.reviewReply?.comment ?? null,
          replyUpdateTime: r.reviewReply?.updateTime ? new Date(r.reviewReply.updateTime) : null,
        });
      }
      pageToken = body.nextPageToken;
      if (!pageToken) return { reviews, averageRating, totalReviewCount, truncated: false };
    }
    return { reviews, averageRating, totalReviewCount, truncated: Boolean(pageToken) };
  }

  async reply(accessToken: string, reviewId: string, comment: string): Promise<void> {
    await this.call(accessToken, "PUT", `${REVIEWS_API}/${reviewId}/reply`, {}, { comment });
  }

  private async call(
    accessToken: string,
    method: "GET" | "PUT",
    url: string,
    query: Record<string, string>,
    body?: unknown,
  ): Promise<unknown> {
    const qs = new URLSearchParams(query).toString();
    let res: Response;
    try {
      res = await fetch(qs ? `${url}?${qs}` : url, {
        method,
        headers: {
          authorization: `Bearer ${accessToken}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      throw GoogleApiError.from(err);
    }
    const text = await res.text();
    if (!res.ok) throw GoogleApiError.fromAnswer(res.status, text.slice(0, 1000));
    if (!text) return {};
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new GoogleApiError("UNAVAILABLE", "Google's answer was not readable");
    }
  }
}
