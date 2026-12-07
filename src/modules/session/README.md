# Session module

The hotel dashboard's start-up call: **`GET /api/v1/session`**. One request gives the dashboard everything it needs before the first page renders.

It replaces four calls the dashboard makes today:

| Today | Gives |
|---|---|
| nexon `/eazotel/getuser/<token>` | profile + properties, hotel links, subscription, `Admin`/`Access` |
| nexon `/user/user-details` | the signed-in user (role, isAdmin, assigned_location) |
| nexon `/cms/get/navbar?id=<token>` | WebsiteData hotels, plus every query, contact, newsletter and check-in of the hotel |
| gian `/api/v1/subscription/my` | plan and apps |

The module stores nothing. It reads, all at the same time:

- `users`: the signed-in person, from `Zucks_users`, read fresh
- `profiles`: `Zucks_profile` and `Zucks_hotellinks` (`profiles.links`)
- `subscriptions`: gian's `subscriptions`

## Answer

```json
{
  "user": { "id", "email", "name", "phone", "role", "isOwner" },
  "perms": ["bookingEngine", "cms"],
  "account": { "ndid", "name", "domain", "email", "phone", "currency",
               "links": { "website", "bookingEngine" } },
  "properties": [ { "hid", "name", "city", "state", "country", "pinCode", "perms": [] } ],
  "subscription": { "plan": { "id", "name" }, "status", "state", "startDate", "endDate",
                    "autoRenew", "stopped", "apps": [], "appAccess": {} },
  "needsOnboarding": false,
  "switchedBy": null
}
```

## Rules

- **Access is the signed-in person's own.** nexon's getuser returned the flags of the account's first user (the owner) to everyone. Here:
  - An owner (`isAdmin`) gets every property. Each property carries its own flags if the owner is assigned to it, otherwise the account flags. This is the same rule as `AuthContext.can`.
  - A team member gets only their assigned properties. A property the hotel no longer has is left out.
- **The person is read fresh**, not taken from the token. An access change shows at the next start-up. A person who was switched off or moved to another account gets 401, even when their access token has not expired yet.
- `subscription.state`: `active` | `ending` (7 days or less left) | `ended` | `stopped` (paused or expired by staff). It comes from `SubscriptionRule.state`.
- `needsOnboarding` is true when there is no profile, no hotel name or no property.
- `switchedBy` names the Eazotel staff member when the token is a staff "open account" token.
- Links: nexon writes the text `"None"` for a link the plan does not include. It comes back as `null`.
- The response is sent with `Cache-Control: no-store`.

## Not here, on purpose

- **Website content** (pages, menus, CMS). It is large and loaded per property, so it stays its own call (phase 4).
- **Queries, contacts, newsletters, check-ins.** navbar sent all of them on every start-up. They belong to the leads and newsletter pages.
- **No cache yet.** The design planned a Redis cache, but gian-new has no Redis client yet. The four reads are single indexed lookups run in parallel. Add the cache when Redis lands, and clear it on `team.member.*` and `account.provisioned`.

## Files

| File | Job |
|---|---|
| `services/session-view.service.ts` | `SessionViewService.load(auth)`: the reads and the rules above |
| `controllers/session.controller.ts` | HTTP only |
| `routes/session.routes.ts` | the route and its docs |
| `dtos/session.dto.ts` | the answer schema shown at `/docs` |
| `types/session.types.ts` | the answer types and the ports it reads |
| `__tests__/session.http.test.ts` | over HTTP with in-memory users, profiles, links and subscriptions |
