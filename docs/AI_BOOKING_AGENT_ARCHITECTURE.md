# AI booking agent: architecture

The chat on a hotel's booking engine (bookingengineNew) that lets a guest ask questions, search
rooms, choose one and book it. The AI runs here in gian-new, in `src/modules/hotel-booking/`, and
books through the booking-engine module in the same process. There's no HTTP hop and no
invented endpoint. The API contract is in [AI_BOOKING_AGENT_API.md](AI_BOOKING_AGENT_API.md), and
the tests are in [AI_BOOKING_AGENT_TESTING.md](AI_BOOKING_AGENT_TESTING.md). With
`HOTEL_BOOKING_API_URL` set, it calls the booking engine's public HTTP API instead (below).

## The one rule everything follows

**The AI model never decides a fact.** Rooms, availability, prices, taxes, discounts, booking
status and payment status always come from the booking engine. The model does three things only:

1. **Understand.** It reads the guest's message into a fixed structure (`Understanding`: intent,
   dates, guests, the chosen room id, guest details …).
2. **Compose.** It turns the facts the workflow collected into a friendly reply in the guest's
   language. The cards under the reply (rooms, summary, payment) are built from engine data,
   never from the model's text.
3. **Answer questions** (amenities, policies, comparisons). It may only call the 8 read-only
   tools to do so.

Code, not the model, does everything that changes something: creating a booking, opening a
payment, or cancelling.

## Request flow

```
bookingengineNew (guest's browser)
  components/chat/BookingAssistant.tsx      floating chat; cards; Razorpay window
  components/chat/useBookingAssistant.ts    session token in localStorage, one request at a time
        │  POST /api/v1/public/booking-agent/chat?ndid&hid      (open CORS, 20/min per IP)
        ▼
gian-new  modules/hotel-booking/
  routes/agent.routes.ts → controllers/agent.controller.ts → dtos/agent.dto.ts (zod)
  services/agent-chat.service.ts            switches, session lock, daily cap, 75 s budget, save
        │
  graph/booking.graph.ts                    LangGraph StateGraph (deterministic planner)
        │            ├─ services/agent-llm.ts            OpenAI via LangChain (understand / compose / answer)
        │            └─ tools/booking.tools.ts           12 zod-checked tools
        ▼
  services/hotel-booking.service.ts         one log line per tool call (no PII, no tokens)
  providers/eazotel.provider.ts             BookingProvider → BookingEnginePort; timeouts, read retry
        ▼
modules/booking-engine  (port, in process) server-side pricing, quote tokens, idempotent create,
                                           atomic inventory, Razorpay verification
```

## Two ways to reach the booking engine

| `HOTEL_BOOKING_API_URL` | How the chat books |
|---|---|
| set (e.g. `https://gn.eazotel.com/api/v1`) | **HTTP**: `providers/http-booking-engine.ts` calls the booking engine's public API, the same routes the booking engine website uses: `GET /public/booking/property`, `GET /public/booking/availability`, `POST /public/booking/quote`, `POST /public/bookings` (with `Idempotency-Key`), `GET /public/bookings/:ref`, `POST /public/bookings/:ref/payment-order`. |
| empty | **In-process**: the booking-engine module's `BookingEnginePort`, with no network hop. |

Both give the same results: the HTTP client keeps the engine's error codes (`PRICE_CHANGED`, `ROOMS_UNAVAILABLE` …). A 5xx, a 429, a timeout or a dead server becomes `PROVIDER_UNAVAILABLE`. Only those six fixed routes on the configured address can be called; the AI never picks a URL.

In HTTP mode every chat's calls come from this server's own IP address. The public `POST /bookings` limit (30 per 10 minutes per address) is therefore shared by all chats on that server. That's fine for testing; for high volume, use in-process mode or raise that limit for the server's address.

## Module layout

| Path | What it does |
|---|---|
| `config/hotel-booking.config.ts` | `HOTEL_BOOKING_AGENT_ENABLED`, `_MODEL`, `_DAILY_TURNS`, `HOTEL_BOOKING_ENGINE_URL` |
| `types/booking-provider.types.ts` | The provider-neutral `BookingProvider` interface (12 methods) and its types |
| `types/booking-state.types.ts` | `BookingState`, the intents, `Understanding`, `ChatAction`, `ChatCard` |
| `providers/eazotel.provider.ts` | The only provider: maps the engine's shapes, 15 s reads / 30 s writes, retries reads once, never retries writes |
| `services/hotel-booking.service.ts` | Wraps the provider and logs `[TOOL EXECUTION]` (tool, status, code, ms, requestId, hid) |
| `tools/booking.tools.ts` | The 12 LangChain tools; `READ_ONLY_TOOLS`; `invokeTool` |
| `domain/booking-rules.ts` | Merges an `Understanding` into the state and checks every value (dates, guests, offered ids, phone, email) |
| `domain/stay-dates.ts` | Dates in the hotel's time zone |
| `graph/booking.graph.ts` | The workflow (nodes below) |
| `services/agent-llm.ts` | Prompts and the structured-output schema; the only file that talks to OpenAI |
| `repositories/session.repository.ts` | Mongo `hotel_booking_sessions` (TTL 24 h) and `hotel_booking_usage` (daily turns) |
| `services/agent-chat.service.ts` | One chat turn from start to save |
| `routes`, `controllers`, `dtos` | The public HTTP API |

Other modules see only `index.ts`. The booking-engine module exposes `port: BookingEnginePort`
(`property`, `availability`, `quote`, `createBooking`, `booking`, `retryPayment`), wired in
`container.ts`.

## The graph

```
preprocess_message → intent_classifier → extract_booking_entities → validate_booking_details
                                                                          │
                                                          plan_next (decides the next node, ≤ 6 visits a turn)
        ┌──────────────┬──────────────┬───────────────┬──────────────┬───────────────┬─────────────┐
 collect_missing  check_availability  select_room  collect_guest  generate_booking  answer_question
 _information     → present_room_     → fetch_      _details       _summary          (read-only tools)
                    options             pricing                    (waits for yes)
                                                                          │ next turn, confirm
                                                    revalidate_availability → create_booking
                                                    → initiate_payment → verify_payment → booking_confirmation
 reject_booking · cancel_booking · modify_booking · human_handover
                                                                          ▼
                                                                    compose_reply → END
```

`plan_next` is ordinary code. It looks at the state (what is missing, whether the quote is
fresh, whether a confirmation is pending) and picks the next node. The model's intent is only a
hint, so an injected "book it now" can't skip a step.

## Booking safety

- **Two turns to book.** `generate_booking_summary` stores a `pendingConfirmation`
  `{id, turn, quoteToken, total, paymentOption}` and shows the summary card. Only a later turn's
  "yes", or the card's Confirm button carrying that `confirmationId`, can book. A yes in the same
  turn, or a stale id, is refused ("That summary is out of date").
- **Price checked again.** `revalidate_availability` asks the engine for a fresh quote right
  before booking. If the total changed, a new summary is shown and a new yes is needed. If the
  room sold out, the guest sees the rooms again.
- **Exactly once.** Idempotency-Key = sha256(sessionId:confirmationId). A double click, a retry
  or a timeout after the booking was made returns the same booking.
- **The quote token stays hidden.** `get_room_pricing` removes it from what the model sees. Only
  the graph reads it, by calling the tool with `configurable.includeQuoteToken`.
- **"Paid" only from the engine.** After the Razorpay window, `verify_payment` reads the booking
  from the engine (which checks with Razorpay itself). The chat never trusts the browser's
  outcome.
- **No free HTTP.** No tool takes a URL. The model can't reach anything except these tools.

## Sessions and limits

- The session token is 32 random bytes (base64url, 43 characters). It is given to the browser
  once; the database keeps only its sha256. A token used for another hotel starts a new chat.
- One message at a time per chat: an atomic `claim` (90 s lock). A second message gets
  `409 AGENT_BUSY`.
- Per hotel per day: `HOTEL_BOOKING_AGENT_DAILY_TURNS` (default 1500), counted atomically →
  `429 AGENT_DAILY_LIMIT`.
- The hotel's "chatbot" switch in client services is obeyed → `403 AGENT_OFF`.
- A whole turn has 75 s. OpenAI calls have 20 s, one retry and 700 tokens at most.
- Stored history is capped at 40 messages; the model reads the last 10.
- Logs carry the intent, step and timings; never names, phones, emails, tokens or payment data.

## Known gaps

| Gap | Today |
|---|---|
| Cancel in chat | Sends the guest to *My bookings*: the engine's code-confirmed cancel. |
| Modify in chat | Hands over to the hotel (the engine has no modify API). |
| Handover | Shows the hotel's phone, WhatsApp and email. The hotel isn't notified. |
| AI credits | Only the daily cap applies; turns don't use the hotel's AI credits ([AI-CREDITS.md](AI-CREDITS.md)). |
| Other providers | Only `EazotelBookingProvider`. Another engine needs a new `BookingProvider` behind the same interface. |
| WhatsApp / Instagram agents | Unchanged. They can reuse `BookingProvider` and the tools later. |
