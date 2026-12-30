# chatgpt-ads

ChatGPT Ads (OpenAI Ads) in the hotel dashboard: each property connects **its own** ad account, and the
ChatGPT Ads page shows its spend, clicks and conversions next to Google Ads and Meta. Read only: nothing
here can change a campaign or spend money (`OpenAiAdsApiClient` has GET only).

Used by: dashboard → Integrations → ChatGPT Ads, and dashboard → Insights → ChatGPT Ads.

## Why a key and not "Sign in with OpenAI"

OpenAI's public Ads API docs give one way in: an API key that belongs to **one ad account**
(https://developers.openai.com/ads/api-partner-setup). They mention a partner OAuth token
(`ads.admin.all.read`), without a public way to get one. If OpenAI gives us partner access, only
`HotelChatGptAdsService.connect` and how `SyncService` opens the key change; the link, the data and the
screens stay.

## Connecting (hotel)

1. In ChatGPT Ads Manager (https://ads.openai.com): Settings → General → API Keys → Create New Key. A
   read-only key is enough and is the better choice.
2. Dashboard → Integrations → ChatGPT Ads → Connect → paste the key (owner or admin of the account).
3. `POST /api/v1/chatgpt-ads/connect` asks OpenAI whose key it is (`GET /ad_account`), saves it encrypted
   and queues the first sync (90 days).

Pasting another key of the same account replaces the old one and keeps the numbers. Disconnecting deletes
the key and every synced number; the hotel should also delete the key in Ads Manager.

## Rules

- **One ad account, one property** (`chatgpt_ads_links`, unique on `accountId`). Someone else's account
  answers 409 `CHATGPT_ADS_ACCOUNT_TAKEN`. To move one, disconnect it in the old hotel first.
- **Every read** checks the account belongs to the signed-in client *and* to a property the person may open.
- **The key** is sealed with AES-256-GCM (`CHATGPT_ADS_KEY_SECRET`), never logged and never answered; the
  screens get its last 4 characters. OpenAI repeats part of a wrong key in its message: `withoutKeys` cuts it.
- **OpenAI's 401 never reaches the browser** (the dashboard signs people out on any 401): it is a 422
  `CHATGPT_ADS_REFUSED` with the problem in `details[0].field`.
- **View-only logins** read `status` and `report` through the gateway, in the Google Ads area.

## Syncing

The same shape as `google-ads`: requests only queue; `SyncWorker` runs the queue in the API process.

| When | Days |
| --- | --- |
| connecting, a new key, the Sync button (`CHATGPT_ADS_MANUAL_SYNCS_PER_DAY` = 12 per account) | `CHATGPT_ADS_SYNC_DAYS` = 90 |
| every day from 05:00 India, and when the page is opened with data older than 6 hours | `CHATGPT_ADS_DAILY_SYNC_DAYS` = 7, plus the days since the last good sync |

One run: account → campaigns → ad groups (one call per campaign, 100 at most) → ads → daily numbers per
campaign, ad group and ad, in 31-day windows. If the campaign list or numbers fail, the run fails and the
saved copy stays as it was. If ad groups, ads or conversions are refused, the run finishes with a warning.

What OpenAI's reports are like:

- Spend is finalized later than clicks, and **conversions arrive a day or more late**; that is why the
  daily sync reads 7 days again.
- Conversions need whole days: when a window ending today is refused, it is asked up to yesterday.
- `/ads` doesn't say which ad group an ad is in; the numbers do. An ad that never had an impression is
  not listed until it has one.
- Days are the ad account's own timezone; money is its own currency (major units, not micros).
- A key OpenAI refuses marks the link `broken`: syncs stop until a new key is pasted.

## Data

| Collection | What |
| --- | --- |
| `chatgpt_ads_links` | ad account → property, sealed key, state of the last sync |
| `chatgpt_ads_items` | campaigns, ad groups, ads: name, status, parent |
| `chatgpt_ads_daily` | one row per item per day. Campaign, ad group and ad rows are separate: never add levels up together |
| `chatgpt_ads_sync_runs` | the queue and 30 days of history |

All have `ndid`, so deleting a client in the admin console takes them along.

## Errors (stable codes)

`CHATGPT_ADS_NOT_CONFIGURED` (503), `CHATGPT_ADS_REFUSED` (422 / 429 / 503; field `KEY_INVALID`,
`NO_ACCESS`, `RATE_LIMITED`, `TIMEOUT`, `UNAVAILABLE`, `INVALID_REQUEST`), `CHATGPT_ADS_ACCOUNT_TAKEN` (409),
`CHATGPT_ADS_ACCOUNT_NOT_FOUND` (404), `CHATGPT_ADS_PROPERTY_NOT_FOUND` (400), `CHATGPT_ADS_OWNER_ONLY` (403),
`CHATGPT_ADS_KEY_BROKEN` (409), `CHATGPT_ADS_TOO_MANY_SYNCS` (429). On a run: also `DISCONNECTED`,
`KEY_UNREADABLE` (the secret changed), `OTHER_ACCOUNT`, `TOO_SLOW`, `STALLED`.

## Going live

1. Set `CHATGPT_ADS_KEY_SECRET` on the server (32+ random characters, its own value) and deploy gian-new.
2. Deploy the dashboard.
3. Connect one real account and compare a finished week with Ads Manager before telling hotels. The field
   names come from OpenAI's documentation; no real account has been read with this code yet (2026-12-30).

## Tests

`chatgpt-ads.test.ts`: the real client and services against an in-memory OpenAI.
`repositories.mongo.test.ts`: the queries and unique indexes on a local MongoDB
(`TEST_MONGO_URI=mongodb://127.0.0.1:<port>`; skipped otherwise).
