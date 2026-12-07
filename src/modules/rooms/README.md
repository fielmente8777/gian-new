# rooms module

The booking engine's room types. **Phase 1** (owner's decision, 2026-12-07) reads and writes nexon's `Rooms` collection in nexon's exact shape. So every change shows at once on today's live engine (engine.eazotel.com → nexon) and in nexon's price and booking code. **Phase 2**, at the new engine launch, moves rooms to the new model (any number of types, seasons) with a migration (docs: Onboarding-Rooms-Booking-Engine-Design).

| Route | What |
|---|---|
| `GET /api/v1/rooms/catalog` | the 128 amenities (nexon's keys, readable names, groups) and the room-type limit |
| `GET /api/v1/rooms?hid=` | the property's room types, in slot order |
| `GET /api/v1/rooms/:id?hid=` | one room type |
| `POST /api/v1/rooms` `{ hid, name, subheading, description, adults, children, units, price, photos[], amenities[], tag }` | add one |
| `PATCH /api/v1/rooms/:id` `{ hid, …only what changes }` | change one (nexon has no edit) |
| `DELETE /api/v1/rooms/:id?hid=` | delete one, refused while it has upcoming bookings |

## Phase 1 rules

- **Slots:** nexon and the live engine find a room by `roomType`, one of 12 slots ("1".."12", nexon's fixed names DELUX … Exclusive Retreat).
  - A new room takes the first free slot.
  - The hotel's name is `roomName`, any text. The slot is never shown.
  - So a property can have at most 12 room types until phase 2. Live data has at most 6.
- **Written exactly as nexon writes:**
  - counts and price as text;
  - `isWeekendFormat: false` and `changedPrice { weekend, weekday }` = the price on create;
  - `roomFacilities` with all 128 keys true/false (the engine shows a key only when it is `true`);
  - `roomNumbers` from the slot (101, 102 … / 1201 …);
  - `inMaintanance: []` and `roomTag`.
- **Edits `$set` only the fields sent.** Fields gian-new doesn't manage are never touched: prices by date (`changedPrice.<date>`), weekend pricing, `adultPricing`, `changedAdultPrice`, `inventoryStatus`. Prices and stock stay with the calendar.

## Fixed compared with nexon's /room/*

- Rooms are found by their own id, not by type (one live property has two rooms on the same slot).
- Amenities: the v2 dashboard sent a list of names, which nexon can't read, so adding a room with amenities failed. Here they are the engine's own keys.
- Changing the number of rooms updates `roomNumbers` (existing numbers kept). nexon never did.
- Delete is refused while guests are booked into the type (checkout today or later, India day). nexon deleted blindly.
- Access: reading = anyone on the property; changes = the owner, or a team member with Booking engine access there. nexon checked nothing.
- Every query is scoped to the token's account and the property.

Photos are uploaded with `POST /api/v1/media/images` (media module); the room stores the links.

Tests: `__tests__/rooms.http.test.ts` (rules) and `__tests__/rooms.mongo.test.ts` (real MongoDB, nexon-shaped rows, unknown fields kept; `TEST_MONGO_URI`, localhost only).
