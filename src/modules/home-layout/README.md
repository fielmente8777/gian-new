# home-layout

Which blocks the dashboard's home page shows for each property, and in which order. A hotel that
only runs Google Ads (Villa Antilla) sees its ads numbers on top instead of empty lead counts.

- Collection `home_layouts` `{ ndid, hid, headline, sections: [{ key, visible }], updatedAt,
  updatedBy: { email, staffEmail } }`, unique `{ ndid, hid }`.
- Blocks (`HOME_SECTIONS`): `leads`, `recent_leads`, `google_ads`, `meta` (Facebook / Instagram
  ads and page, from gian's live Meta snapshot), `website` (Google Analytics),
  `search_console`, `email`, `calls`. A block added later shows hidden for clients that saved a
  layout, in the default order for everyone else.
- `headline`: the block whose four numbers sit at the top of the page (`HOME_HEADLINES`: not
  Search Console, which has no true total). `null` = automatic.
- Nothing saved (`saved: false`): the dashboard puts the connected apps first
  (`GET /api/v1/integrations`) and leads only when the hotel gets leads.

| route | who |
| --- | --- |
| `GET /api/v1/home-layout?hid=` | anyone who can open the property |
| `PUT /api/v1/home-layout` `{ hid, headline, sections }` | owner / account admin (staff switched in count) |
| `DELETE /api/v1/home-layout?hid=` | same; back to automatic |

Errors: 403 `PROPERTY_ACCESS_DENIED`, 403 `HOME_LAYOUT_OWNER_ONLY`, 400 `HOME_LAYOUT_INVALID`
(a block twice, or none visible).

The dashboard's Settings › Home page tab edits it; the date range picked on the home page drives
every block's numbers (leads, calls, Google Ads, Analytics, Search Console, email).
