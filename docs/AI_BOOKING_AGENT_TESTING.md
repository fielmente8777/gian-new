# AI booking agent: testing

## Automated tests (no network, no OpenAI, no real bookings)

```bash
cd gian-new
node --import tsx --test "src/modules/hotel-booking/__tests__/*.test.ts"   # this module
npm test                                                                  # the whole backend
npm run typecheck
```

The tests use fakes from `src/modules/hotel-booking/__tests__/fakes.ts`. Mocked engine data
exists **only** in these tests, never in production:

- `FakeEngine` implements `BookingEnginePort`. It has a Deluxe room (₹5,000 a night) and a Lake
  View Suite (₹9,000), 18% tax, the promo code `MONSOON10`, idempotent create, and switches to
  simulate a price rise (`priceBump`), a timeout after the booking is made (`failAfterCreate`),
  and a payment that succeeds or fails (`settle()`). It counts every call, so tests can prove
  nothing was booked.
- `ScriptedLlm` replaces OpenAI. Each test queues exactly what the model "understood" and
  "answered", so the tests check the workflow, not the model.
- `MemorySessionStore` replaces Mongo. The clock is fixed at `2026-12-09T06:00:00Z`.

| File | What it proves |
|---|---|
| `booking-rules.test.ts` (10) | phone, email and name checks; past or impossible dates; nights → check-out; only offered room ids; splitting a party over rooms; child ages; stale quotes; ₹ and date formatting |
| `booking-agent.test.ts` (24) | the spec's scenarios 1–20 and the extra safety cases below |
| `http-booking-engine.test.ts` (3) | HTTP mode: a whole booking through the six public routes (with `Idempotency-Key`), error codes kept, 5xx / 429 / dead server → unavailable, encoded booking ref, fixed address only |
| `booking-agent.http.test.ts` (3) | the real Express app: open CORS, the token, history, `400 VALIDATION_FAILED`, `AGENT_OFF`, `PROPERTY_NOT_FOUND` |

The scenarios in `booking-agent.test.ts`:

| # | Scenario |
|---|---|
| 1, 5 | a complete request shows the live rooms (several room types) |
| 2 | a missing check-out date is asked for before searching |
| 3 | a new check-in date searches again and drops the old price |
| 4 | nothing free → the engine's nearby dates are offered |
| 6 | a comparison is answered with the read-only tools only |
| 7, 8 | choosing a room prices it on the server; changing it prices again |
| – | a room id the hotel didn't offer is refused |
| 9 | guest details → a summary waiting for a yes; nothing booked |
| 10 | declining the summary books nothing |
| 11 | confirming books once, after checking the price again |
| – | the Confirm button works only for the summary it came with |
| 12 | sold out between summary and confirm → no booking, rooms searched again |
| 13 | a price change → a new summary and a new yes |
| 14 | a repeated confirm books once; one message at a time per chat |
| 15 | a timeout after booking: confirming again returns the same booking |
| 16, 17 | online payment is "paid" only when the engine says so; a failure offers a retry |
| – | the guest is asked how to pay when the hotel allows several ways |
| 18 | cancelling points to *My bookings* and the hotel |
| 19 | a session token never opens another hotel's chat |
| 20 | two guests at once keep separate bookings |
| – | handover when asked, and when the hotel has paused online booking |
| – | an unreadable message never books and never crashes |
| – | the staff switch, the daily limit and an empty message |
| – | the quote token never reaches the model |

Last run: 41/41 in this module; the whole backend 556/556; typecheck and build clean.

### Frontend (bookingengineNew)

```bash
cd bookingengineNew
npm run typecheck && npx eslint src && npm test   # i18n.test.ts checks every chat text is translated (hi, es, fr, de)
```

The chat is hidden in demo mode (`NEXT_PUBLIC_ENGINE_DATA=demo`), because the demo has no AI.
It was checked by hand at 375 px wide:

- the panel fills the screen;
- nothing scrolls sideways;
- the input has focus when the panel opens, and Escape closes it;
- a room that doesn't fit has its Choose button switched off;
- older cards are switched off.

## Manual test against a real hotel (staging)

You need:

1. A **test property** with online bookings switched on (the two indexed hotels return
   `BOOKINGS_OFF`), at least one room type with inventory, and Razorpay **test** keys.
2. `OPENAI_API_KEY` set in gian-new.
3. The chatbot switch on for that client (client services).
4. bookingengineNew pointing at that gian-new (`NEXT_PUBLIC_API_URL`), not in demo mode.

Open the hotel's engine page; the chat button is at the bottom right. Go through these steps:

| Step | Expect |
|---|---|
| "Rooms for 2 adults next Friday for 2 nights" | rooms card with the engine's prices (compare with the engine's own search) |
| "Is breakfast included in the deluxe?" | an answer from the hotel's data, no booking step |
| *Choose* a plan | the price comes from the engine; the guest's name, phone and email are asked for |
| give the details | summary card; **nothing in the dashboard's bookings yet** |
| *Confirm booking* | pay at hotel: confirmed with a booking ref. Online: the Razorpay test window |
| pay with a test card | "paid" only after the engine confirms; the booking appears in the dashboard once |
| double-click *Confirm* / reload / confirm again | still exactly one booking |
| change the room price in the dashboard between summary and confirm | a new summary and a new yes |
| switch the chatbot off for the client | the next message answers "isn't available" |

Check the server logs: `[BOOKING AGENT]` and `[TOOL EXECUTION]` lines must show no name, phone,
email, token or card data.
