# website module

The hotel's website content on gian-new, over nexon's `WebsiteData` (what the live hotel websites read through nexon `/cms/get/website/<domain>`), plus the booking engine's banner (`BookingEngineData.Details.BgImage`). Everything is written in nexon's own shapes, so the live sites and the engine show each change at once.

**Done:** Gallery and the engine banner; FAQ, Events, Blogs, Offers, Policies and Profile (logo, footer, social links, review links, tracking codes), with full add / edit / delete / order.

| Route | What |
|---|---|
| `GET /api/v1/website/gallery?hid=` | `{ categories: [{ name, images, required }], engineBanner }` |
| `POST /api/v1/website/gallery/images` `{ hid, category, images[] }` | add photos; a new category is made (`{ Category, Images, Required: false }`) |
| `DELETE /api/v1/website/gallery/images` `{ hid, category, image }` | remove one photo |
| `PUT /api/v1/website/gallery/order` `{ hid, category, images[] }` | the same photos in a new order |
| `PUT /api/v1/website/engine-banner` `{ hid, image }` | the booking engine's top banner |
| `GET /api/v1/website/photos?hid=` | **one photo source**: gallery by category + each room type's photos (`rooms: [{ id, name, type, photos }]`) + the engine banner |
| `GET /api/v1/public/property-photos?id=<ndid>&hid=` | the same, **no sign-in**, for the booking link and website (cached 60 s, 120 a minute per address) |
| `GET /api/v1/public/website-content?id=<ndid>&hid=` | **developer API**, no sign-in: `{ photos, faq, events, blogs, offers, policies, profile }`, everything the website shows (no edit keys; empty sections for a property without a website; cached 60 s, 120 a minute). Shown in the dashboard under Settings → Developer API |
| `GET /api/v1/website/content/:section?hid=` | `section` = `faq` \| `events` \| `blogs` \| `offers` → `{ section, max, items: [{ key, ... }] }` |
| `POST /api/v1/website/content/:section` `{ hid, item }` | add at the end (201) |
| `PUT /api/v1/website/content/:section/:key` `{ hid, item }` | edit one item |
| `DELETE /api/v1/website/content/:section/:key?hid=` | delete one item |
| `PUT /api/v1/website/content/:section/order` `{ hid, keys[] }` | the same items in a new order |
| `GET` / `PATCH /api/v1/website/policies` `{ hid, privacy?, cancellation?, terms? }` | the three policy texts (HTML); PATCH changes only the ones sent |
| `GET` / `PATCH /api/v1/website/profile` `{ hid, footer?, social?, reviews?, tracking? }` | footer contact details + logo, social links (`{ url, show }`), review links, tracking codes; PATCH changes only the fields sent |

## Content items (clean name → nexon's stored name)

| Section | Stored at `hotels.<hid>.` | Item |
|---|---|---|
| faq | `Faq` (max 50) | `question`→Question, `answer`→Answer |
| events | `Events` (max 50) | `title`→Heading, `text`→Text, `image`→Image, `date`→Date (YYYY-MM-DD), `time`→Time, `location`→Location, `bookingUrl`→BookingUrl |
| blogs | `Blogs` (max 200) | `title`→Heading, `text`→Text (HTML), `image`→Image, `slug`→Slug (made from the title when empty), `date`→date; `created_at` written once, like nexon |
| offers | `Offers` (max 30) | `name`, `hotel`, `description`, `image`, `validTill`→valid, `inclusions`→inclusion[], `details` |
| policies | `TermsConditions` | `[{ Privacy }, { Cancellation }, { TermsServices }]`, one slot written at a time |
| profile | `Footer`, `Links`, `Reviews` | Footer: Address, City, Phone, WhatsApp, Email, AboutText, NewsLetterText, Logo. Links: Facebook… + `<Name>Required` (show the icon). Reviews: Google, Tripadvisors, Facebook, Instagram, Write + tracking codes TagManager, Analytics, Console, Pixel, Clarity, Pagespeed |

- **Keys, not positions.** Each item's `key` is a hash of the stored item, so it changes when the item changes. An edit, delete or order sent with an old key gets **409 `CONTENT_CHANGED`** ("reload") instead of hitting another item (nexon deleted by position).
- **Whole list, guarded.** A list is written in one update that only applies if the list is still the one read, so two people editing at once can't lose each other's changes.
- **Fields the dashboard doesn't know are kept** on edit (old events' lower-case `date`/`time`/`location` are moved to the nexon names).
- **Profile writes named fields** (`Footer.Phone`, `Links.Instagram`, …); a missing/null object is written whole, in nexon's shape. Footer and Links are also copied to the account's `BookingEngineData` records (`hotels.<hid>.Footer|Links`), as nexon did. Two Tripadvisor spellings live (`Tripadvisors`, `Tripadvisor`): both are written where both exist.

## One photo source (owner's decision, 2026-12-07)

- **Room photos** live in Rooms (`/api/v1/rooms`, nexon `Rooms.roomImage`). **Website photos** live in the Gallery.
- `/website/photos` shows both together, plus the engine banner.
- The dashboard's Gallery page, the AI knowledge base's "From property photos" picker and the booking engine all read from it. Nothing is uploaded twice.
- The public route needs the engine's address (engine.eazotel.com) in `CORS_ORIGINS` when the new engine calls it from the browser.

## Rules

- **Which record:** nexon finds an account's website by `Zucks_profile.domain` and takes the first `WebsiteData` with that `Domain`. On 2026-12-07, 5 live accounts had two records. gian-new picks the same first record, then writes to that one only, by `_id`, and only the named field `hotels.<hid>.Gallery…`.
- **Links:** CloudFront (media.eazotel.com) on read and write. Old S3 links of the bucket are shown and saved as CloudFront links. A photo shown as CloudFront but stored as S3 is still found for removal.
- **Limits:** 30 photos per category (live maximum: 13). A photo already in the category is skipped.
- **Who:** reading = anyone on the property; changes = the owner, or a team member with Website (`cms`) access there.
- **Upload:** `POST /api/v1/media/images?folder=website` first, then add the links.

Tests: `__tests__/content.mongo.test.ts` (every section, stale keys, the guarded write, policies, profile and the engine copy) and `__tests__/content.http.test.ts` (routes, 201/400/401/409). `__tests__/gallery.mongo.test.ts` on a throwaway MongoDB (`TEST_MONGO_URI`, localhost only). It covers the two-records case, untouched other sections, other properties and the second record, the S3→CloudFront removal, reorder, the banner, and access.
