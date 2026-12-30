# integrations

The hotel dashboard's Integrations page and the admin console's client Integrations tab: which
apps each property has connected, and disconnects that really stop the app.

## Status: read from each app's own records

`GET /api/v1/integrations?hid=` (hotel) and `GET /api/v1/admin/clients/:ndid/integrations` (staff)
build the same `apps` object. gian's `integrations` flags are **not** the source; they drifted:

| app | connected when |
| --- | --- |
| whatsapp | `hotelwhatsappaccounts` row of the property, `isConnected` not false |
| meta_leads | a Facebook page in `pageconnections` whose leads reach the property (the first linked copy, as gian's lead webhook reads it) |
| exotel | the client has `exotels` keys **and** the property's flag is on |
| gmail | `gmailconnections` row with status `connected` |
| google_ads | `google_ads_links` of the property |
| chatgpt_ads | `chatgpt_ads_links` of the property (`KEY_BROKEN` warning when OpenAI refuses the saved key) |
| google_analytics | nexon's `google_analytics` row of the hid with a property id |
| google_business | `gbplocations` of the client (account level) |
| sender_email | the property's own mailbox (`connected`) or a verified SES address |

`apps.meta_leads.warnings` has `PAGES_NOT_LINKED` when the hotel's own sign-in holds pages linked to
nobody: their leads were being saved with no client.

## Disconnect

`POST /api/v1/integrations/:app/disconnect { hid }` (owner/admin) for meta_leads, exotel, gmail,
google_analytics. Staff also get whatsapp (`POST /api/v1/admin/clients/:ndid/integrations/:app/disconnect`,
permission `clients.integrations`).

- **meta_leads**: every copy linked to the property is unlinked; the property's own sign-in drops
  those pages (deleted when empty); pages nobody holds any more are unsubscribed from lead webhooks.
  Pages Eazotel's agency sign-in holds for other clients keep their links. Rules:
  `meta-pages/services/meta-page-ownership.ts`.
- **exotel**: flag off; keys deleted once no property of the client has it on.
- **gmail**: status `disconnected` (gian's sync and push stop).
- **google_analytics**: nexon's row deleted, as nexon's own disconnect does.
- **whatsapp**: gian's `whatsappDisconnect` step for step (claim, deregister unless coexistence or
  shared, unsubscribe the WABA unless shared, mark disconnected). Needs `META_SYSTEM_USER_TOKEN`.

Every disconnect also sets gian's flag so gian's own screens agree.

## Meta, ready for the move off gian (off today)

Meta's OAuth redirect and webhook point at gian. This module has both, dormant:

- **Sign in with Meta**: `POST /api/v1/integrations/meta/start` → Meta → `GET /api/v1/meta/oauth/callback`
  → dashboard `/dashboard/client/<hid>/integration/meta-lead-ads?meta=connected|cancelled|expired|no_pages|failed`.
  Same page rules as the fixed gian callback (`MetaPageOwnership.signInPlan`). Staff can make a
  3-day link for a hotel: `POST /api/v1/admin/clients/:ndid/integrations/meta/sign-in-link`.
  To switch: add `<PUBLIC_URL>/api/v1/meta/oauth/callback` to the Meta app's Valid OAuth Redirect
  URIs, set `META_APP_ID`, `META_APP_SECRET`, `META_OAUTH_STATE_SECRET`, `META_LOGIN_HERE=true`.
- **Webhook relay**: `GET/POST /api/v1/meta/webhook` checks Meta's `X-Hub-Signature-256` over the
  exact bytes and posts them, signature included, to `META_WEBHOOK_FORWARD_URL` (gian). gian keeps
  saving leads and sending alerts until that moves here. Answers 502 when gian fails, so Meta retries.
  To switch: set `META_WEBHOOK_VERIFY_TOKEN` + `META_WEBHOOK_FORWARD_URL`, then change the webhook URL
  in the Meta app (Webhooks, for Page and WhatsApp Business Account).

## Exotel keys from the console

`PUT /api/v1/admin/clients/:ndid/integrations/exotel` encrypts with gian's exact AES-256-CBC format.
`EXOTEL_ENCRYPTION_SECRET` must equal gian's `ENCRYPTION_SECRET`, or gian can't place calls.

## OTPless keys

`POST /api/v1/integrations/otpless { hid?, clientId, clientSecret }` (owner/admin) replaces nexon's `POST /otp/connect`.
Keys stay in nexon's `OTPLess` record (`{ ndid, client_id, client_secret, status }`, one per account) and the property's
`integrations.optless` flag (nexon's spelling) is turned on. The secret is never sent back.

## Owns

No collection. Writes only the fields gian's and nexon's own connect/disconnect code writes.
