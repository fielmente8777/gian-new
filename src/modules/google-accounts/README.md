# google-accounts module

Connecting a property's **Gmail** and a client's **Google Drive** with Google. It replaces gian's `/api/v1/gmail-leads/connect|callback` and `/api/v1/knowledgebase/media/google/connect|callback|status|disconnect`.

| Route | What |
|---|---|
| `POST /api/v1/gmail/connect` `{ hid }` | Google's sign-in page, opened in the same tab. Owner or admin only. |
| `GET /api/v1/gmail/oauth/callback` | back to `/dashboard/client/:hid/integration/gmail?gmail=connected\|cancelled\|error` |
| `GET /api/v1/google-drive/status` | `{ configured, publicAccess, connected, email, connectedAt, reconnectRequired }` |
| `POST /api/v1/google-drive/connect` | `{ authUrl }` for a popup |
| `GET /api/v1/google-drive/oauth/callback` | the popup posts `{ type: 'google-drive-oauth', status, message }` to the dashboard and closes |
| `DELETE /api/v1/google-drive/connection` | forget the Drive sign-in and revoke it at Google |

Gmail disconnect is `POST /api/v1/integrations/gmail/disconnect` (integrations module).

## Shared with gian

The Drive **imports** (file listing, downloads, preview) still run on gian, and read the same record. So:

- same documents: `gmailconnections` (+ the `integrations.gmail` flag) and `googledriveintegrations`;
- same OAuth client (`GOOGLE_CLIENT_ID` / `_SECRET`): Google ties a refresh token to its client;
- same sealing as gian (`GianTokenCipher`): Gmail `iv:tag:data` hex, Drive `v1.iv.tag.data` base64url, each with gian's 64-hex key. A different key would lock out every connection.

gian caches its Drive client per client; since 2026-12-15 it rebuilds it when the stored token changes, so a reconnect here is picked up at once.

After sign-in, the product is checked (Gmail profile / Drive `about`): Google lets the person untick a permission, and a sign-in without it is not saved.

Gmail **lead reading** (Pub/Sub push) was never finished in gian and is not part of this module.

## Safety (SERVER-SAFETY.md)

Requests only (no background work); each Google call has a 15 s limit; rate limits on connect and callbacks; the sign-in state is single-use, hashed, and expires (TTL) after 15 minutes.
