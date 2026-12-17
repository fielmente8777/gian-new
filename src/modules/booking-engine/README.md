# booking-engine module

The public API of the new booking engine (`bookingengine` repo, opened as
`https://engine.eazotel.com/?id=<ndid>&hid=<hid>`). Everything is under `/api/v1/public/*`:
no staff sign-in, and open CORS with no cookies, so any hotel domain can call it.

## Phase 1: runs on nexon's data

Hotels go live with the settings they already have. Nothing is migrated.

| Reads / writes | Collection | What |
| --- | --- | --- |
| read | `BookingEngineData` | name, logo, photos, contact, payment switches, `addTax`, Razorpay keys (`{ndid, hId}`, else `hotels[hid]` override) |
| read | `WebsiteData` | `hotels.<hid>.Footer` / `.Links` the CMS saves (logo, contact, social); with `BookingEngineData.hotels.<hid>` they win over `Details`, empty values never hide filled ones |
| read | `Zucks_profile` | city, state, currency |
| read, `$inc` | `Rooms` | price rules and `inventoryStatus.<date>` (rooms left that night; missing = `noOfRooms`) |
| insert, `$set` | `Bookings` | nexon's shape, so the dashboard and front desk show the booking; gian-new's data sits in `engine` |
| insert | `Query_Clients` | group / corporate enquiries |
| own | `booking_engine_quotes`, `_codes`, `_sessions`, `_guests` | TTL-indexed, made in `init()` |

nexon's rules, kept exactly:

- **Price of a night:** with `isWeekendFormat`, Saturday and Sunday use `changedPrice.weekend` and other nights use `changedPrice.weekday`. Otherwise the night uses `changedPrice[date]`. Each falls back to `price`. The price is per room, whoever stays (up to the room's capacity).
- **Tax:** a flat 18% when `addTax` is on.
- **Payment options:**
  - Pay in full needs online payment and the hotel's Razorpay keys.
  - Pay part now (25%) needs `isSemiPayment`.
  - Pay at hotel needs `isPayatHotel`.
- **Payment status names:**
  - `PENDING` → `SUCCESS` (paid in full) or `ADVANCED` (part paid);
  - `PAY_AT_HOTEL` for pay at hotel;
  - `CANCELLED` when cancelled.
- **Booking ids:** `B` + yyyymmdd + the day's count.

## What is safer than nexon

- The price is computed on the server. A quote token is stored hashed and lasts 15 minutes; creating the booking re-prices it and answers `PRICE_CHANGED` if the price moved.
- **Paid only when Razorpay says so.** While the engine polls `GET /bookings/:ref`, the server asks the hotel's Razorpay account at most every 4 s. An authorised payment is captured. Confirming is a conditional update, so a booking is confirmed and mailed once.
- **Rooms come off the inventory with atomic conditional `$inc`:**
  - Pay at hotel takes them at once, so two guests can't book the last room.
  - Online bookings take them on payment. If they ran out meanwhile, the hotel is emailed.
  - An unpaid booking expires after 45 minutes.
- A booking ref never shows a booking without its access token, which is stored hashed. A replayed `Idempotency-Key` returns the same booking.
- **Guest login sends a 6-digit code by email**, always to the email on the number's latest booking when one exists, so nobody can register someone else's number.
  - Codes allow 5 tries, 5 sends an hour and one every 30 s.
  - Sessions last 7 days and are stored hashed.
- **Cancelling needs a code.** nexon has no refund rules, so the screen promises no refund. The hotel is emailed to decide, and the rooms are given back.
- Gateway secrets never leave the server.

## Server safety (SERVER-SAFETY.md)

- **Rule 1:** at most 2 emails per event (guest, hotel). Razorpay calls are throttled per booking and have a 15 s timeout.
- **Rule 2:** confirming and cancelling are conditional updates, so they run once.
- **Rule 3:** reads are capped: rooms 50, listings 50, a guest's bookings 100.
- **Rules 4 and 6:** emails are fire-and-forget and logged, never failing a booking. Code emails are awaited and answer `EMAIL_UNAVAILABLE` on failure.
- Per-IP rate limits apply on codes, bookings and enquiries.
- Settings: every list is capped (50 promo codes, 30 add-ons, 20 rules, 12 places, 8 highlights, policies 20,000 characters); a save is one property's fields (repeating it changes nothing; two saves at once: the last wins).

## The engine's home page (no hotel in the link)

- `GET /public/booking/hotels?q=` searches Eazotel hotels by name, city or address. It returns only hotels with rooms set up, at most 24, and treats the text as plain words, never as a pattern.
- `ndid=all` on the guest routes is an Eazotel-wide login:
  - the login code email comes from "Eazotel";
  - the session sees the guest's bookings at every hotel, and also works on each hotel's pages;
  - a hotel's own login stays limited to that hotel.
- The property answer also carries the hotel's policy texts (`policyTexts`), the social links switched on in nexon (`social`) and Google's map embed (`mapEmbedUrl`). Placeholder texts and typed names instead of links are left out.

## Settings: hotel dashboard and admin console (2026-12-08)

One set of settings per property, edited from both places with the same checks (`EngineSettingsService`):

- the hotel dashboard: `GET/PATCH /api/v1/booking-engine/settings` (`?hid=` / body `hid`). Anyone who can open the property reads; changing needs Booking engine access (`bookingEngine`);
- the admin console: `GET/PATCH /api/v1/admin/clients/:ndid/booking-engine/:hid` (`clients.view` / `clients.edit`, scoped to the staff member's properties, logged as `client.booking_engine_changed`; the secret only as "changed").

Where each setting is kept:

| setting | stored in |
| --- | --- |
| pay in full / part / at hotel, GST on, Razorpay keys, brand colour, banner, map, cancellation / privacy / terms | nexon `BookingEngineData` (`Details.*`, or `hotels.<hid>.*` for an override property), so the old engine shows the same |
| bookings and enquiries on/off, check-in and check-out times, longest stay, house rules, highlights, nearby places, GST rate, part-payment %, the engine's own logo, promo codes, add-ons | `booking_engine_settings` { ndid, hid, settings, updatedAt, updatedBy }, unique on (ndid, hid) |

- **Defaults** (never saved): what the engine did before, i.e. 14:00 / 11:00, 30 nights, 18% GST while tax is on, 25% part payment, the ID rule, no codes, no add-ons.
- **Razorpay secret:** never sent back (`hasRazorpaySecret`).
- **Policies:** edited as plain paragraphs and saved as escaped `<p>` HTML.
- **Map:** a pasted "Embed a map" `<iframe>`, an embed link, or an address. An address is saved as Google's keyless embed `https://www.google.com/maps/embed?origin=mfe&pb=!1m2!2m1!1s<address>`; other links are refused.
- **Logo:** the engine's own logo, else the website (CMS) logo: `WebsiteData.hotels.<hid>.Footer.Logo`, then `BookingEngineData.hotels.<hid>`, then `Details`. Empty values never hide filled ones.
- **Promo codes:** a percent off the room price before tax, with check-in dates and minimum nights; public ones are shown as offers.
- **Add-ons:** per stay, per night, or per adult per night, taxed at the GST rate.
- **Priced on the server:** both are priced in the quote and saved on the booking (nexon `extrasLabel`, `promocode`).
- **Switches:** with bookings off, the engine answers `BOOKINGS_OFF`; with enquiries off, `ENQUIRIES_OFF`.

## Who the hotel search offers (2026-12-08)

`GET /public/booking/hotels` leaves out Eazotel's own test and support accounts: the account
holder logs in with an address on `ADMIN_TEST_EMAIL_DOMAINS` (eazotel.com, fielmente.com).
Staff can show or hide any property from the admin console (Hotel search screen,
`GET/PUT /admin/booking-engine/listing[/:ndid/:hid]`). Their choices are in
`booking_engine_listing` ({ ndid, hid, mode: show | hide }); a property without a row follows the
default. Only the search changes: `/?id=…&hid=…` always works. `EngineListingService` reads at
most once a minute and the answer is cached 2 minutes, so a change shows within about 3 minutes.

## Payments and invoices (2026-12-11)

Pay part now takes `partPercent` of the total (25% by default) to confirm the booking; the rest is due at the hotel.

- `booking_engine_payments`: one row per Razorpay order, `created` → `paid` / `failed`, with the booking ref, amount, booking total and Razorpay ids. Unique on `orderId`.
- A paid row holds its `invoice`: a frozen copy of the hotel, guest, stay and amounts. Numbers (`INV/26-27/00001`) run per property and financial year (`booking_engine_counters`); one can be skipped, never repeated.
- The PDF is attached to the confirmation emails, and downloaded from `GET /public/bookings/:ref/invoice?token=` (booking just made) or `GET /public/guest/bookings/:ref/invoice` (signed-in guest).
- The booking stays the source of truth for "paid": a problem here is logged and never fails it. A missing invoice is made on its first download, which also covers older bookings.
- It is not a GST tax invoice: the engine doesn't hold the hotel's GSTIN.

## Room numbers for the front desk (2026-12-11)

The front desk calendar draws a stay on its room, so a confirmed booking is given the first free
room numbers of its type (`Bookings.roomNumbers`): not blocked, not held by another stay on those
nights. Two bookings confirmed at once never keep the same room. Cancelling frees them. When no
number can be found, the stay is logged, and the dashboard lists it as "Not assigned".

## Not in phase 1

Cancellation tiers and automatic refunds, a Razorpay webhook (polling covers it), promo-code usage limits.

## Tests

`TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test` runs `__tests__/booking-engine.mongo.test.ts`: the whole API over HTTP on a throwaway local MongoDB with nexon-shaped data, a fake Razorpay and a fake mailer. `engine-settings.http.test.ts` checks who may read and change the settings; `admin/__tests__/admin-booking-engine.test.ts` the staff scope and the log.

## Razorpay keys behind an email code (Payment Gateway page)

The hotel dashboard shows the saved Razorpay keys, or replaces them, only after a 6-digit code
emailed to the person signed in (`services/payment-keys.service.ts`). Eazotel staff who switched
into the account get the code at their own address.

| Route | Body | Answer |
| --- | --- | --- |
| `POST /api/v1/booking-engine/payment-keys/code` | `{ hid, purpose: "view" \| "change" }` | `{ sentTo, resendAfterSeconds }` |
| `POST /api/v1/booking-engine/payment-keys/reveal` | `{ hid, code }` | `{ keyId, keySecret }` (no-store) |
| `PUT /api/v1/booking-engine/payment-keys` | `{ hid, code, keyId, keySecret }` | the settings (never the secret) |

- All three need Booking engine access to the property.
- Codes are stored hashed in `booking_engine_codes`, one per purpose, property and login. A code
  works 10 minutes and 5 tries, and is used once. One email per 30 s, 5 an hour.
- `PATCH /booking-engine/settings` from the hotel refuses Razorpay key changes. The admin console
  route still changes them (staff, audit-logged).
- Each view or change is logged as `payment keys` (who, property; never the secret).

## Booking desk: the hotel's prices, inventory, packages, bookings and payments (2026-12-17)

`/api/v1/booking-desk/*` replaces nexon's dashboard routes for the booking engine. It works on the
same collections in the same shapes, so the old engine, the new engine and the dashboard all read
what is set here. The dashboard uses it for every booking screen from 2026-12-17.

| Route | Replaces (nexon) | Access |
| --- | --- | --- |
| `GET /calendar?hid&from&days` (1–62, default 14 from today) | `/price/getprice/all…`, `/inventory/getinventory/all…` | anyone on the property |
| `PATCH /prices` `{ hid, changes: [{ slot, values?: { date: rupees }, range?: { from, to, weekdays?, value } }] }` | `/price/update/bulkprice`, `…/dayswise` | Booking engine |
| `PATCH /inventory` (same body, rooms left) | `/inventory/update/bulk/inventory` | Booking engine |
| `GET /bookings?hid&status&from&to&ref&slot&page&limit` | `/booking/bookings`, `/booking/filter/*` | Booking engine, Reservation desk or Front desk |
| `GET /bookings/:ref?hid` | `/booking/filter/bookingid` | same |
| `GET/POST /meal-plans`, `PUT/DELETE /meal-plans/:id` | `/mpackage/packages*` (`Meal_Packages`) | read: property; write: Booking engine |
| `GET/POST /packages`, `PUT/DELETE /packages/:id` | `/rpackage/ad/packages*` (`Ads_Packages`) | same |
| `POST /bookings` (lead → booking, Reservation desk) | gian `/reservation/create` | Booking engine, Reservation desk, Front desk, Enquiries or Lead forms |
| `GET /payments?hid&skip&count` | `/razorpay/v1/payments` | Payment gateway or Booking engine |
| `GET /payments/:id?hid` (`pay_…` / `order_…`) | `/razorpay/v1/filtered/payments|orders` | same |

Rules:

- **Calendar:** read exactly as the engine reads it (`NexonRoomRules`): weekend format, date price, base price; `inventoryStatus.<date>`, else every room. Room types are keyed by nexon's slot (`roomType` "1".."12").
- **Prices** are whole rupees (nexon reads them with `int()`), 0–10,000,000, today up to two years ahead, at most 400 nights per room type and 12 room types per call. `weekdays` is 0 = Sunday … 6 = Saturday.
- **Weekend format:** a date price turns it off, as in nexon. nexon then dropped every other night to the base price; here the room's coming 400 nights are written out at what they charged, so only the nights set change.
- **Inventory** is 0 up to the room type's total.
- **Only the named nights are written** (`$set changedPrice.<date>` / `inventoryStatus.<date>`). nexon replaced the whole object, which could undo rooms the engine took at the same moment. Rows holding `null` there are made `{}` first.
- **Bookings:** newest first, 25 a page (at most 100); `meta: { page, limit, total }`. Dates: stays with a night in `from`–`to`. Status names and nexon's spellings: `pending` (PENDING, Pending, pending), `part_paid` (ADVANCED), `paid` (SUCCESS, Paid), `pay_at_hotel`, `cancelled`. The engine's token hashes and idempotency key are never sent.
- **Packages:** nexon's field names and text values (`packagePrice: "350"`), ids `PLAN` / `ADPACKAGE` + yyyymmdd + a 5-digit count, `planCreatedAt` as Python's `str(datetime)`. Answers use clean names (`name`, `price`, `validFrom` …). A holiday package must name one of the property's room types.
- **Payments:** read from the hotel's own Razorpay account with the keys saved in the engine settings; the secret never leaves the server. `meta.connected: false` when no keys are saved. Razorpay errors answer `502 GATEWAY_ERROR`.
- Every change is logged as `booking desk` (who, property, room types and nights, or package id).

- **New bookings from the dashboard** (`POST /bookings`): booking id from the same counter as the engine, nexon's document shape, `amountPay` = money received, rooms taken from inventory (best effort; `inventoryShort: true` when a night had none left), the lead marked Converted with who converted it.
- **Owners** pass every booking-desk and engine-settings check without the scope keys (14 live owners lack `bookingEngine`); staff still need them.
- **Stay changes** (dates and room) are on the front desk: `PATCH /front-desk/bookings/:id/stay` re-prices with the engine's prices, sets the payment status (ADVANCED / SUCCESS / REFUND) and moves the inventory night by night.

## Currency rates (2026-12-17)

`GET /public/booking/currency-rates` → `{ base: "INR", rates: { USD, EUR, GBP, AED, AUD, CAD, SGD, JPY, CHF, INR }, updatedAt, live }`.
For the engine's "show prices in" menu only: guests always pay in INR. From open.er-api.com (no key), kept
12 hours; when the feed is down the last good table, or fixed fallback rates (`live: false`), so the engine never breaks.

Tests: `__tests__/booking-desk.http.test.ts` (routes, access, rules) and `__tests__/booking-desk.mongo.test.ts` (the writes on a real MongoDB, with `TEST_MONGO_URI`).
