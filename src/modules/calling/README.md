# calling

Exotel calling for the dashboard. Reads gian's data; owns nothing.

## GET /api/v1/calling/balance-alert

The daily pop-up about the Exotel balance (replaces gian `GET /api/v1/call/balance-alert`).

- Built from `exotel_balance_snapshots` (`{ ndid, amount, at }`), which gian's hourly job
  fills by asking Exotel. gian-new never calls Exotel and needs no Exotel keys. A reading older
  than 3 hours is ignored (level `none`).
- Forecast (gian's numbers): daily spend over the last 7 days, warn 2 days before it runs out;
  under 12 hours of readings, below ₹500 counts as low.
- Who hears what (`Zucks_users`): admins get amount, days left and a recharge link; team
  members with the calling access flag (`humanResourceManagement`) only that calls will stop;
  everyone else `{ level: "none" }`.
- Never fails: any problem answers `{ level: "none" }`.
- The recharge link is Exotel's login page; gian links the account page, but that needs the
  account SID, which gian stores encrypted.
