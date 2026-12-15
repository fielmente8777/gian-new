# AI booking agent: HTTP API

Public routes for the booking engine's chat window. No staff sign-in is needed, and CORS is open
like the rest of `/api/v1/public`. Every request names the hotel with `?ndid=…&hid=…`.
The types are in `src/modules/hotel-booking/types/booking-state.types.ts`. bookingengineNew
mirrors them in `src/types/agent.ts`; keep the two in step.

Money is always integer **paise**. Dates are `YYYY-MM-DD` in the hotel's time zone.

## POST /api/v1/public/booking-agent/chat

Rate limit: 20 a minute per IP address. Responses are sent with `Cache-Control: no-store`.

### Request

```json
{
  "sessionToken": "optional; leave it out to start a new chat",
  "message": "2 rooms 12–14 Dec for 4 adults",
  "action": { "type": "select_room", "roomTypeId": "2", "ratePlanId": "7" }
}
```

Send a `message` (at most 1000 characters), an `action` (a card button), or both. The possible
actions are:

| `type` | Extra fields | Sent by |
|---|---|---|
| `select_room` | `roomTypeId`, `ratePlanId` | a rooms card's *Choose* button |
| `choose_payment` | `paymentOption`: `full` \| `part` \| `hotel` | the payment options card |
| `confirm_booking` | `confirmationId` (uuid from the summary card) | *Confirm booking* |
| `reject_booking` | – | *Change something* |
| `payment_submitted` / `payment_dismissed` | – | the Razorpay window, after it closes |
| `retry_payment` | – | after a failed payment |
| `new_search` | – | start the search again |

The server checks every id against what it offered. An action can't book a room the guest
wasn't shown, or confirm a summary that has changed.

### Response 200

```json
{
  "sessionToken": "43-character token: send it with every later message",
  "reply": { "role": "agent", "text": "…", "cards": [ … ], "at": "2026-12-09T06:00:00.000Z" },
  "state": {
    "step": "choosing_room",
    "checkIn": "2026-12-12", "checkOut": "2026-12-14",
    "adults": 4, "children": 0,
    "bookingRef": null, "bookingStatus": null, "paymentStatus": null
  }
}
```

`step` is one of `collecting_stay`, `choosing_room`, `collecting_guest`, `awaiting_confirmation`,
`awaiting_payment`, `confirmed`, `handed_over`. The state never contains a quote token or a
booking access token.

### Cards

| `type` | Contents |
|---|---|
| `rooms` | stay dates, `roomsNeeded`, rooms with `fits`, `unitsLeft`, photo, rate plans (`stayPrice`, meal, refundable) |
| `alternatives` | nearby dates the engine has free (when nothing fits) |
| `summary` | `confirmationId`, price lines, discount, tax, total, `payNow` / `dueAtHotel`, guest, cancellation text, `expiresAt` |
| `payment_options` | each allowed option with `payNow` and `dueAtHotel` |
| `payment` | `bookingRef`, the engine's Razorpay `order`, the guest's prefill details |
| `booking` | `bookingRef`, status, total / paid / due |
| `handover` | the hotel's phone, WhatsApp and email |
| `quick_replies` | suggested texts |

### Errors

The body is the standard error shape `{ success: false, error: { code, message } }`.

| Status | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_FAILED` | bad ids, neither message nor action, malformed token or action |
| 403 | `AGENT_OFF` | the hotel switched the chatbot off, or `HOTEL_BOOKING_AGENT_ENABLED=false` |
| 404 | `PROPERTY_NOT_FOUND` | no such hotel |
| 409 | `AGENT_BUSY` | this chat is still answering a previous message |
| 422 | `EMPTY_MESSAGE` | the message was empty after cleaning |
| 429 | `AGENT_DAILY_LIMIT` / rate limit | the hotel's daily chat limit, or too many requests from this address |
| 503 | `AGENT_UNAVAILABLE` | no `OPENAI_API_KEY`, the booking engine can't be reached, or the turn ran out of time |

Booking problems are **not** HTTP errors. `ROOMS_UNAVAILABLE`, `PRICE_CHANGED`,
`QUOTE_EXPIRED`, `BOOKINGS_OFF` and the like come back as a normal reply that explains what
happened and what to do next.

## GET /api/v1/public/booking-agent/session

Rate limit: 30 a minute per IP address. Send the header `X-Agent-Session: <sessionToken>`.
The answer is `{ messages: ChatMessage[], state }`, so the window can show the chat again
after a page reload. An unknown or expired token, or one from another hotel, returns an empty
chat (`messages: []`), never an error that would reveal whether the token exists.

## GET /api/v1/public/booking-agent/profile

Rate limit: 60 a minute per IP address. Query `?ndid=&hid=`. The booking engine calls it on
every hotel page to decide whether to show the chat button and how the chat looks.

```json
{
  "available": true,
  "botName": "Sparv Assistant",
  "description": "Ask about rooms and offers",
  "avatarUrl": "https://media.eazotel.com/bot.png",
  "welcomeMessage": "Hello & welcome! How can we help?",
  "theme": { "primary": "#730000", "onPrimary": "#ffffff", "accent": "#730000", "onAccent": "#ffffff" },
  "contact": { "phone": "+919876543210", "email": "stay@hotel.com" },
  "showBranding": true
}
```

- The look comes from the hotel's **website chatbot** (`Eazbot`, saved from the dashboard), so
  the engine chat looks like the chatbot on the hotel's own website. Only display fields are read.
- `available` is false when `HOTEL_BOOKING_AGENT_ENABLED` is off, `OPENAI_API_KEY` is missing,
  or staff switched the client's chatbot off. The engine then shows no chat button.
- Every value is checked: colours must be hex, a text colour that can't be read on its
  background (contrast under 3:1) becomes white or ink, the photo must be `https`, HTML in the
  welcome text is removed. A hotel without a chatbot gets `theme: null` (the engine's colours).
- Cached per property for 2 minutes (at most 1,000 in memory); a database error answers
  `available: false` for 20 seconds. `Cache-Control: public, max-age=120`.

## GET /api/v1/public/booking-agent/invoice

`?ndid=&hid=` with header `X-Agent-Session: <sessionToken>`. Answers the PDF invoice of the
booking made in this chat (`Content-Type: application/pdf`, no JSON envelope).

- Only for a booking paid online: the chat's `booking` card then carries `invoice: true`.
  Pay-at-hotel bookings get their invoice from the hotel at check-out.
- The booking's access token never leaves the server: the chat's own session token is the key,
  so a guest can only download the invoice of the booking made in their own chat.
- `404 INVOICE_NOT_FOUND` (no paid booking in this chat, another hotel's chat, no session),
  `503 AGENT_UNAVAILABLE` (the booking engine can't be reached). 30 per 10 minutes per address.

## Booking emails

The chat books through the booking engine, so the engine sends the same emails as for a booking
made on the page: the guest's confirmation (with the invoice PDF attached when paid online) and
the hotel's copy. The hotel's copy goes to Eazotel support (`MAIL_SUPPORT_EMAIL`, default
support@eazotel.com) when the hotel has no email saved or sending to it fails, with a note naming
the hotel. The guest's replies then also go to support.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `OPENAI_API_KEY` | – | required; without it the chat answers `503 AGENT_UNAVAILABLE` |
| `HOTEL_BOOKING_AGENT_ENABLED` | `true` | switches the chat off for every hotel |
| `HOTEL_BOOKING_AGENT_MODEL` | `gpt-4o-mini` | the OpenAI model |
| `HOTEL_BOOKING_AGENT_DAILY_TURNS` | `1500` | messages per hotel per day |
| `HOTEL_BOOKING_API_URL` | empty | set: book through the booking engine's public HTTP API at this address (e.g. `http://localhost:8000/api/v1`); empty: in-process |
| `HOTEL_BOOKING_ENGINE_URL` | `https://engine.eazotel.com` | builds the *My bookings* links in replies |

Each hotel also has its own switch: client services → chatbot → enabled.
