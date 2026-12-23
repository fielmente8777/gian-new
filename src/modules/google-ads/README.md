# google-ads

Google Ads for hotels and for Eazotel staff: connecting Google sign-ins, linking each Google Ads
account to exactly one client, syncing the data in the background, the numbers the screens read,
changes to campaigns, and the webhook of Google lead forms.

Screens that use it:

| Screen | Routes | Who |
| --- | --- | --- |
| Hotel dashboard: Google Ads page, Integrations card | `/api/v1/google-ads/*` (this module) | the hotel; connect / pick / change: owner or admins |
| Admin console: **Google Ads** (`/google-ads`, `/google-ads/<customerId>`) | `/api/v1/admin/google-ads/*` (admin module, `google_ads.manage`) | staff |
| View-only logins | the read-only gateway, service `app` (reads only) | viewers with the Google Ads area |

## The rule that keeps clients apart

**One Google Ads account belongs to one client property** (`google_ads_links`, unique on
`customerId`). A client's screens only ever read accounts linked to it (every read takes a
`ReadScope` built from its links), even where gian's old connect flow left a copy of other
accounts under its ndid.

The old flow (gian `/google-ads/auth/google/start`) saved every account a Google login could open
under the hotel that connected it. When Eazotel's own Google login (the manager account) was
connected from a hotel's dashboard, that hotel got every client's account. On 2026-12-03 the
agency login sat in 4 hotels, one of them a real client, and 33 accounts were under 2+ hotels.
This module fixes that by design:

- **Eazotel's login is an "agency" sign-in**, connected from the admin console only. It belongs to
  no hotel. Staff link each account it reaches to its client.
- **A hotel's own login is a "hotel" sign-in.** After Google's consent page the hotel sees the
  accounts that login can open and **picks** its own. It can't pick an account Eazotel's sign-in
  reaches (`managed`), one another business has (`taken`), or a manager account.
- **Eazotel's login is refused in a hotel's dashboard** (`?googleAds=agency_login`). So a staff member
  using a client's dashboard (support access) can never attach every client's account to it.
- **Moving or unlinking an account deletes the old client's copy at once**, not at the next sync.
- The admin console's **Old copies** tab lists copies hotels hold without a link (from the old
  flow), to remove them once each account is linked to its real client.

## Journeys

### Staff: Eazotel's login, then link accounts

1. Console → Google Ads → **Connect Eazotel's Google login** (`POST /admin/google-ads/connections/start`)
   → Google's consent page → `GET /api/v1/google-ads/oauth/callback` → back to the console with
   `?googleAds=connected`. Or **Use as Eazotel's sign-in** on a login gian saved before: no new
   sign-in, and gian's copies of that login in hotels are switched off.
2. The sign-in's accounts are listed (`DiscoveryService`): every account Google lets the login open,
   and every account under each manager account, any depth, reached through it (`login-customer-id`).
3. **Link to client** on an account → pick the hotel and property. The link is saved, the account
   row is written under the client, the Integrations card turns on, and the first sync (90 days)
   is queued.
4. The account page: numbers, campaigns (pause / switch on, budget), ad groups, **New campaign**
   (Search, created paused, checked by Google first), **Lead forms**, syncs and changes.

### Hotel: its own Google login

1. Integrations → Google Ads → **Connect** (`POST /google-ads/connect/start`, owner or admin) → Google
   → back to `/integrations?googleAds=connected&connection=<id>`.
2. The **Choose your Google Ads accounts** dialog (`GET /google-ads/connections/:id/accounts`) shows
   each account with its state; the hotel picks its own (`POST /google-ads/connections/:id/link`,
   all or none, checked again on the server).
3. The first sync runs in the background; the Google Ads page shows the numbers.
4. Disconnect (`DELETE /google-ads/connections/:id`): the accounts it linked are unlinked and leave
   the dashboard. Accounts Eazotel linked stay (only staff remove them).

### Syncing

- `POST /google-ads/sync` (hotel) or `POST /admin/google-ads/accounts/:id/sync` (staff) answers **at
  once (202)** with the run; the screen polls `GET …/sync/runs/:runId`. Asking again while a run is
  queued or running returns that run.
- `SyncWorker` (inside the API process, `GOOGLE_ADS_SYNC_CONCURRENCY` = 2 at a time) takes runs from
  `google_ads_sync_runs`: campaigns → ad groups → ads → keywords → daily numbers (31-day windows),
  each step saved before the next, a heartbeat between steps and every 30 s, a 10-minute limit.
- Every day from 04:00 (India) each linked account is queued once (`GOOGLE_ADS_DAILY_SYNC_DAYS` = 3
  days of numbers).
- Manual syncs: `GOOGLE_ADS_MANUAL_SYNCS_PER_DAY` (12) per account.

### Lead forms

Google lead forms send leads to **gian's** lead webhook (`GOOGLE_ADS_LEAD_WEBHOOK_URL`), which
saves them in the client's leads and sends the alerts (sending stays on gian). Each linked account
gets a random key (`gak_…`, on its link); gian's webhook finds the client **and the property** by
it. Forms set up earlier with the client's ndid as key keep working (first property).

**Send leads to the dashboard** writes the webhook into the form through the API. When Google
doesn't allow that, the screen shows the URL, the key and the steps to paste them in Google Ads.

## Where the data lives

| Collection | Owner | What |
| --- | --- | --- |
| `google_ads_connections` | gian-new | Google sign-ins (agency / hotel), refresh token sealed with AES-256-GCM |
| `google_ads_directory` | gian-new | accounts each sign-in reaches, as Google last listed them |
| `google_ads_links` | gian-new | account → client property, sync state, lead key |
| `google_ads_sync_runs` | gian-new | the sync queue and 30 days of history |
| `google_ads_oauth_states` | gian-new | sign-ins waiting for Google (one use, 15 min) |
| `google_ads_insights` | gian-new | the extra reports, per report / day / campaign (/ ad group) / key; see below |
| `googleadsaccounts`, `googleadscampaigns`, `googleadsadgroups`, `googleadsads`, `googleadskeywords`, `googleadsmetricsdailies`, `googleadsmetrics` | gian's | the synced data, in gian's shapes (gian's monthly report reads them) |
| `google_ads_changes` | shared | every change made from our screens |
| `integrations.googleAdsInsight` | gian's | the Integrations card switch |

Daily rows: a campaign row (`adGroupId` "ALL_ADGROUPS", `adId` "ALL_ADS") holds a campaign's own
totals; an ad row holds one ad's. Account and campaign totals add campaign rows, ad groups and ads
add ad rows. Devices are Google's numbers: 2 mobile, 3 tablet, 4 computer, 5 other, 6 TV.

## The extra reports (2026-12-23)

So the dashboard's Google Ads page shows what Google Ads' own screens show, each sync also saves
(after the daily numbers, `services/insights-sync.ts`, queries in `services/insights-gaql.ts`):

| Report | From (GAQL) | Per | Key |
| --- | --- | --- | --- |
| `keyword` | `keyword_view` | ad group | `<adGroupId>~<criterionId>`; quality score joined from `googleadskeywords` on read |
| `searchTerm` | `search_term_view` | ad group | the term, lower case; status (added / excluded) |
| `location` | `user_location_view` (+ `segments.geo_target_city`; country only if Google refuses) | campaign | city id or `country:<id>`; names from `geo_target_constant`, 200 per query |
| `age`, `gender` | `age_range_view`, `gender_view` | ad group | Google's range / gender name |
| `hour` | `campaign` + `segments.hour` | campaign | 0-23 (days of the week are worked out from the date on read) |
| `network` | `campaign` + `segments.ad_network_type` | campaign | SEARCH, SEARCH_PARTNERS, CONTENT, YOUTUBE … |
| `conversionAction` | `campaign` + `segments.conversion_action_name` | campaign | the action's name; conversions, all conversions and their values |
| `extras` | `campaign` | campaign | all conversions, view-through, interactions, top / absolute top impression % |
| `share` | `campaign`, Search campaigns | campaign | impression share turned into counts (eligible, lost to budget / rank, top, absolute top) so days add up |

Plus the campaign details query (serving status, primary status and reasons, optimization score,
start / end), written onto gian's `googleadscampaigns` rows; three forms are tried in order so a
renamed date field can't stop it.

Rules: only days with impressions are saved; at most 60,000 rows per report per sync; a report is
replaced only when all its windows worked (a refused one keeps its old days and becomes a sync
warning); a broken sign-in or the Test access level still stops the run. Calls: one query per
report per 31-day window, one after the other: a 90-day sync adds ~35 operations per account, a
daily (3-day) sync ~12. Keep that inside the Cloud project's daily operations (Explorer: 2,880).

Read: `GET /api/v1/google-ads/metrics/insights/:entityId?view=&level=account|campaign|adgroup&startDate=&endDate=`
(`services/insights.service.ts`, `repositories/insights.repository.ts`). Tables answer the top 300
by spend; `synced` false = never fetched (sync once); `available` false = that view is per campaign
only and an ad group was asked. Accounts linked before 2026-12-23 get these reports with their next
sync (the daily one fills only 3 days: run a manual sync for 90 days).

## Sync when the page is opened (2026-12-23)

`POST /api/v1/google-ads/sync/on-open` (the dashboard calls it once when the Google Ads page opens):
each linked account whose newest sync is older than 6 hours gets a run with trigger `open`
(`SyncQueueService.onOpen`). At most one per account per 6-hour block of the India day (unique
`dailyKey` `<day>@open<0-3>`), so reloading, two tabs or two servers never queue twice, and it is not
counted against the manual syncs of the day. 3 days normally (`GOOGLE_ADS_DAILY_SYNC_DAYS`); the full
window (`GOOGLE_ADS_SYNC_DAYS`) for an account whose extra reports were never fetched. Runs already
queued or running are answered so the page follows them. Viewers can't call it (gateway blocks /sync).

A run is only processed where the worker runs: `SCHEDULES_ENABLED` and `GOOGLE_ADS_SYNC_ENABLED` on.
A laptop with `SCHEDULES_ENABLED=false` on the shared database only queues: the deployed server
claims the run and processes it with its own (deployed) code.

## Inside

```
integrations/google-ads/
  google-ads.config.ts        env (GOOGLE_ADS_*)
  google-oauth.client.ts      consent URL, code exchange, cached access tokens, revoke
  google-ads-api.client.ts    REST over fetch: search (all pages), mutate, accessible customers
  google-ads-api.error.ts     Google's refusals as problem codes + words
modules/google-ads/
  services/
    google-access.ts          runs a call with a saved sign-in; marks a rejected sign-in broken
    discovery.service.ts      "check accounts" of a sign-in
    connect.service.ts        start / callback / disconnect / import gian's saved login
    link.service.ts           the linking rules above
    sync-queue.service.ts     queues runs (manual, after a link, daily)
    sync-worker.ts            runs them; the daily queueing
    sync.service.ts           one run: Google → gian's collections
    reports.service.ts        what the screens read (always inside a ReadScope)
    insights-gaql.ts, insights-sync.ts, insights.service.ts   the extra reports (above)
    manage.service.ts         pause / budget / new Search campaign / locations
    lead-forms.service.ts     lead forms and their webhook
    hotel-google-ads.service.ts, staff-google-ads.service.ts   the two sides
  repositories/               one per collection; ads-data = gian's collections
```

No Google SDK: the REST API over `fetch`, so nothing to install and every call has a timeout.

## Safety (SERVER-SAFETY.md)

- **Bursts:** discovery calls Google one account after another with a 250 ms pause; syncs run 2 at a
  time per process with 2 s between runs; changes are limited to 40 per account per hour.
- **Slow down:** 429 / RESOURCE_EXHAUSTED / 5xx are retried twice (2 s, 6 s), then reported; nothing
  loops.
- **One runner:** one queued-or-running run per account (partial unique index), one daily run per
  account per day (unique index), runs claimed atomically; a run without a heartbeat for 3 min is
  taken again, at most 3 times.
- **Memory:** searches stop at 50,000 rows (keywords 20,000), metrics at 200,000 rows a run; lists
  are paged (max 500 a page).
- **Requests stay short:** syncs never run inside a request.
- **One client fails, not the server:** every run and every daily queueing is caught on its own;
  timers never throw.
- **Laptops on the live database:** the worker and the daily sync run only when
  `SCHEDULES_ENABLED` and `GOOGLE_ADS_SYNC_ENABLED` are on.

## Errors (stable codes)

`GOOGLE_ADS_NOT_CONFIGURED` (503), `GOOGLE_ADS_REFUSED` (Google said no; `details[0].field` is the
problem: `ACCESS_LEVEL_TEST_ONLY`, `NO_ACCESS`, `SIGN_IN_EXPIRED`, `RATE_LIMITED` …),
`GOOGLE_ADS_ACCOUNT_NOT_LINKED`, `GOOGLE_ADS_ACCOUNT_TAKEN`, `GOOGLE_ADS_ACCOUNT_MANAGED`,
`GOOGLE_ADS_MANAGER_ACCOUNT`, `GOOGLE_ADS_CONNECTION_NOT_FOUND`, `GOOGLE_ADS_OWNER_ONLY`,
`GOOGLE_ADS_TOO_MANY_SYNCS`, `GOOGLE_ADS_TOO_MANY_CHANGES`, `GOOGLE_ADS_INVALID_CHANGE`,
`GOOGLE_ADS_LEAD_FORM_NOT_FOUND`, admin: `GOOGLE_ADS_OUT_OF_SCOPE`.

## Google's access level

Since 2026-09-09 Google sets the Google Ads API access level on the **Google Cloud project**
(developer tokens were retired). A project at **Test** level gets
"The Google Cloud project is only approved for use with test accounts" on every real account
(`ACCESS_LEVEL_TEST_ONLY`). Apply on the project's Google Ads API page
(https://console.cloud.google.com/google/ads-apis/overview): Explorer (2,880 operations a day on
real accounts), then Basic (15,000). Everything here works the moment Google approves.

## Tests

`src/modules/google-ads/__tests__/google-ads.test.ts`: in-memory stores and a fake Google; covers
the agency/hotel rules, single-use sign-in state, moving and unlinking, the queue rules and a
whole sync run. `insights.test.ts`: reading the extra reports' rows, fallbacks and warnings.
`insights.mongo.test.ts`: the real aggregations on a throwaway local MongoDB
(`TEST_MONGO_URI=mongodb://127.0.0.1:<port>`, localhost only; skipped otherwise).
