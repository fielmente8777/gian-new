# app-assets

The mobile app's pictures and icons. Staff upload them in the admin console (App assets); the app
downloads one JSON list and loads each picture from its link, so a picture changes without a new
app release.

- Collection `app_assets` `{ key, name, kind, url, type, size, addedBy, createdAt, updatedAt }`, unique `key`.
- `key` is made from the first name ("Home Banner" → `home_banner`) and never changes: the app's code
  asks for it. Renaming changes only `name`.
- Files: PNG, JPEG, WebP, GIF or SVG, decided from the file's own bytes, up to `MEDIA_MAX_IMAGE_MB`.
  An SVG with a script, animation or outside link is refused.
- Stored in `MEDIA_S3_BUCKET` as `app-assets/<key>-<random>.<ext>`. Replacing a file gives it a new
  link, because files are cached for a year.
- Deleting takes the asset off the list. The file stays in S3, so phones holding an older list keep
  working.
- At most 1,000 assets; an S3 upload gives up after 30 s.

| route | who |
| --- | --- |
| `GET /api/v1/public/app-assets` → `{ count, updatedAt, icons, images }` | anyone (the app, also before login) |
| `GET /api/v1/admin/app-assets` | staff with `app_assets.manage` |
| `POST /api/v1/admin/app-assets?name=&kind=` (file as the body) | same |
| `PUT /api/v1/admin/app-assets/:key/file` (file as the body) | same |
| `PATCH /api/v1/admin/app-assets/:key` `{ name?, kind? }` | same |
| `DELETE /api/v1/admin/app-assets/:key` | same |

Every staff change is in the activity log (`app_asset.*`).
