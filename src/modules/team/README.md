# team module

A hotel's dashboard team: the people who sign in to dashboard.eazotel.com for one client
(`Zucks_users` rows that share an `ndid`). It also sends the "your account is ready" email and
keeps the hotel activity log.

## What it owns

| Collection | What it holds |
| --- | --- |
| `team_welcome_emails` | One document per team member (`_id` = the Zucks_users id): queued / sending / sent / failed, when, who asked, how many sends. |
| `hotel_activity_logs` | What happened in a client's account: `{ ndid, hid, at, actor{kind,id,email,name}, source, action, summary, details, ip }`. A TTL index drops lines after `TEAM_ACTIVITY_RETENTION_DAYS`. |

Team members themselves are written into `Zucks_users` through the users module.

## Members are stored the way nexon stores them

nexon's `/user/create` (`usecases/user_usecase.py test_add_user`) still creates members from the
hotel dashboard. A member made here must look the same, so the dashboard lists and edits it
normally:

- `role: "admin"`, `isAdmin: false`, `accessScope: {}`, and no `isActive` field (missing = active);
- `accesskey` = unsalted SHA-256 hex of the password, `createdAt` = Python `str(datetime)` in UTC;
- `assigned_location: [{ hid, accessScope }]`, where `accessScope` has all 22 nexon flags.

Staff pick **areas** (`constants/team-access.ts`), not flags. Each area turns on one or more
flags. Three of them are keys that only dashboard-new's menu reads (`booking_engine`, `grm`,
`googleadsinsights`). nexon drops those three if the hotel edits the member later. When that
happens, the menu entry hides again, the same as for a member the hotel added itself.

The login email is stored lower-case, because nexon's login matches the email exactly.

## Adding people (one or many)

`TeamMembersService.add` works in two steps:

1. **Check every row first.** It checks name, email format, phone, password length, that no
   email is already used by any account, that no email repeats inside the batch, and that each
   row has at least one property with at least one area. Any problem means nothing is saved,
   and each problem comes back as `{ row, field, message }`. `checkOnly` stops here.
2. **Save one person at a time.** Each row re-checks its email just before saving. A row that
   fails is reported in `failed` and doesn't stop the others. Each person gets one line in the
   activity log.

There are at most 100 rows per call.

## The welcome email (SERVER-SAFETY.md §1, §2, §4)

The email gives the sign-in link (`TEAM_DASHBOARD_URL`) and the login email. It **never**
contains the password: the person who added them shares that, and "Forgot password" on the
sign-in page always works.

`WelcomeEmailQueue` sends the emails:

- **Claim first.** The state is taken with a conditional upsert before anything is sent. A
  double click, a second server or a resend can't send twice. Resend is allowed 2 minutes
  after the last send.
- **One at a time.** There is a pause of `TEAM_WELCOME_EMAIL_GAP_MS` after every send, so a
  bulk add of 100 people never bursts the mail server.
- **In the background.** The request answers at once with an outcome: `queued`,
  `already_queued`, `already_sent`, `cooldown` or `busy`.
- **Bounded.** At most 500 emails wait in memory; past that the answer is `busy`.
- **After a restart.** Jobs are lost. Their state stays `queued`, and after 15 minutes they can
  be asked for again. Nothing is ever sent twice.

**Who sends it: gian, by default** (`TEAM_WELCOME_EMAIL_SENDER=gian`, owner's choice 2026-11-30;
gian-new's mail server isn't set up yet). In this mode gian-new only claims the email and stores
what it says in `team_welcome_emails` (`status: "queued"`, `token`, `name`, `hotelName`,
`access`, `link`); it sends nothing. gian's cron (`src/services/teamWelcome/teamWelcomeEmails.ts`,
every minute, production only, `TEAM_WELCOME_EMAILS=off` stops it) claims each one with its
token, sends it from support@eazotel.com with gian's mailer, and writes sent / failed. A "slow
down" from the mail server puts the email back to queued and ends that run.
`TEAM_WELCOME_EMAIL_SENDER=gian-new` makes gian-new send it itself through `MAIL_SMTP_*`.

## Routes

The hotel dashboard calls these with its own token (`/api/v1/team`):

- `POST /team/welcome-email { email, resend? }`: the dashboard calls it right after nexon's
  `/user/create` succeeds. Only admins and users with `usermanagement` may call it.
- `POST /team/activity { events[≤20] }`: the dashboard reports what its users did. Allowed
  actions: `member.signed_in`, `member.signed_out`, `team.member_*` and `dashboard.action`
  (any other change that was saved; `details.endpoint` names it). The account, the user and the
  IP come from the token and the request. Staff who opened the account from the console are
  recorded as `actor.kind = "staff"`.
  A staff member inside the account (switch-in token with `act`) is sent to the admin audit log instead (`staffActivity` dep, `client.dashboard_action`).
- `GET /team/activity`: the account's log. Admins and users with `usermanagement` only.
- `GET /team/members`: the team page. It gives:
  - Everyone on the account. View-only logins are left out (they have their own screen), and password hashes are never sent.
  - What the caller may give (`properties`, `areas`, the same as `/members/options`).
  - Per person: `canEdit`, `canRemove` and `isYou`.
- `PATCH /team/members/:id { name?, phone?, password?, locations? }` and `DELETE /team/members/:id`
  (added 2026-12-06; they replace nexon's `/user/<token>`, `/user/edit`, `/user/delete`).

  The rules for changing and removing:
  - Who may: admins, and users with `usermanagement`.
  - Only team members. The account holder, an admin or yourself answers 409 (`TEAM_MEMBER_IS_ADMIN` / `TEAM_MEMBER_IS_SELF`).
  - A user who is not an admin only reaches people whose every property is one of theirs. Anyone else answers 403 `TEAM_MEMBER_OUT_OF_SCOPE`.
  - That user only gives areas they have, and sees other people's properties only where they work themselves.
  - An empty `password` means keep it.
  - A new password, or a removal, signs the person out on every device: the container passes the auth
    module's `endAllSessions` as `endSessions` (revoke reason `team_change`). The admin console's changes go
    through the same service, so they get it too.
  - Areas the caller can't give stay as they were on that property (the form only shows the ones they can).
  - Every change is written to the hotel activity log.

### Users the plan pays for (added 2026-12-14)

The plans page sells **full users** (the plan includes some, the account holder counted; extra ones
₹499/month) and **front-desk users** (₹149/month). A front-desk user is a member whose areas are only
`front_desk` and `reservations` (`FRONT_DESK_AREAS`) on every property; everyone else, admins included,
is a full user (`TeamAccess.kindOf`). View-only logins are not counted.

- `GET /team/seats` answers `{ enforced, planName, full: { allowed, used }, frontDesk: { allowed, used },
  extraUserPrice, frontDeskUserPrice }` (`allowed` -1 = unlimited). Members carry `kind: full | front_desk`.
- The billing module gives the limits (`SeatAllowanceService`). `enforced` is false on the trial, without
  a plan bought on the plans page (older payments and staff renewals don't say how many users), and once
  the plan has ended, so no hotel that paid before users were sold is blocked.
- `POST /team/members` and `PATCH /team/members/:id` (a front-desk user made full) answer 409
  `TEAM_SEATS_FULL` when the plan has no free place. A front-desk user may take a free full-user place,
  never the other way round. Only changes that add people are checked: a hotel over its plan can still
  edit and remove members.
- Staff in the admin console see the same counts (`seats` on the client team page) but are never blocked.

The admin console uses the admin module's `/admin/clients/:ndid/team*` and
`/admin/clients/:ndid/activity`, which call this module through `TeamPort`. Those routes are
scoped by the staff member's properties, need `clients.team` for changes, and write the admin
audit log. The activity feed merges the audit log with `hotel_activity_logs` by time. Console
team changes are in both logs, so only the audit copy is shown.
