# google-business module

**Google reviews** of a client's Business Profile listings: connect Google, read the listings and reviews, reply (AI drafts through gian), and auto-reply. It replaces gian's `/api/v1/seo/*`.

| Route (`/api/v1/google-business`) | What | Replaces (gian) |
|---|---|---|
| `POST /connect` | Google's sign-in page, to open in a new window | `GET /seo/oauth/start` |
| `GET /oauth/callback` | Google comes back here; the window posts `GOOGLE_BUSINESS_CONNECTED` / `GOOGLE_BUSINESS_FAILED` to the dashboard and closes | `/seo/oauth/callback` |
| `GET /connections` | the Google accounts signed in with | — |
| `DELETE /connections/:googleAccountId` | forget one sign-in, its listings, reviews and settings | `DELETE /seo/disconnect/:id` |
| `GET /locations`, `POST /locations/sync` | the listings; read them again from Google | `/seo/locations`, `/seo/locations/sync` |
| `GET /reviews?locationId=&filter=&page=&limit=` | reviews, newest first | `/seo/reviews` |
| `POST /reviews/sync` `{ locationId }` | read the listing's reviews again | `/seo/reviews/sync` |
| `POST /reviews/reply-draft` `{ reviewId }` | AI draft (gian writes it and charges AI credits) | `/seo/reviews/ai-draft` |
| `POST /reviews/reply` `{ reviewId, text }` | post the reply on Google | `/seo/reviews/reply` |
| `GET` / `PATCH /settings` `locationId` | auto-reply on/off, minimum stars, tone, signature | `/seo/autopilot` |

## Rules

- Per client (ndid), not per property. Owners, and members with the `seoManager` permission on any property.
- Never a 401 for a Google problem (the dashboard would sign the person out): 409 `GOOGLE_SIGN_IN_EXPIRED` / `GOOGLE_NO_ACCESS`, 429, 503.
- AI text comes from gian (`POST /api/v1/internal/ai/review-reply`, header `x-internal-token`), so AI credits are charged in one place. No credits: 402 `AI_CREDITS_INSUFFICIENT`, nothing posted.
- gian's bug fixed: the reviews API needs `accounts/…/locations/…`; gian sent `locations/…`.

## Safety (SERVER-SAFETY.md)

- Every Google call has a 20 s limit; lists are read for a bounded number of pages (reviews: 20 pages of 50).
- Sync buttons: once a minute per client / listing (429 `SYNC_TOO_SOON`), plus rate limits per route.
- A reply is claimed first (`replyClaimedAt`, 5 minutes): two clicks, two servers or the autopilot never post twice.
- Autopilot (`AutopilotWorker`): only when `GOOGLE_BUSINESS_AUTOPILOT=true` (live server only); one runner across servers (a Mongo lease); skips a tick while running; pages of 50 listings; at most 10 replies per listing per run, only reviews from the last 30 days; 1.5 s between replies, 2 s between listings; stops at 20 minutes or on Google's "slow down"; a client without AI credits is skipped; one listing's error never stops the others.

## Data (gian's collections)

| Collection | What |
|---|---|
| `gbplogins` | Google sign-ins per ndid; the refresh token sealed with `GOOGLE_BUSINESS_TOKEN_SECRET` |
| `gbplocations` | listings |
| `gbpreviews` | reviews, with our draft and reply state |
| `google_business_settings` | auto-reply settings per listing (`_id` `ndid|locationId`), and the autopilot lease |
| `google_business_connect_sessions` | sign-ins under way (TTL) |

On 2026-12-15 the live database had no Business Profile data, so nothing needs moving.
