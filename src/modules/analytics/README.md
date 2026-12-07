# analytics module

The dashboard's numbers: the home page's lead counts and the call analytics. It owns no
collection. It reads gian's `ContactUs`, `whatsapp-conversations` and `calls`, and never writes them.

| Route | Gives | Replaces |
|---|---|---|
| `GET /api/v1/analytics/leads?hid=&range=\|from=&to=` | total, converted, by source, by stage, today's leads, WhatsApp conversations | gian `GET /api/v1/analytics` |
| `GET /api/v1/analytics/calls?hid=&range=\|from=&to=` | totals against the same-length window before, daily chart, status / direction / stage, top 10 callers | gian `GET /api/v1/call/analytics` |

## Rules

- **Who:** any signed-in user, for a property they may open (`AuthContext.canOpenProperty`: owner, or a team member assigned to it). Other properties answer 403 `PROPERTY_ACCESS_DENIED`. The account always comes from the token.
- **Days are India days** (`shared/utils/business-day.ts`, UTC+05:30):
  - "today", `range=7days`, `from=2026-12-01&to=2026-12-07`, and the daily call chart all count the hotel's day.
  - gian used the server's UTC day, so leads between midnight and 5:30 am IST landed on the day before.
  - `from`/`to` accept a day (the whole day) or an ISO time.
- **Held leads** (`heldAt`: leads that came in while the hotel's services were stopped) are never counted. gian's analytics counted them; its lead list did not.
- **Converted stages:** converted, reserved, resereved (an old typo kept in the data).
- **Dates as text:** `Created_at` is stored as a Date or as text. A value that is not a date counts as having no date, and never breaks the query.
- **Calls:**
  - answered = talk time > 0;
  - missed on the chart = Exotel outcome no-answer, busy, failed, canceled, client-hangup, incomplete;
  - default window = the last 30 days.
  - gian defaulted to an empty window (now → now).

## Files

| File | Job |
|---|---|
| `services/analytics.service.ts` | windows, the previous period, percent change, property access |
| `repositories/lead-stats.repository.ts` | ContactUs / whatsapp-conversations aggregations |
| `repositories/call-stats.repository.ts` | calls aggregations |
| `__tests__/analytics.http.test.ts` | the routes, with in-memory stores |
| `__tests__/analytics.mongo.test.ts` | the real aggregations on a throwaway local MongoDB (`TEST_MONGO_URI=mongodb://127.0.0.1:<port>`, localhost only) |
