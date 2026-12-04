# trade-directory

Travel agents, MICE, wedding planners, yoga / wellness and other partners hotels sell to.

## One database, two kinds of rows

Everything is in **one collection**, `trade_partners`. Each row belongs to a pool:

| pool | who adds it | who sees it |
| --- | --- | --- |
| `shared` (ownerNdid null) | Eazotel staff (console import / add) | staff in full; clients with approved access, **contacts masked** |
| `private` (ownerNdid = client) | that client (dashboard import / add), or staff for them | that client in full, and staff |

Every row has `createdBy` `{ kind: admin | client, id, email, ndid, name }` and `sources[]` (the last 20 imports
that touched it). A client's import never merges into the shared list (that would hand one client's data to
others); it only notes `inDirectory` when the same phone or email is also in Eazotel's list.

## Clients hide, delete and edit; staff see who

- **Hide** (dashboard, Eazotel's directory): the client's ndid goes into `hiddenFor` and a `hiddenBy` mark
  `{ action: "hide", ndid, hotelName, name, email, at }` (last 50) is kept. Only that client stops seeing the row
  (lists, facets, outreach, gian's trade audiences all filter `hiddenFor: { $ne: ndid }`). "Hidden by me"
  (`GET /partners?pool=directory&hidden=true`) lists them; `POST /partners/unhide` shows them again.
- **Delete** (dashboard, own contacts: `DELETE /partners/:id`, `POST /partners/bulk-delete`) is the same mark with
  `action: "delete"`: the row stays. Importing or adding the same contact again brings it back for that client.
  Only staff delete for good.
- **Edit** a directory contact (`PATCH /trade-directory/directory/:id`): names, place, category; phones / emails
  can only be added (the client sees them masked). Live for everyone at once; the row goes to `review` with reason
  `client_edited`. Every edit by hand (client or staff) sets `updatedBy` and keeps `{ by, changes: { field: { from,
  to } } }` in `edits` (last 30). The console shows "Edited by <hotel> · <person>", the history, and who hid it.
- **Console bulk** (`POST /admin/trade-directory/partners/bulk`): approve, review, hide, show, restore (clear
  clients' hides), delete for good, on ticked ids (≤ 5,000) or everything matching a filter; one `updateMany` /
  `deleteMany`, refused over 60,000 rows (`TOO_MANY_SELECTED`). Logged as `trade_directory.partners_bulk_changed`
  / `partner_deleted`.
- **Export** (`POST /admin/trade-directory/partners/export`): 1,000 rows a call, cursor-paged; the console builds
  Excel / CSV / PDF (PDF ≤ 5,000 rows). The first page logs `trade_directory.partners_exported` with the count.

## Duplicates (PartnerImporter)

Before matching, every row is cleaned (PartnerNormalizer):

- phones: every number in the cell (`/`, `,`, `;`, "or", two mobiles with only a space). Indian numbers become
  10 digits (`+91`, `0`, `091` removed); mobiles start 6-9 and are WhatsApp-capable; landlines and foreign
  numbers are kept but never WhatsApp. `0000000000`-style junk is dropped.
- emails: every address in the cell, lower case. Endings like `.comer`, `.coms`, `.oin` are kept but the row
  goes to **review** (`email_looks_wrong`).
- agency name: legal and filler words removed (`Pvt Ltd`, `Tours`, `Travels`, `Holidays`, `M/s`…), so
  "M/s Sarva Tours & Travels Pvt. Ltd." and "SARVA TRAVELS" compare equal.

Matching, in order:

1. same **email** → same partner;
2. same **phone** → same partner;
3. same **agency name + city**, and the same person (or one side has no person) → same agency; the new phone /
   email is added to it. Without a city, two different numbers are never merged on the name alone ("Royal
   Holidays" is too common). Rows with a name only (no contact) merge on the name.
4. a phone or email that already belongs to an agency with a **different name** → saved as its own partner,
   status `review`, reason `shared_contact`. One number can't decide which agency is right; staff check it.

Staff review these in the console: the "Review · compare" badge opens a panel with the contact next to the ones sharing its phone, email or agency name (`GET /admin/trade-directory/partners/:id/related`), shared values highlighted. They mark it right, edit, hide, delete, or merge one into the other (`POST …/partners/:id/merge { intoId }`: same rules as below, the merged-in contact is deleted, audited as `trade_directory.partner_merged`).

Merging fills only what is missing and adds contacts (max 6 phones, 6 emails); it never overwrites a value.
Rows with no name and no contact are skipped (`empty`). Counts per import: rows, inserted, merged,
duplicates (nothing new), review, empty, inDirectory.

Speed: one database read (`$in` on the indexed keys) and one `bulkWrite` per batch of 500. The real master
sheet (8,852 rows) takes about 2 s in memory; over Mongo, tens of round trips.

## Categories live in the database

`trade_categories` (CategoryRepository / CategoryCatalog): key, label, detection words (`keywords` for a
Category column or a file / tab name, `nameKeywords` for business names; up to 4 letters = whole word, longer =
anywhere, trailing * = word start), colour, icon, sortOrder. The built-ins (BUILT_IN_CATEGORIES, incl.
`restaurant`) are seeded once and then editable. Staff add / edit them in the console (Categories tab,
`/admin/trade-directory/categories`); the import AI adds a new kind when a sheet is one. Every server re-reads
them each minute and hands them to PartnerNormalizer (CategoryMatcher), so detection uses the new ones too.
Screens read `GET /trade-directory/categories` for labels, colours and icons; gian reads labels from the same
collection.

## The import AI (console)

When staff pick files, each sheet's header and 8 rows go to `POST /admin/trade-directory/imports/analyze`
(ImportAnalyzer). With `OPENAI_API_KEY` the AI answers the category (existing, or a new kind with its words and
icon) and what each column holds; phones and emails are masked before they are sent, tax ids / coordinates are
never mapped. Staff can change both; the import then starts with `segment` and `columns` (one field per header,
or "ignore"), which ColumnMapper uses instead of the header names. Link imports are analysed on the server after
download. Without the key, or when the AI fails, the header rules below are used.

Also read now: `OutletName`, `Restaurant`, `AccountName` (owner), `Contact Numbers`, `Phone #1…#5`, `Pincode` (gives
the state, and the city for big cities: IndiaPlaces), `Locality`, `Cuisines`, `Rating`, `Reviews`. A phone or
email shared by two names with the same contact person is the owner's other outlet: its own contact, no review.

## Category (segment), found automatically

Nobody picks a category when importing. Each row gets one, most sure first (`PartnerNormalizer.pickSegment`):

1. the row's own Segment / Category / Type column ("MICE", "Travel Blogger / Influencer", "Yoga & Retreat");
2. the sheet tab, then the file name ("… › Wedding Planner", "Wellness.xlsx"). A name that names two kinds
   ("Delhi Travel agents  Wedding Planner.xlsx") gives no hint; the word "agent" alone is ignored;
3. clear words in the company name, niche or job title ("Alpha Events", "MICE Manager", "NK Wedding Planners",
   "Sarva Tours & Travels");
4. otherwise `unsorted` ("Not sorted yet"): staff or the client set it later (filter chip, edit dialog).

A partner saved as `unsorted` takes the category of a later row that knows it. The import counts show how many
new partners stayed unsorted. The API still accepts `segment` on an import to force one; the screens don't send it.
On the real files: the master sheet is fully sorted from its column; the Delhi NCR tab leaves 5 of 34 unsorted.

## Imports

- **File** (console and dashboard): the browser reads the Excel / CSV and sends `{ headers, rows }` 200 rows at a
  time to `POST …/imports/:id/rows` (stays under the 100 kb body limit; the server never parses files).
- **Link**: a Google Sheet shared as "Anyone with the link" (any tab via `gid`) or a `.csv` link. The server
  downloads it as CSV (30 s timeout, 15 MB, 50,000 rows), in the background, 2 link imports per server at once.
- **One by one**: `POST …/partners`, same duplicate rules.

One import per list at a time (unique `lock` in `trade_imports`); an import silent for 10 minutes frees it.
Column names are matched by ColumnMapper (`Company / Agency`, `Travel Comapany's`, `Mobile / Phone`, …).

## Access and outreach

- A client asks for access (`POST /trade-directory/access/request`); staff approve in the console, or set
  `TRADE_DIRECTORY_AUTO_APPROVE=true`. Revoking hides the shared list again.
- Staff can limit a client to some categories (`trade_directory_access.segments`, e.g. `["travel_agent"]`;
  missing / null = every category, including new ones). Set when approving (`PUT /admin/trade-directory/access/:ndid`
  with `segments`) or later (`PUT /access/:ndid/categories`). The limit applies to Eazotel's rows only, never the
  client's own: lists, facets, one contact, outreach (`PoolQuery.sharedSegments`) and gian's `TradeAudience`
  (email + WhatsApp campaigns). `POST /admin/trade-directory/access/bulk` revokes / approves / rejects up to 500
  clients at once, one activity line each.
- Outreach: the client picks partners (ids, or "everyone matching this filter", max 5,000) and a channel. The
  server checks who the channel reaches, takes credits from the client's credit wallet (ai-credits, key
  `trade-outreach:<id>`), saves a campaign, and OutreachRunner sends it in the background.
- Channels: **email** (system mailer, reply-to = the hotel's email, "stop emails" link needs
  `TRADE_DIRECTORY_OPTOUT_SECRET`), **WhatsApp** (Eazotel's number, approved templates listed in
  `TRADE_WHATSAPP_TEMPLATES`), **call**: not yet.

### Email campaigns from Email marketing (dashboard)

"Create group email campaign" → **Trade partners**: the hotel picks a list (Eazotel's directory, its own contacts,
or `both`) and one or more categories (`filter.segments`), writes or pastes an HTML design in the normal compose
window, and the dashboard calls `POST /trade-directory/outreach` with `{ channel: "email", pool, filter, subject,
html, message, audience }`. The server sends it like any outreach (paced, weekly cap, credits). Per partner:
`{{person}}`, `{{agency}}`, `{{hotel}}` are filled HTML-safe, other tools' unsubscribe tags (`*|UNSUB|*`,
`{{unsubscribe_url}}`…) become our stop link, and a "Stop these emails" line is added before `</body>`
(OutreachDesign). From shows "<hotel> via Eazotel" with our address (MAIL_FROM), replies go to the hotel. Each
address is sent once even if it is in both lists. A design can be 500,000 characters: that one route accepts a
600 kb body (`LARGE_BODY_PATHS` in app.ts); every other route keeps JSON_BODY_LIMIT. The design is stored on the
campaign and never sent back in lists. The dashboard lists these campaigns under Email marketing → Trade partners.

### Server safety (SERVER-SAFETY.md)

- §1 pacing: `TRADE_OUTREACH_EMAILS_PER_MINUTE` / `_WHATSAPP_PER_MINUTE` per server; provider "slow down" (SMTP
  421/450/451/452/454, Meta 4/17/32/613/80007/130429/131048/131056, HTTP 429) pauses the campaign 30 min; 15
  failures in a row pause it too.
- §2 one runner: campaigns claimed with a token, heartbeat every minute, retaken after 3 minutes of silence;
  every partner claimed in `trade_outreach_log` (unique campaignId + partnerId) **before** sending.
- Each partner gets at most `TRADE_OUTREACH_WEEKLY_CAP` messages per 7 days from all hotels together
  (atomic `window` counter); opted-out channels are skipped; skipped and failed are refunded at the end.
- §3/§4: lists are cursor-paged (≤100), imports are batched, links downloaded in the background with caps;
  one tick sends for at most 4 minutes; max 3 active campaigns per client.

## Collections

`trade_partners`, `trade_imports`, `trade_directory_access`, `trade_outreach`, `trade_outreach_log`.

## Routes

- Dashboard `/api/v1/trade-directory/*` (signed-in client): access, partners (pool=directory|mine), facets,
  imports, outreach. Public `GET /trade-directory/opt-out?p=&s=` (stop emails).
- Console `/api/v1/admin/trade-directory/*` (permission `trade_directory.manage`, which every admin and super admin has): everything in full, every list,
  access decisions, all campaigns. Changes are audited (`trade_directory.*`).
