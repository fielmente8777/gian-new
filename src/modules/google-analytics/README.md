# google-analytics module

A property's **Google Analytics** and **Search Console** in the dashboard. It replaces nexon's `/google/*`.

| Route (`/api/v1/google`) | What | Replaces (nexon) |
|---|---|---|
| `GET /analytics/connection?hid=` | connected? which Google account and Analytics property | `/google/status/<hid>` |
| `POST /analytics/connect` `{ hid }` | 1. Google's sign-in page, to open in a small window | `/google/auth` |
| `GET /oauth/callback` | Google comes back here; the window reports to the dashboard and closes | `/google/callback` |
| `GET /analytics/properties?hid=` | 2. the Analytics properties of the account just signed in to | `/google/properties` |
| `PUT /analytics/connection` `{ hid, propertyId }` | 3. connect one | `/google/save-property` |
| `DELETE /analytics/connection?hid=` | disconnect | `/google/disconnect` |
| `GET /analytics/overview` \| `traffic-sources` \| `pages` \| `conversions` \| `devices` \| `geo` `?hid=&startDate=&endDate=` | the reports | `/google/analytics-*/<hid>` |
| `GET` / `PUT /search-console` `{ hid, domain, type }` | the website whose searches are shown | `/google/gsc-settings`, `/google/save-gsc-settings` |
| `GET /search-console/queries?hid=&startDate=&endDate=` | the top 10 searches | `/google/analytics-search-queries/<property_id>` |

Dates: `YYYY-MM-DD`, `today`, `yesterday` or `30daysAgo`.

## Rules

- **Your own hotel only.** Every route needs a sign-in, and `hid` must be one of the account's properties. nexon's routes had no sign-in at all. Anyone who can open the property sees its numbers; changing the connection needs an owner or the `analyticsandreporting` permission.
- **Eazotel's Google login is shared.** On 2026-12-11 every connected hotel was read through one Eazotel Google account, which can open every client's data. So:
  - the list of Analytics properties is only shown to the person who signed in with Google for that property in the last hour;
  - the Search Console website must be the hotel's own: the one its Analytics property measures, or the one on its profile.
- **Never a 401 for a Google problem**: the dashboard would sign the person out. Google's own problems are 409 (`GOOGLE_SIGN_IN_EXPIRED`, `GOOGLE_NO_ACCESS`), 429 or 503.

## Safety (SERVER-SAFETY.md)

- Each report is one call to Google (`batchRunReports`), with a 20 s limit.
- Answers are kept 10 minutes (at most 500), and people who ask for the same thing at once share one call (`ReportCache`).
- At most 8 calls to Google run at a time on the whole server; 100 may wait; the rest get a 429.

## Data (nexon's collections, its field names)

| Collection | What |
|---|---|
| `google_analytics` | `{ hid, email, property_id }`; gian-new adds `ndid` |
| `users` | the Google sign-ins by Google email; gian-new reads only `refresh_token` and keeps access tokens in memory |
| `google_properties` | the Search Console site of each Analytics property |
| `google_connect_sessions` | new: sign-ins under way; rows delete themselves |

No hotel has to connect again, and nexon keeps working until it is switched off. The refresh tokens are in plain text as nexon left them; **seal them once nexon is off**.

## For our own servers (gian's monthly report)

`/api/v1/internal/google/analytics/<overview|traffic-sources|pages|conversions|devices|geo>`, `/internal/google/search-console`
and `/internal/google/search-console/queries` answer the same as the dashboard routes, but take `X-Internal-Token`
(= `GIAN_INTERNAL_TOKEN`, the same value as gian's `INTERNAL_API_TOKEN`) and `X-Account-Ndid` instead of a login.
The call runs as the owner of that account, so a hid must still belong to it. No token set: 503 INTERNAL_NOT_CONFIGURED.
gian's report reads here once its INTERNAL_API_TOKEN is set (until then it still reads nexon's /google/*).

## For the admin console

`GoogleAnalyticsModule.staff` gives every report of one connection at once. The admin module checks which properties a
staff member may open, then calls it: `GET /admin/google-ads/analytics/:ndid/:hid?startDate=&endDate=`.

## Going live

1. Server `.env`: `GOOGLE_ANALYTICS_CLIENT_ID` and `GOOGLE_ANALYTICS_CLIENT_SECRET`, **the same as nexon's**.
2. Google Cloud → that OAuth client → Authorised redirect URIs: add `https://gn.eazotel.com/api/v1/google/oauth/callback` (keep nexon's).
3. Deploy gian-new, then the dashboard.

Still reading nexon: gian's monthly dashboard report (`GOOGLE_REPORTS_API_URL`) and its SEO keyword page (`PYTHON_BACKEND_URL`). nexon's `/google/*` can go only after those move.
