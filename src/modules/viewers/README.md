# viewers module

**View-only logins.** A client's read-only sign-in for someone outside the hotel, such as an agency
(first case: North Wellness's agency Spectra). The person sees the client's dashboard (every
property and page except Team management). They can export leads with the owner's code. They
can't change anything, and they get no notifications.

Logins are made, reset, switched off and removed in two places:

- **Admin console:** `/api/v1/admin/clients/:ndid/viewers*`. Needs `clients.view` to see,
  `clients.team` to change. Every change is written to the admin audit log.
- **The hotel's dashboard:** `/api/v1/viewers*`. Only the account holder and admins. Team members
  get 403 `PERMISSION_DENIED`.

Both write the hotel activity log (`team.viewer_*`, `member.signed_in`).

## What each login sees (access)

Each login has `access: { hids, areas }`. `null` means all, including properties and areas added
later. Areas are the team areas (Leads, WhatsApp, Calls …), never Team management.

- **Menu:** the login's `Zucks_users` row gets only the chosen properties, each with only the chosen
  areas' flags, so the dashboard menu matches.
- **Enforced in the gateway:** a backend path in an area the login doesn't have (`AREA_PATHS` in
  `constants/viewer-areas.ts`) is refused with 403 `VIEWER_NO_ACCESS`. So is a request naming a
  property outside its properties (`hid` / `hId` / `hotelId` in the query or JSON body). Paths in no
  area (the account, shared home data) are open to every login.
- **Changing access** signs the person out, so their menu matches at the next sign-in.
- Paths that carry a property only inside the path itself (some nexon booking-engine paths) are not
  property-checked. The menu hides them, and the area check still applies.

## What they did (activity)

Lines go to the hotel activity log (`hotel_activity_logs`), actor = the login's `Zucks_users` row:

- **sign-in:** `member.signed_in`;
- **pages opened:** `viewer.page_opened`, reported by the dashboard to `POST /viewer/activity`;
- **meaningful reads, logged by the gateway itself:** `viewer.leads_exported` (with the export
  filters), `viewer.lead_opened`, `viewer.recording_played`, `viewer.export_code_requested`.

The same thing within 5 minutes is one line. Ordinary list reads are not logged.

## Login ID and password

There is no mailbox behind a view-only login.

- **Login ID**, 5–100 characters, kept in lower case, one of:
  - a short ID `<who>.<hotel>`: letters, digits and hyphens, joined by one dot, e.g.
    `spectra.northwellness`. When no Login ID is given it is made from the name and the hotel
    name, with `-2`, `-3`… added if it is taken;
  - **an email address** (added 2026-12-02 for Spectra), e.g.
    `ashoo.bhatnaggar@spectrahospitality.com`. It is only a name to sign in with: Eazotel never
    mails it, and it can't reset the password or sign in with Google. It is refused (409
    `VIEWER_EMAIL_HAS_ACCOUNT`) when that email is already an Eazotel account (owner or team
    member), because the dashboard's sign-in page tries the normal sign-in first and falls back
    to the view-only sign-in only when that fails.
- **Name**: may be left out when a Login ID is given; it is then made from it
  (`ashoo.bhatnaggar@…` -> "Ashoo Bhatnaggar").
- **Password**: made by the server (14 characters from an alphabet without look-alikes, no 0/O, 1/l/I;
  shown once in the answer), **or typed** by the person making or changing it (8–100 characters;
  the answer then has `password: null`). Only its bcrypt hash is kept. Changing it signs the
  person out.
- Inside `Zucks_users` the row's email is `<login id>@view.invalid`, with the `@` of an email
  Login ID written `_at_` (`ashoo.bhatnaggar_at_spectrahospitality.com@view.invalid`). `.invalid` is reserved
  (RFC 2606) and can never receive mail, so "Forgot password" and "Sign in with Google" can't be
  used to take the login over. People never see this form.

## Add several at once

`POST /viewers/bulk` (dashboard) and `POST /admin/clients/:ndid/viewers/bulk` (console), body
`{ viewers: [{ name?, loginId?, password?, access? }], access?, checkOnly? }`, at most 10 rows.
Same pattern as the team "Add several": every row is checked first (bad or repeated Login ID,
already used, already an Eazotel account, short password, unknown property); when any has a
problem nothing is made and the answer is `{ rejected: true, problems: [{ row, field, message }] }`.
`checkOnly` stops there. Otherwise logins are made one by one: `created` (with each password made
by the server, in this answer only) and `failed` (a row that failed meanwhile). The whole batch
must fit in the 10-per-client limit. `access` is for rows without their own.

## Where things are stored

| Where | What |
| --- | --- |
| `viewer_accounts` (this module) | Login ID, name, bcrypt hash, on/off, `tokenVersion`, who made it, last sign-in |
| `Zucks_users` (users module) | One row per login: `role: "viewer"`, `isAdmin: false`, every property with every menu flag except `usermanagement`, and an `accesskey` that matches no password |

The `Zucks_users` row is what gian and nexon resolve the client from. nexon passes `role` through
`/user/user-details` unchanged, so the dashboard knows it is a viewer **without any nexon change**.
The row never signs in through nexon, because its `accesskey` is not a SHA-256 of anything. The
team module hides these rows (list, edit, remove, welcome email): they are changed only here.

## How "view-only" is enforced (no change to nexon or gian)

```
browser (view-only token, RS256, typ "viewer", aud "eazotel-viewer")
   │  every dashboard request goes to gian-new instead:
   │  /api/v1/viewer/proxy/<core|node>/<the usual nexon or gian path>
   ▼
gian-new ViewerGateway
   1. checks the token, and that the login is still on and not reset (re-read every 15 s)
   2. ViewerAccessPolicy: GET/HEAD yes, unless the path changes data; POST only for the few
      reads in constants/viewer-access.ts (plus the export code); anything else → 403 VIEW_ONLY
   3. swaps the view-only token (path, query, JSON body, header) for a nexon/gian token of the
      viewer's own Zucks_users row, made here (ClientAccountTokens) and never sent to the browser
   4. calls nexon (core) or gian (node), and returns the answer as it is
   ▼
nexon / gian (unchanged)
```

Why the browser can't go around it:

- nexon decodes only HS256 tokens (`algorithms=[HS256]`), and gian's jsonwebtoken v9 refuses an
  RS256 token checked against a shared secret. The view-only token is RS256, so both reject it.
- Every other gian-new route checks the access token's `typ` and audience, so they reject it too.
- The backend token never leaves gian-new. If a backend answer happens to contain it, it is
  replaced before the answer goes out.

The path is cleaned before the rules run: case, repeated and trailing slashes, `.`/`..` (also
`%2e`). Rules are matched on the decoded form, and encoded `/`, `\` or `.` are refused outright.
`__tests__/viewer-access.policy.test.ts` covers the tricks.

**When a page a viewer should see answers "View only"**: it reads with POST or calls a path in
`DENIED`. Add the exact path to `READ_POSTS` (with a test) after checking that it really only reads.

Not proxied: `grm`, `salesAgent` and `app` (gian-new itself: billing, team). The dashboard hides
those pages for viewers. Websockets aren't proxied either, which gives viewers no live
notifications.

## Settings

| Variable | Default | |
| --- | --- | --- |
| `VIEWERS_ENABLED` | `true` | `false` turns off sign-in, management and the gateway |
| `VIEWER_CORE_URL` | `https://nexon.eazotel.com` | nexon, as the dashboard calls it |
| `VIEWER_NODE_URL` | `https://gian-1eve.onrender.com` | gian, as the dashboard calls it |
| `VIEWER_SESSION_TTL` | `12h` | one sign-in; no refresh |
| `VIEWER_REQUESTS_PER_MINUTE` | `900` | per login, through the gateway (the global per-IP limit skips the gateway) |
| `VIEWER_UPSTREAM_TIMEOUT_MS` | `120000` | |

Also needed (already used by "open client account"): `AUTH_LEGACY_JWT_SECRET`, so the gateway can
make nexon/gian tokens. The dashboard's address must be in `CORS_ORIGINS`.

## Limits

- At most 10 view-only logins per client (and 10 rows per "Add several").
- Sign-in: 10 failed tries per Login ID and address in 15 minutes.
- Management: 30 changes a minute.
- Console: staff assigned to only some of a client's properties can't make one, because it sees
  every property (403 `VIEWER_OUT_OF_SCOPE`).

## Tests

`npm test` (no database, no network beyond a local stand-in server):

- the policy;
- making / resetting / switching off / removing a login, and the Zucks_users row;
- signing in;
- a view-only token is never an access token, and the reverse;
- the gateway, against a local stand-in backend: token swap, no cookies or method overrides,
  writes refused, tricky paths refused, the backend token never reaching the browser, files
  streamed.
