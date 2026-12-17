# guest-requests (GRM)

Guest request management. A guest scans the QR code in their room, logs in on the GRM site, asks for
things (towels, food, cleaning…) or raises an emergency alert. Hotel staff see these on the dashboard
and change each request's status.

Replaces **HMSBackend** (Render, suspended). Same collections and document shapes, so old requests
still show:

| Collection        | Owner | What                                                         |
| ----------------- | ----- | ------------------------------------------------------------ |
| `requests`        | GRM   | service requests (`requestId`, items, status, room, guest)   |
| `locationshareds` | GRM   | emergency alerts (`request` = Google Maps link or the words) |
| `Rooms`, `Bookings`, `BookingEngineData` | nexon | read only: room numbers, bookings, hotel name |

## Endpoints (`/api/v1`)

Guest site: open CORS. Send the pass from login as the `X-Guest-Pass` header.

| Method | Path                      | Was (HMSBackend)                 |
| ------ | ------------------------- | -------------------------------- |
| POST   | `/public/grm/login`       | `/api/reservationid`             |
| GET    | `/public/grm/me`          | (new)                            |
| POST   | `/public/grm/requests`    | `POST /api/request`              |
| GET    | `/public/grm/requests`    | `/api/myrequest` (called localhost) |
| POST   | `/public/grm/emergencies` | `/api/emergencylocationshared`   |
| POST   | `/public/grm/feedback` `{rating 1–5, comment, suggestion}` | (new; the old site sent nothing) |
| GET    | `/public/grm/services` | (new) `{services: [keys], wifi: {name,password} | null}`: what this hotel offers |

Dashboard: hotel sign-in and the `guestRequestManagement` permission on the property.

| Method | Path                          | Was                           |
| ------ | ----------------------------- | ----------------------------- |
| GET    | `/grm/requests?hid&status&page&limit` | `POST /api/getrequest` |
| PATCH  | `/grm/requests/:requestId` `{hid,status}` | `PUT /api/request` |
| GET    | `/grm/emergencies?hid&limit`  | `POST /api/getallemergencyrequest` |
| GET    | `/grm/feedback?hid&page&limit` | (new) guests' ratings, `meta.average` |
| GET    | `/grm/setup?hid` | (new) every service with its switch, Wi-Fi details |
| PUT    | `/grm/setup` `{hid, services?: {key: bool}, wifi?: {name,password}}` | (new) only the services sent change |

Guest services (`domain/service-catalog.ts`, `services/grm-setup.service.ts`, collection `grm_settings`, owned
here): which services the guest site shows. Nothing saved = all on. `emergency` is always on. Wi-Fi details
are only given to a logged-in guest, and only when Wi-Fi is on.

Admin console: `GET /admin/clients/:ndid/grm/:hid/feedback` (clients.view).

Statuses: `Pending`, `In Progress`, `Completed`, `Cancelled`.

## Rules

- **Login only during a stay (2026-12-17).** With the booking id (`B…`), or with the room number
  plus the phone on the booking (last 10 digits compared). The stay runs from check-in day 00:00 to
  check-out day at the hotel's check-out time (`booking_engine_settings.settings.checkOutTime`,
  default 11:00), India time. An early check-in (`isCheckedIn`) opens it sooner. Before:
  `NOT_STAYING`; after, cancelled or checked out: `STAY_ENDED`.
- **The booking is read on every call.** An extended checkout (front desk `PATCH
  /front-desk/bookings/:id/stay`) moves the end; `GET /public/grm/me` then answers a renewed `pass`
  to save. At the check-out time, or as soon as the hotel checks the guest out, every guest call
  answers `401 GUEST_STAY_ENDED`: the site signs out and shows the feedback form.
- **Feedback** uses the same pass for 3 more days; one per booking (a second send replaces it), saved
  in `guest_feedback`.
- The pass is signed (HMAC-SHA256) and names the property, room, guest and phone. A guest only sees
  their own requests; changing the pass makes it invalid.
- At most 20 unfinished requests per guest; one emergency alert a minute.
- Everything is scoped by `ndid` + `hid`.

## What HMSBackend got wrong (fixed here)

- Anyone could read or change any hotel's requests (no sign-in on the staff routes).
- Requests were listed by `ndid`, so every property of the account showed together.
- Room numbers came from `roomids`, which isn't linked to a hotel.
- The guest site read hotel details from nexon `/booking/getenginedetails`, which also sent the
  Razorpay secret. Use `GET /api/v1/public/booking/property?ndid&hid` instead (name, logo, photos, phone).

## Config

`GRM_GUEST_SECRET` (optional, 32+ characters). Not set: a random secret on each start, so guests
log in again after a deploy or restart.

## Not done (same as before)

No email, WhatsApp or socket alert to staff; the dashboard polls.
