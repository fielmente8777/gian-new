# accounts

Setting up a new hotel account and adding locations. This replaces nexon's
`/eazotel/createwebsite` and `/multilocation/addlocations/dashboard`, plus the profile part of gian's
`/onboarding`. Records are written in nexon's and gian's shapes, so nexon, gian, the hotel websites
and the booking engine keep reading them as before.

| Route | Who | Replaces |
|---|---|---|
| `POST /api/v1/accounts` | the account's admin (signed in, `ctx.isAdmin`) | nexon `/eazotel/createwebsite` + gian `/onboarding` |
| `POST /api/v1/properties` | the account's admin | nexon `/multilocation/addlocations/dashboard` |

`POST /accounts` answers **201** when something was created. It answers **200** when the account
was already set up; in that case nothing new is made and the same `hid`, `domain` and links come back.

## Steps (services/provisioning-steps.ts)

Each step has `isDone` and `run`. A retry skips the steps that are done, so if a call fails halfway,
calling again finishes the job. It never makes a second property, website or trial.

The location id (`hid`) and website name (`domain`) are chosen once and kept in
`account_provisioning` (this module's own collection). A retry therefore uses the same ones.

| Step | Writes | Shape from |
|---|---|---|
| profile | `Zucks_profile` (plan P1, 15 days, template 1). An old blank profile is filled, and its hid is kept | nexon create_profile |
| website | `WebsiteData` | nexon template, `templates/website-data.template.ts` |
| engine | `BookingEngineData` for the first location, with no gateway keys | nexon template |
| ota | `OTADetails` | nexon template |
| links | `Zucks_hotellinks` (id = highest + 1) | nexon |
| otp | `Zucks_otp_storage`, a random 6-character code | nexon |
| trial | `subscriptions` (every active app, `appAccess` all on), and `profile.subscriptionId` is set. A trial gian already made is linked, not copied | gian onboarding |
| owner | `Zucks_users.onboarding`, owner phone (only when empty), `hotelnotifications` lead alerts, an `onboarding` record | gian onboarding |

The templates were captured from nexon's code and checked key-for-key against the newest live
`WebsiteData` and `BookingEngineData`. `TemplateFiller` replaces `{{name}}` in values **and keys**
(the website's `hotels` map is keyed by hid). If nexon's templates are ever needed again, recapture
them instead of editing by hand.

Add location gives the new location its own `hotels.<hid>` entry on the profile and a copy of the
first location's website content, as nexon does. It also gives the location its own booking engine
record (the first one's look, with empty gateway keys), so its engine link works from the start.
nexon did not do this.

It takes what the sign-up form takes: name, phone, email, type of business, address, city, state,
country and PIN code. They are kept on `hotels.<hid>` (`phone`, `email`, `category`, `address` next to
nexon's fields) and shown in the footer and map of the new location's website and booking engine.
Without a phone or email, the first location's are shown.

## Settings

| Env | Default | What |
|---|---|---|
| `ACCOUNTS_TRIAL_PLAN_ID` | `69e91832366bc1fee9a0bc17` | trial plan (gian `PLAN_CONFIG.ENTERPRISE`) |
| `ACCOUNTS_TRIAL_DAYS` | `14` | trial length |
| `ACCOUNTS_GOOGLE_MAPS_EMBED_KEY` | empty | nexon's `GOOGLE_API_KEY`, for the map on new websites and engines. **Set it on Render.** |
| `ACCOUNTS_WEBSITE_DOMAIN` | `eazotel.com` | website link: `https://<domain>.eazotel.com` |
| `ACCOUNTS_ENGINE_URL` | `https://engine.eazotel.com` | engine link: `<url>?id=<ndid>&hid=<hid>` |

## Tests

`__tests__/accounts.test.ts` runs every step against an in-memory `AccountStore`, so no database is
needed. It covers:

- the shapes
- no placeholder left behind
- a repeat call
- a retry after a failure
- a blank profile
- a taken website name
- the admin-only rule
- Add location
