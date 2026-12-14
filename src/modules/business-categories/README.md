# business-categories

What kind of business each client is: hotel, resort, travel company ... A travel company no longer
has to be a "hotel".

- Collection `business_categories` `{ code, name, nameKey, isActive, sortOrder, addedBy, createdAt }`,
  unique `code` and `nameKey`. Defaults (`DEFAULT_BUSINESS_CATEGORIES`) are added on start when
  missing; staff edits are never overwritten.
- A client's choice: `Zucks_profile.businessCategory` (the code). nexon and gian don't read it.
- "Other": a typed name reuses a category of the same name (any case or spacing) or adds one, so the
  next client can pick it. Staff can rename, reorder or hide any category; the code never changes.

| route | who |
| --- | --- |
| `GET /api/v1/public/business-categories` | anyone (onboarding) |
| `GET /api/v1/business-categories/mine` | signed-in client |
| `PUT /api/v1/business-categories/mine` `{ code }` or `{ name }` | owner/admin of the account |
| `GET/POST /api/v1/admin/business-categories`, `PATCH /:code` | staff (`clients.view` / `clients.edit`) |
| `PUT /api/v1/admin/clients/:ndid/business-category` `{ category }` | staff (`clients.edit`) |

The admin clients list filters with `?businessCategory=<code>` (or `none`).

Still to do: the onboarding step (website `/onboarding`) should load the public list, show "Other",
and save the choice once the account exists.
