# hotel-logo

A property's logo taken from **its own website**, the one on its Google listing, in place of the
stock logo new websites start with (pngtree / nicepng, see `LogoPlaceholder`). No routes.

Google's public listing data has no logo field, and the real Business Profile logo needs the
Business Profile API (waiting for Google's approval). So the logo comes from the hotel's website instead.

- **New sign-ups**: the website onboarding sends `website` (from gian's `/onboarding/lookup`
  match) in `POST /api/v1/accounts`; when no `logo` was sent, accounts calls
  `fillInBackground` after the website is made. The sign-up never waits for it.
- **Older clients**: `scripts/backfill-logos-from-google.ts` (dry run by default, `--apply`,
  `--limit`, `--ndid`). It also sets `Zucks_profile.businessCategory` from Google's type when the
  client has none. Its cache and reports go to `D:\eazotel-work\docs\logo-backfill`. Run
  2026-12-24: 23 logos and 16 categories saved.

How a logo is chosen (`WebsiteLogoFinder`):
1. schema.org `logo`, `og:logo`;
2. pictures whose file is named `logo`, then pictures only described as one (not a numbered "Logo 1, 2 ..." strip);
3. the apple-touch-icon.
Only PNG, JPEG or WebP of 64 px or more a side. No SVG, because it can carry scripts.

Saving (`HotelLogoService`, `HotelLogoRepository`):
- The picture is copied to the media bucket as `website/<ndid>/<hid>/logo-<uuid>.<ext>`. Without MEDIA_* the site's own address is saved.
- It is written to WebsiteData `hotels.<hid>.Footer.Logo` and to both BookingEngineData copies.
- The write's own condition only replaces a placeholder or an empty value.
- A white PNG on a clear background (`PngLightness`) is named `logo-on-dark-…`. The dashboard's HotelAvatar shows that one on a dark tile.

Server safety:
- `SafeFetch` allows only http(s) on ports 80/443 and public addresses, and checks every redirect again.
- Downloads are capped at 10 s and 3 MB of HTML / 2 MB per picture.
- At most 2 look-ups run at once in a process, and the background run catches every error.
- The backfill makes one SerpApi search at a time, 1.2 s apart.
