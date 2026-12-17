# notifications

The dashboard bell (`/api/v1/notifications`), over gian's in-app notifications. Replaces the
same paths on gian for the v3 dashboard.

gian still **creates** every notification (new lead, WhatsApp message, booking confirmed,
calling balance) and pushes it live over its websocket and as a browser push. This module only
lists them and records what a user did with them.

## Data (owned by gian)

- `notifications`: `{ ndid, hid (null = whole account), type, category, priority, title, body,
  link, actor, entity, data, count, groupKey, audience: all|users, recipientUserIds, readBy[],
  archivedBy[], createdAt, lastOccurredAt }`
- `notification_preferences`: `{ ndid, userId, inApp: { mutedTypes }, push: { enabled, mutedTypes } }`
- `whatsapp-conversations.unread_count`: the real unread messages of a chat

Users are keyed by their **email** (`readBy`, `archivedBy`, `recipientUserIds`, `userId`), as gian does.

## Rules (same as gian)

- A paused or ended subscription (client-services' rule) sees an empty list and a 0 badge.
- Muted types are left out of the list and the count.
- Read, unread and remove are per user; remove also marks read.
- A WhatsApp row shows its chat's real unread messages; only the chat's newest row carries them.
- Cursor: base64url of `<lastOccurredAt ISO>|<_id>`, newest first.

Not here yet: telling the user's other open tabs live (gian's websocket does it for gian's own
read calls) and browser-push subscribe (still gian `/api/v1/notifications/push/*`).
