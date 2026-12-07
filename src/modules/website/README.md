# website module

The hotel's website content on gian-new, over nexon's `WebsiteData` (what the live hotel websites read through nexon `/cms/get/website/<domain>`), plus the booking engine's banner (`BookingEngineData.Details.BgImage`). Everything is written in nexon's own shapes, so the live sites and the engine show each change at once.

**Done:** Gallery and the engine banner.
**Next, in this order:** FAQ, Events, Blogs, Offers, Policies, Profile (logo, footer, social links, tracking codes).

| Route | What |
|---|---|
| `GET /api/v1/website/gallery?hid=` | `{ categories: [{ name, images, required }], engineBanner }` |
| `POST /api/v1/website/gallery/images` `{ hid, category, images[] }` | add photos; a new category is made (`{ Category, Images, Required: false }`) |
| `DELETE /api/v1/website/gallery/images` `{ hid, category, image }` | remove one photo |
| `PUT /api/v1/website/gallery/order` `{ hid, category, images[] }` | the same photos in a new order |
| `PUT /api/v1/website/engine-banner` `{ hid, image }` | the booking engine's top banner |
| `GET /api/v1/website/photos?hid=` | **one photo source**: gallery by category + each room type's photos (`rooms: [{ id, name, type, photos }]`) + the engine banner |
| `GET /api/v1/public/property-photos?id=<ndid>&hid=` | the same, **no sign-in**, for the booking link and website (cached 60 s, 120 a minute per address) |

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

Tests: `__tests__/gallery.mongo.test.ts` on a throwaway MongoDB (`TEST_MONGO_URI`, localhost only). It covers the two-records case, untouched other sections, other properties and the second record, the S3→CloudFront removal, reorder, the banner, and access.
