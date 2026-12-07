# leads module

The hotel's leads (gian's `ContactUs`). For now this is the read side dashboard v3 needs. Creating, changing, notes, calls, export and import still run in gian, and move here next, one at a time.

| Route | Gives | Replaces |
|---|---|---|
| `GET /api/v1/leads?hid=&page=&limit=&search=&from=&to=&source=&stages=&sources=&notes=&assignees=&convertedBy=` | `{ items, total, page, limit, campaigns }`, newest first | gian `GET /api/v1/leads/get` (list part) |

## Rules (the same as gian's list, so both show the same leads)

- Held leads (`heldAt`) are never listed.
- **Every lead** (no `source`): leads with a phone or an email, plus Instagram DM leads (they only have the @username).
- `source=visitors`: website chats with neither a phone nor an email. `source=eazbot`: Eazbot leads with a phone or email. Any other `source`: that source.
- A lead's time is Meta's form time (`meta.created_time`) when it has one, else `Created_at`. `from`/`to` are whole India days.
- `search` is typed text, not a pattern. It looks in name, email, phone, Instagram username, source, and the Meta campaign, ad, form and lead ids.
- `assignees=__none` = nobody has picked it up yet (empty, missing, or the old "Select").
- **Who:** a property the user may open (403 `PROPERTY_ACCESS_DENIED` otherwise). The account comes from the token.

## The lead shape (`LeadView`)

`id, hid, name, email, phone, subject, message, source, stage, createdAt, assignee, convertedBy, notesCount, campaign { id, name, adId, adName, formId } | null, instagramUsername`

Not in the list yet (gian still adds them): each lead's call summary (`calls`), `conversationId`, `turnAwayCode`. The full Leads page needs them before it moves.

## Files

`repositories/lead-query.builder.ts` (the filters, pure, unit tested) · `repositories/lead.repository.ts` · `mappers/lead.mapper.ts` · `services/leads.service.ts` · tests in `analytics/__tests__` (HTTP + MongoDB) and `__tests__/lead-query.builder.test.ts`.
