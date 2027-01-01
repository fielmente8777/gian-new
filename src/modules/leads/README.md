# leads

This module covers the dashboard's leads, lead capture forms, website chatbot, contacts and job
applications. Until now these calls went to nexon. The module reads and writes nexon's own
collections in nexon's shapes, so nexon, gian, the hotel websites and the chatbot widget keep
working on the same data. It owns no collection of its own.

| Route | Replaces (nexon) | Collection |
|---|---|---|
| `GET /api/v1/leads/enquiries?hid` | `/eazotel/get-all-contact-queries` | ContactUs |
| `POST /api/v1/leads/enquiries` | `/eazotel/addcontacts` (dashboard Add lead) | ContactUs, Contact |
| `DELETE /api/v1/leads/enquiries` `{ ids }` | `/eazotel/delete-multiple-contact-queries` | ContactUs |
| `POST /api/v1/leads/service-requests` `{ services }` | `/eazotel/addcontacts` into Eazotel's account | ContactUs |
| `GET /api/v1/lead-forms?hid` | `/leadgen/get-lead-gen-form` | LeadGenForm |
| `GET /api/v1/lead-forms/field-types` | `/leadgen/get-global-form-fields` | GlobalFormFields |
| `POST /api/v1/lead-forms`, `PUT` and `DELETE /api/v1/lead-forms/:formId` | `/leadgen/{create,edit,delete}-lead-gen-form` | LeadGenForm |
| `GET` and `PUT /api/v1/eazbot?hid` | `/leadeazbot/get/dashboard`, `/leadeazbot/create` | Eazbot |
| `POST /api/v1/contacts`, `PUT` and `DELETE /api/v1/contacts/:id` | `/contact` | Contact (gian lists them) |
| `GET /api/v1/careers/applications` | `/career/get-applications` | Careers |

Public routes (no sign-in, any website may call them, rate-limited per visitor address):

| Route | Replaces (nexon) |
|---|---|
| `GET /api/v1/public/eazbot?ndid&hid` | `/leadeazbot/get/dashboard` (the chatbot widget) |
| `POST /api/v1/public/leads` | `/eazotel/addcontacts` (site contact forms, lead forms, the widget) |
| `PATCH /api/v1/public/leads/:guestId` | `/eazotel/edit-lead` (the widget after each answer) |
| `POST /api/v1/public/careers` | `/career/create` (site careers forms; saved in `Careers`, the hotel is emailed, same person + same job refused with 409 `APPLICATION_EXISTS`) |
| `POST /api/v1/public/lead-webhooks/google` | gian `/api/v1/lead-webhook/create` (Google Ads lead forms; key = ndid or a `gak_…` key from `google_ads_links`) |
| `POST /api/v1/public/lead-webhooks/wordpress/:ndid?hid=` | gian `/lead-webhook/wordpress/:ndid/create` (Elementor JSON or form post, or plain label: value pairs) |
| `POST /api/v1/public/lead-webhooks/webflow/:ndid?hid=` | gian `/lead-webhook/webflow/:ndid/create` (Webflow form submissions) |

Lead webhooks (`services/lead-webhooks.service.ts`): saved through `EnquiriesService.record` like a site
lead and handed to gian's auto-reply endpoint (gian picks the Google alert settings and the Google
auto-reply for `google_ads`). WordPress / Webflow leads whose phone or email the account already has are
`status: "Duplicate"` (gian checked every account; this checks the one account). gian's old webhooks stay
on until every account that used them has moved. Webflow signatures
are not checked (gian had that check switched off too).

`GET /api/v1/leads/webhooks?hid` → `{google|wordpress|webflow: {usedOld, movedAt}}` and
`PUT /api/v1/leads/webhooks/:kind {hid, moved}` (enquiries permission): the dashboard shows a webhook's
old gian link only to an account whose leads came through it (Google lead without `request_metadata`;
Contact `added_from` wordpress / webflow) until someone ticks "Done" (`lead_webhook_moves`, owned here).

A public lead names its account by `ndid` (+ `hid`, else the first property) or by the website's
`domain`, as sites always sent. It is handed to gian once: when it is made with a name and a
phone, or when a later update completes the phone and email (`sentNotification`). nexon could
send twice. The visitor's location lookup (ipinfo.io) that nexon did is not done.
`/leadgen/get-lead-gen-form-by-id` (forms.eazotel.com) is not moved yet.

## A new lead

`POST /leads/enquiries` does the same things nexon does for a new lead:

1. It writes the ContactUs document in nexon's shape. Timestamps use Python's isoformat text
   (`…000+00:00`).
2. It adds a Contact when the lead has a name, an email and a phone.
3. It sends the lead to gian's `/whatsapp/messages/autpreply/send` (`LEADS_GIAN_AUTOREPLY_URL`),
   which sends the WhatsApp auto-reply to the guest and the alerts to the hotel. This is fire and
   forget: the lead is already saved, so a failure here is only logged.

It also fixes what nexon got wrong for leads added by hand:

- Stage, notes, campaign (`campaign_name`), guests (`number_of_guest`) and `Email` are saved.
  nexon dropped them.
- A source picked in the Add lead form (WhatsApp, Front desk, Email…) is kept. Any other source
  is mapped with nexon's `normalize_created_from`.
- Foreign phone numbers are kept. nexon's `format_indian_number` set them to null, which also
  skipped the auto-reply.
- `added_by` records the email of the person who added the lead.

`service-requests` builds the lead from the hotel's profile. The account that receives it is
named by `LEADS_REQUESTS_DOMAIN`. A hotel can therefore no longer post an arbitrary lead into
another account.

## Access

- **Reading:** anyone who can open the property.
- **Changing:** the area's permission on that property: `enquiriesManagement`, `leadgenform` or
  `eazbot`. Account admins have all of them. nexon only checked that the token belonged to the
  account.
- **Contacts and careers:** account-wide, as in nexon.
- **Deleting enquiries:** checks the property of each enquiry.

## Eazbot

The dashboard sends the colours flat; they are saved under `theme`. `time_interval` is entered in
seconds and stored in milliseconds, because the widget reads milliseconds.

A save keeps the bot's `bot_id` and `createdAt`. nexon reset `createdAt` on every save. The bot's
questions are saved when they are sent. A new bot without questions gets nexon's default
questions, with `services` off (the owner's decision of 2026-10-21).

## Settings

| Env | Default |
|---|---|
| `LEADS_GIAN_AUTOREPLY_URL` | `https://gian-1eve.onrender.com/api/v1/whatsapp/messages/autpreply/send` (empty: no hand-off) |
| `LEADS_REQUESTS_DOMAIN` | `fielmente` |
| `LEADS_FORMS_URL` | `https://forms.eazotel.com` |

## The paged lead list (LeadListModule, dashboard v3)

`GET /api/v1/leads` (files `*lead-list*`, `lead.mapper.ts`, `lead-query.builder.ts`). From the v3 branch:


The hotel's leads (gian's `ContactUs`). For now this is the read side dashboard v3 needs. Creating, changing, notes, calls, export and import still run in gian, and move here next, one at a time.

| Route | Gives | Replaces |
|---|---|---|
| `GET /api/v1/leads?hid=&page=&limit=&search=&from=&to=&source=&stages=&sources=&notes=&assignees=&convertedBy=` | `{ items, total, page, limit, campaigns }`, newest first | gian `GET /api/v1/leads/get` (list part) |

## Rules (the same as gian's list, so both show the same leads)

- Held leads (`heldAt`) are never listed.
- **Every lead** (no `source`): leads with a phone or an email, plus Instagram DM leads (they only have the @username).
- `source=visitors`: website chats with neither a phone nor an email. `source=eazbot`: Eazbot leads with a phone or email. `source=email`: added as Email, or the page address has `utm_medium=email`. Any other `source`: that source.
- A lead's time is Meta's form time (`meta.created_time`) when it has one, else `Created_at`. `from`/`to` are whole India days.
- `search` is typed text, not a pattern. It looks in name, email, phone, Instagram username, source, and the Meta campaign, ad, form and lead ids.
- `assignees=__none` = nobody has picked it up yet (empty, missing, or the old "Select").
- **Who:** a property the user may open (403 `PROPERTY_ACCESS_DENIED` otherwise). The account comes from the token.

## The lead shape (`LeadView`)

`id, hid, name, email, phone, subject, message, source, stage, createdAt, assignee, convertedBy, notesCount, campaign { id, name, adId, adName, formId } | null, instagramUsername`

Not in the list yet (gian still adds them): each lead's call summary (`calls`), `conversationId`, `turnAwayCode`. The full Leads page needs them before it moves.

## Files

`repositories/lead-query.builder.ts` (the filters, pure, unit tested) · `repositories/lead.repository.ts` · `mappers/lead.mapper.ts` · `services/leads.service.ts` · tests in `analytics/__tests__` (HTTP + MongoDB) and `__tests__/lead-query.builder.test.ts`.

