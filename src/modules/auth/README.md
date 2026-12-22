# auth module

Logs in everyone who uses Eazotel: hotel users on the **dashboard** (browser) and the **Android app**,
and the **Eazotel + Fielmente team** (staff), who can open any client account. gian-new is the
only backend: it replaces nexon's and gian's login. Old clients (today's dashboard and app, which
hold nexon tokens) keep working until they are updated.
Status (2026-12-01): **built and tested**, not deployed yet. Every new-API login now takes two
steps (password, Google or "email me a code", then a 6-digit emailed code), like the admin console.
Tests: unit + HTTP (`npm test`), repositories on a real MongoDB (`auth.mongo.test.ts`), and a
Postman collection in `docs/postman/` (run end to end: 44 requests, 115 checks, 0 failures).

## 1. Endpoints

### New API (`/api/v1/auth`, strict CORS, standard envelope)

**Signing in is always two steps.** Step 1 proves who you are and emails a 6-digit code; it
answers `{ challengeId, purpose, sentTo, expiresAt, resendAfterSeconds, isNewAccount }` and no
session. Step 2 (`/otp/verify`) checks the code and starts the session.

```
 password ─┐
 Google   ─┼─► code emailed (challengeId) ─► POST /otp/verify { challengeId, code } ─► session
 code only ┘        ▲ POST /otp/resend (after 60 s)
 sign-up  ──► code emailed ─► /otp/verify ─► account created + session (201)
 forgot   ──► code emailed ─► /password/reset { challengeId, code, newPassword } ─► 204, all devices signed out
```

| Method + path | Auth | Body | Answer |
|---|---|---|---|
| `POST /api/v1/auth/login` | public, rate limited | `{ email, password }` | 200 code sent; 401 `INVALID_CREDENTIALS`; 403 `ACCOUNT_INACTIVE` |
| `POST /api/v1/auth/otp/request` | public, rate limited | `{ email }` | 200 code sent (same answer for an unknown email, which gets nothing) |
| `POST /api/v1/auth/google` | public, rate limited | `{ idToken }` (Google button credential) | 200 code sent to the Google address; `isNewAccount: true` for a new email |
| `POST /api/v1/auth/register` | public, rate limited | `{ email, password (8+), name, phone? }` | 200 code sent; 409 `EMAIL_TAKEN`. Nothing is created yet |
| `POST /api/v1/auth/otp/resend` | public, rate limited | `{ challengeId }` | 200 new code (the old one stops working); 429 `OTP_RESEND_UNAVAILABLE` |
| `POST /api/v1/auth/otp/verify` | public, rate limited | `{ challengeId, code }` | 200 session; **201** session when the code created the account |
| `POST /api/v1/auth/password/forgot` | public, rate limited | `{ email }` | 200 reset code sent (same answer for an unknown email) |
| `POST /api/v1/auth/password/forgot/resend` | public, rate limited | `{ challengeId }` | 200 new reset code |
| `POST /api/v1/auth/password/reset` | public, rate limited | `{ challengeId, code, newPassword }` | 204; every device signed out |
| `POST /api/v1/auth/refresh` | refresh cookie / body | – | 200 session, refresh token rotated. Never asks for a code |
| `POST /api/v1/auth/logout` | refresh cookie / body | – | 204 |
| `POST /api/v1/auth/logout-all` | access token | – | 204; every device, this one too |
| `GET /api/v1/auth/sessions` | access token | – | 200 devices signed in (`current` marks this one) |
| `DELETE /api/v1/auth/sessions/:sessionId` | access token | – | 204; 404 `SESSION_NOT_FOUND` |
| `GET /api/v1/auth/me` | access or nexon token | – | 200 user |
| `POST /api/v1/auth/password` | access or nexon token | `{ currentPassword, newPassword }` | 204; other devices logged out |
| `POST /api/v1/auth/legacy/exchange` | **nexon token** | – | 200 session (moves a nexon login to the new tokens) |
| `GET /.well-known/jwks.json` | public | – | public keys (other services verify our tokens with them) |

**Code errors** (clients switch on `error.code`): `OTP_INVALID` 401 (message says how many tries
are left), `OTP_EXPIRED` 400 (unknown, used, expired, or a code for another step), `OTP_ATTEMPTS_EXCEEDED`
429 (start again), `OTP_RESEND_UNAVAILABLE` 429, `OTP_HOURLY_LIMIT` 429, `OTP_SEND_FAILED` 503.

**Code rules.** 6 random digits, only a salted hash is stored (`auth_login_challenges`), valid
`AUTH_OTP_TTL_SECONDS` (5 min), works once, `AUTH_OTP_MAX_ATTEMPTS` (5) wrong tries per login and a new
code gives no new tries, resend after `AUTH_OTP_RESEND_SECONDS` (60 s) up to `AUTH_OTP_MAX_SENDS` (4),
at most `AUTH_OTP_MAX_PER_HOUR` (10) codes per address per hour. A code for one step never works
for another (a reset code cannot sign in). Rate limits per IP + email on every step 1
(`AUTH_OTP_REQUEST_LIMIT`), on wrong passwords (`AUTH_LOGIN_MAX_ATTEMPTS`) and on wrong codes per IP
(`AUTH_OTP_VERIFY_FAILURE_LIMIT`). Locally without SMTP the email, code included, is printed to the log.

**What the answers reveal.** "Email me a code" and "forgot password" answer the same for every email
(unknown ones get a decoy: stored, never sent, no code matches). Password login and Google tell, as
before: a wrong password is refused at step 1, and Google already proved the person owns the address.

A session response is `{ success: true, data: { accessToken, tokenType: "Bearer", expiresAt, isStaff, user } }`.

**Browser vs app.** Send `X-Client-Platform: android` (or `ios`), plus optionally `X-Device-Id: <stable id>`:

| | Dashboard (browser) | Android / iOS app |
|---|---|---|
| refresh token after login | `ez_rt` cookie only (httpOnly, Secure, SameSite=Lax, Path=/api/v1/auth). Page JavaScript can't read it | in the body: `refreshToken`, `refreshTokenExpiresAt`. Store it in the Android Keystore (EncryptedSharedPreferences) / iOS Keychain |
| `/refresh`, `/logout` | nothing in the body (cookie) | `{ "refreshToken": "…" }`; the new one comes back in the body |
| Google sign-in | `idToken` from the Google button | `idToken` from Credential Manager / Google Sign-In, requested with `serverClientId` = the **web** client id |
| every other call | `Authorization: Bearer <accessToken>` | same |

A refresh token always comes back the way it was sent: body in, body out; cookie in, cookie out.
The headers go on step 2 (`/otp/verify`), where the session starts. The platform and device are
stored with the session and shown by `GET /sessions`. Ending a session stops its refresh token at
once; an access token it already holds works until it expires (`AUTH_ACCESS_TTL`, 15 minutes).

### Old nexon paths (open CORS, nexon's exact bodies)

| Path | Behaves like nexon's | Notes |
|---|---|---|
| `POST /eazotel/ceateuser` | `controller/eazotel.py createUser` | login, or sign-up when `register === "true"`. Returns a nexon-style token |
| `POST /user/googleauth` | `controller/users.py google_login_and_signup` | `Authorization: Bearer <Google ID token>` |
| `POST /eazotel/edit/password` | `controller/eazotel.py editUser_password` | `{ token, oldAccessId, newAccessId }` |
| `POST /admin/switch-account` | `controller/admin.py switchAccount` | **Retired**: always `403 { Status: false, Message }`. nexon signs a token for anyone who asks. Staff open client accounts from the admin console instead |

They only receive traffic after nginx sends the path to gian-new (README §9.2). They stay **one step**
(no code): the current dashboard and app have no code screen. Dashboard v3 moves to the new API. They are mounted only when `AUTH_LEGACY_JWT_SECRET` is set.

## 2. Tokens

| | Access token (new) | nexon token (legacy) | Refresh token |
|---|---|---|---|
| Format | JWT **RS256**, `kid` header | JWT HS256 `{ Email, exp }` | 32 random bytes (base64url) |
| Lifetime | 15 min (`AUTH_ACCESS_TTL`) | 15 days | 30 days, renewed on every refresh |
| Who can create one | only gian-new (private key) | anyone with the shared secret (nexon, gian, gian-new) | gian-new |
| Stored | nowhere | nowhere | only its SHA-256, in `auth_refresh_tokens` |
| Claims | `sub, sid, ndid, email, role, admin, perms[], props[{hid, perms[]}], staff, act?, typ, iss, aud, iat, exp, jti` | `Email` | – |

- `perms` = the `accessScope` flags that are `true` (`cms`, `bookingEngine`, …). `props` = `assigned_location`.
- **Permission rule** (`AuthContext.can`): on a property the user is assigned to, that property's flags decide. On any other property, only an owner (`isAdmin`) has access, with the account flags. Checking that the `hid` belongs to the owner's `ndid` is the properties module's job.
- The middleware chooses how to verify a token by its `alg` header: RS256 → `AccessTokenStrategy` (no DB call), HS256 → `LegacyTokenStrategy` (looks up the email, like gian's `authMiddleware`).
- **Staff** (`staff: true`) lets the hotel dashboard list and open client accounts (with an active admin console user and `clients.open_account`). It needs a sign-in that proved a mailbox on `AUTH_STAFF_EMAIL_DOMAINS` (eazotel.com, fielmente.com). Since 2026-12-22 everyone signs in at once with a password or Google; only "email me a code" asks for a code. Every staff-domain sign-in (password, Google or code) is staff (owner, 2026-12-22: an urgent login must work when the code email is late); the admin console user with "Open client accounts" is still required to list clients. `AUTH_STAFF_CODE_METHODS=password,google` brings back the 2026-12-21 rule (every staff-domain sign-in ends with the code). Exception: the logins in `AUTH_STAFF_NO_CODE_EMAILS` (default `sachin@fielmente.com`) are staff with a password or Google alone, so their password is the only lock on every client. A password alone is never enough (anyone could register `x@eazotel.com`, a hotel can set its team members' passwords, and Google sign-ups start with a shared default password). The refresh token remembers the flag; removing a domain from the env ends staff rights at the next refresh. **Old nexon tokens are never staff.**
- **Opening a client account** is the admin module's job (`POST /api/v1/admin/clients/:ndid/open-account`): it checks `admin_users`, the `clients.open_account` permission and the person's assigned properties, writes the audit log, then asks this module's `ClientAccountTokens` for a nexon-style token for the account holder (`AUTH_IMPERSONATION_TTL`, 1 hour, no refresh). It is nexon-style because the hotel dashboard still calls nexon and gian. Once it runs on our tokens, issue an access token with `act: { sub, email }` instead (`AuthContext` and `/me` `switchedBy` already handle that claim).
- Refresh rotation with reuse detection: a token that has already been replaced and is used again (after a 10 s grace period for two tabs refreshing at once) revokes the whole session family.

## 3. Passwords during the migration

Both nexon and gian-new can change a password, so neither can simply overwrite the other.

```text
login(password):
  credential = auth_credentials[user]            bcrypt hash + legacyHash (= accesskey when it was written)
  if credential.legacyHash == Zucks_users.accesskey  → bcrypt.compare            (nobody changed it in nexon)
  else                                               → sha256(password) == accesskey ?   (nexon is the truth)
                                                        yes → write a new bcrypt credential (upgrade)
set password:  bcrypt → auth_credentials, and accesskey = sha256(new) while AUTH_LEGACY_PASSWORD_SYNC=true
```

- There is no migration script. Every user is upgraded on their first login through gian-new.
- Accounts created through Google sign-up start with the default password `Eazotel@123`, as in nexon, and hotels can change it after logging in. This is the owner's decision (2026-11-06), so keep it.
- Unknown emails take the same time as wrong passwords, so attackers can't tell which emails have accounts.
- When nexon is retired, set `AUTH_LEGACY_PASSWORD_SYNC=false` and `accesskey` stops being written.

## 4. Classes (one job each)

| Folder | Class | Job |
|---|---|---|
| `auth.module.ts` | `AuthModule` | builds everything below; exposes `authenticate`, `tokens` and the routers |
| `services/` | `LoginFlowService` | the two-step logins of the new API: step 1 (password, Google, code only, sign-up, forgot password), step 2 (the code) |
| | `LoginCodeService` | emailed codes: issue, resend, verify, decoys, hourly limit (`auth_login_challenges`) |
| | `LoginCodeMailer` | the wording of the code emails, per purpose |
| | `AuthService` | the old one-step logins (legacy paths), change password, inactive accounts |
| | `SessionService` | logged-in sessions: start, refresh, list devices, end one / others / all |
| | `TokenService` | sign and verify RS256 access tokens, JWKS |
| | `RefreshTokenService` | issue, rotate and revoke refresh tokens |
| | `CredentialService` | the bcrypt/nexon password rules in §3 |
| | `StaffPolicy` | who is Eazotel / Fielmente staff |
| | `PasswordService` · `LegacyPasswordHash` | bcrypt · nexon SHA-256 |
| | `LegacyTokenService` | sign and verify nexon HS256 tokens |
| `strategies/` | `PasswordStrategy`, `GoogleStrategy` | the login methods (`LoginStrategy`) |
| | `AccessTokenStrategy`, `LegacyTokenStrategy` | the token types (`TokenStrategy`) |
| `middlewares/` | `AuthenticateMiddleware` | `require(permission?, { hid })` on routes; sets `req.auth` |
| `controllers/` | `AuthController`, `AuthLegacyController`, `JwksController`, `RefreshCookie` | HTTP only |
| `repositories/` + `models/` | `CredentialRepository`, `RefreshTokenRepository`, `LoginChallengeRepository` | `auth_credentials`, `auth_refresh_tokens`, `auth_login_challenges` (new collections, owned here) |
| `types/` | `AuthContext` | the authenticated user on `req.auth`, plus `can()` |

Other modules use only `index.ts`: `AuthModule`, `AuthenticateMiddleware`, `AuthContext`.

```ts
// in another module's routes
this.routes.put("/:hid/rooms", auth.require("bookingEngine", { hid: (req) => req.params.hid }), c.update);
// in its controller
const { ndid } = AuthContext.of(req);   // tenant from the token, never from the body
```

## 5. Collections

| Collection | Owner | Written by gian-new |
|---|---|---|
| `Zucks_users` | users module (shared with nexon/gian) | `$set` on `google_id`, `accesskey` only; new owners in nexon's exact shape |
| `auth_credentials` | auth | `{ userId (unique), passwordHash, legacyHash }` |
| `auth_refresh_tokens` | auth | `{ tokenHash (unique), familyId, userId, audience, expiresAt (TTL), revokedAt, revokedReason, replacedByHash, ip, userAgent }`. `GET /sessions` is one aggregation: group by `familyId`, keep families with a live token, latest device details via `$top` |
| `auth_login_challenges` | auth | `{ challengeId (unique), purpose, method, userId, email, decoy, staff, googleSub, signup { name, phone, passwordHash, legacyHash, googleSub }, codeHash, attempts, sends, lastSentAt, expiresAt, purgeAt (TTL, 1 h), consumedAt, ip }`. Index `{ email, createdAt }` for the hourly count. A sign-up keeps only password **hashes** here until its code is entered |

`AuthModule.init()` builds the indexes for the three `auth_*` collections at startup. They are new and small, so this is safe. It never builds indexes on `Zucks_users`.

## 6. Differences from nexon (deliberate)

| nexon | gian-new |
|---|---|
| sign-up checks email **and** password, so the same email with another password creates a second account | checks the email only (any letter case) → `EMAIL_TAKEN` |
| password login ignores `isActive` | inactive accounts are refused everywhere |
| Google login accepts unverified emails | verified emails only. New accounts get the default password `Eazotel@123`, same as nexon |
| token `Email` = the email as the user typed it (so gian's exact `emailId` lookup can miss) | the stored email |
| no rate limit | 10 failed logins per IP + email per 15 min |
| unsalted SHA-256 | bcrypt (12 rounds), SHA-256 written only for nexon while sync is on |

## 7. Not done yet (next steps)

- **users routes**: `/user/user-details`, `/eazotel/getuser/<token>`, team management (`/user/create`, `/user/edit`, `/user/delete`).
- ~~forgot password~~: done (emailed code, `/password/forgot` + `/password/reset`). The legacy path `/eazotel/forgot/password` still to map onto it.
- **`GET /api/v1/session`**: everything the dashboard needs at start-up in one call (design doc §5.3).
- **code by phone** (WhatsApp/SMS) as a second channel: sends go through gian for now (owner rule), so it needs a gian endpoint first, **guest tokens** for `/feature1/*` (booking engine "my bookings").
- **client list for staff** (`/admin/get-all-clients` reads `Zucks_profile`; lands with the properties module, guarded by `isStaff`).
- **push devices for the app** (gian `/api/v1/fcm/device`, collection `fcm_devices`, keyed by email): moves into a notifications module. App logout should also remove the device.
- `Super_admins` (nexon's separate admin accounts with SHA-256 passwords) is not used: staff log in with Google instead. Retire `/admin/login`.
- A **subscription listener** for `user.registered`. nexon calls gian `/user/subscribe` on sign-up, so `/eazotel/ceateuser` must not be switched in nginx until this exists.
- Redis store for the rate limiter once more than one container runs.
- Golden-file tests recorded from the real nexon (README §9.4).
