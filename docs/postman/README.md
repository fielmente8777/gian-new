# Postman: accounts & login

Import both files into Postman:

- `gian-new-accounts-login.postman_collection.json`: every hotel login flow, with checks on each answer.
- `gian-new-local.postman_environment.json`: `baseUrl`, `email`, `password`, `newPassword`, `name`.

## Before a run

1. Start gian-new (`npm run dev`). With `MAIL_SMTP_HOST` empty and `APP_ENV=development`, each email
   is printed to the server log as `DEV EMAIL, NOT SENT`, code included. With SMTP set, it arrives in the inbox.
2. In the environment, set `baseUrl` (default `http://localhost:8000`) and `email`. Folder 1 signs the
   email up, so use a new one for every full run, e.g. `you+run7@gmail.com`.
3. **Use a local or test database.** Folder 1 creates a real account. Never point a run at the live database.

## Running it

Run folders 1 to 9 in order. Every login is two steps:

1. Send a "Step 1" request. It saves `challengeId` and emails a code.
2. Put the 6-digit code into the collection variable `otpCode`, then send "Step 2". It saves `accessToken`.

Folder 4 needs a 60-second wait before "Resend after the wait". Postman keeps the `ez_rt` refresh
cookie like a browser, so "Refresh" works without a code. The Google folder is optional: it needs a
real Google ID token in `googleIdToken`, and `AUTH_GOOGLE_CLIENT_IDS` set on the server.

Last full run on 2026-12-01 against a local server and MongoDB: 44 requests, 115 checks, 0 failures,
20 ms average answer.
