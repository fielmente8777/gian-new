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

Dashboard: hotel sign-in and the `guestRequestManagement` permission on the property.

| Method | Path                          | Was                           |
| ------ | ----------------------------- | ----------------------------- |
| GET    | `/grm/requests?hid&status&page&limit` | `POST /api/getrequest` |
| PATCH  | `/grm/requests/:requestId` `{hid,status}` | `PUT /api/request` |
| GET    | `/grm/emergencies?hid&limit`  | `POST /api/getallemergencyrequest` |

Statuses: `Pending`, `In Progress`, `Completed`, `Cancelled`.

## Rules

- **Login** with a room number of this property (Rooms.roomNumbers): pass lasts 24 hours. Or with a
  booking id (`B…`) of this property: from the day before check-in to the check-out day, not cancelled;
  the pass ends at midnight (India time) after check-out.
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
