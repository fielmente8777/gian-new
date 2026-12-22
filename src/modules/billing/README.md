# Billing module

Plans, prices, offers and payments for hotels. Hotels pay from the dashboard's **/plans** page,
staff manage everything from the admin console's **Billing** screens, and the website's
**/pricing** page shows the same catalogue. One source of truth: change a price in the admin
console and all three follow.

## The catalogue (what Eazotel sells)

| Data | Collection | Edited in |
|---|---|---|
| Plans: price per month, included apps, limits, bullet points, support, visibility | `plans` (gian's, extra fields added) | Admin → Billing → Plans & pricing |
| Add-on apps: name, description, price per month, `grants` (more keys it turns on) | `apps` (gian's) | same |
| Billing cycles with their discount, GST %, extra full user and front-desk user prices, trial days | `billing_settings` (`_id: "default"`) | same |
| Offer codes | `billing_offers` | Admin → Billing → Offers |

Prices in the catalogue are **rupees per month before GST**. Every amount the API computes is
**paise** (₹1 = 100).

**How plans work** (the plans page of 2026-12-14: "pay for your property, then for the people who use Eazotel"):
- A plan is a **platform fee per property** that **includes some full users** (`limits.teamMembers`, the
  admin counted: Basic 1, Pro 3) and some apps. Any other app can be **added on** at its own monthly price.
- **Extra full users** (sales, reservations, managers) cost `seatPrice` each per month (₹499).
  **Front-desk users** (check-in, check-out and bookings only) cost `frontDeskSeatPrice` (₹149). A plan
  can set its own (`extraUserPrice`, `frontDeskUserPrice`; null = the settings' price, 0 = included,
  as on Enterprise). The team module holds the dashboard to these numbers (see `../team/README.md`).
- **AI credits** come per full user per month (`limits.aiCreditsPerUser`: Basic 100, Pro 500); the account
  shows `aiCreditsMonthly` = per user × full users. gian's own `limits.aiCreditsMonthly` is kept in step
  (per user × included users). Nothing tops up AI wallets from this yet.
- An app sold as one can turn on several dashboard keys: **Integrations** (code `webhook`) has
  `grants: ["wordpress_webhook"]`. WordPress Webhook is no longer sold alone; a hotel that had it gets
  Integrations in its renewal instead (`PurchasePlanner.sellable`).
- A **longer cycle** earns its discount on the whole amount (default 3 months −10%, 6 months
  −15%, 12 months −30%).
- **Custom** plans (Enterprise) show "Let's talk", a note and a "Talk to sales" button instead of a price. Staff can reword all three per plan in the admin console. For a deal, staff create a private plan
  (Public off, the agreed price, `visibleTo: [ndid]`). That hotel then sees it on /plans and
  pays for it like any other plan.
- **Archived** plans (`isActive: false`) can't be bought. Hotels already on one keep it until
  their end date.
- `TRIAL` is never sold. gian gives new hotels a 14-day trial on ENTERPRISE with every app on.

The plans page's catalogue (what BASIC / PRO / ENTERPRISE include, users, AI credits, app names,
descriptions and prices, user prices) is in `scripts/seed-billing.ts`. Run it once
(`npx tsx scripts/seed-billing.ts` for a dry run, then `--apply`).

## Pricing (PriceCalculator, unit-tested)

```text
monthly  = plan + extra full users × user price + front-desk users × front-desk price + each add-on
gross    = monthly × months
− cycle discount            (e.g. 30% for 12 months)
− offer                     (percent with an optional cap, or rupees)
− credit for unused time    (plan change only)
= taxable;   + GST   = total
```

What kind of purchase it is decides when the new period starts:

| Kind | When | Period |
|---|---|---|
| `new` | no paid plan running: no subscription, trial, ended, or stopped by staff | starts now |
| `renew` | the same plan, add-ons, extra users and front-desk users as now | added after the current end, so paying early loses nothing |
| `change` | anything else while paid (upgrade, downgrade, add or drop apps or seats) | starts now; the unused part of the current period is credited |

Credit that's more than the new price (e.g. a downgrade) becomes **bonus days** at the end of
the new period, so it's never lost. A total under ₹1 is waived.

The browser never sends an amount. `/checkout` prices the choice again on the server, and
`expectedTotalPaise` makes it answer `409 PRICE_CHANGED` if the price moved since the hotel looked.

## After a payment (PeriodActivator)

1. The subscription gets the new `planId`, `endDate`, `status: ACTIVE` and `billing` (the paid
   period: terms, dates, value). Any staff stop is cleared.
2. `apps` becomes exactly the plan's apps plus the add-ons bought.
3. In `appAccess`, every catalogue app is set on or off to match, and every core area (`cms`,
   `frontDesk`, `usermanagement`, … see `CORE_FEATURE_KEYS`) is set on. Keys billing doesn't
   know stay as they are. **This is what ends "everything on" after the trial.**
4. The client-services enforcer runs: the chatbot and lead alerts come back, and held leads
   are released with one catch-up email.
5. A receipt email goes to the owner and the hotel email.

A payment is applied **once**, however many times the browser and the webhook report it.
`payments.claim` takes the order atomically; a crash halfway lets the webhook's retry take it
again after 2 minutes.

## Invoices

Every successful payment gets a **GST invoice** (`billing_invoices`), issued once and never changed:

- **Number** per Indian financial year: `<prefix>/26-27/00001`, from an atomic counter (`billing_counters`).
- **Seller**: Eazotel's name, address, state, GSTIN, PAN, SAC code and number prefix, set in
  Admin → Billing → Plans & pricing → **Invoice details**. With a GSTIN it is titled TAX INVOICE.
- **Buyer**: the hotel's own billing details (`billing_profiles`, edited in Settings → Subscription:
  business name, GSTIN, address, state, invoice email), filled from its profile until saved.
- **Tax**: CGST + SGST (half the rate each) when Eazotel and the hotel are in the same state, else IGST.
- **Lines**: the plan, each add-on and extra seats (months × monthly rate), then the cycle discount,
  offer and credit, taxable value, tax, total and the amount in words. Auto-renewals and payments from
  gian's older checkout show one line, worked back from the amount paid.
- **PDF**: drawn by `shared/pdf/pdf-document.ts` (no dependency; the PDF's built-in fonts, so "₹" prints as "INR"/"Rs.").

The receipt email carries the PDF. Hotels download every invoice from Settings → Subscription
(`GET /billing/invoices/:id/pdf`, own invoices only). Staff download it, email it to any address, or
create one for an older paid payment (`/admin/billing/invoices/*`, `/admin/billing/payments/:orderId/invoice`).

A hotel that changes its GSTIN gets it on the next invoice; issued invoices stay as they were (a GST rule).

## Auto-renew

A Razorpay **subscription** (a card or UPI AutoPay mandate) for the renewal price (cycle discount,
GST, no offer, no credit), first charged at the current end date. The hotel turns it on after
paying, or later in Settings → Subscription, and authorises it once in Razorpay's window.
Razorpay's authorisation window takes a small **refundable** amount (such as ₹5) to check the card or UPI; that is not a plan payment, and the dashboard says so before opening it (the window never opens by itself after paying). Razorpay charges each period and sends `subscription.charged`; we record the payment
(`kind: auto_renew`) and add the period. Turning it off cancels it at Razorpay.

The amount is fixed when the mandate is set up. After a price change, existing mandates keep
their amount until the hotel turns auto-renew off and on again.

Needs **Subscriptions enabled** on the Razorpay account and the webhook below.

## Routes

Hotel (dashboard token; old nexon tokens work):

| Route | What it does |
|---|---|
| `GET /api/v1/billing/catalogue` | public: what the website shows |
| `GET /api/v1/billing/account` | phase, plan, current terms, apps on, limits, plans it can buy, last 25 payments |
| `POST /api/v1/billing/quote` | price a choice |
| `POST /api/v1/billing/checkout` | Razorpay order for the server's price (owner only) |
| `POST /api/v1/billing/checkout/confirm` | Razorpay's handler result → verify → apply |
| `POST /api/v1/billing/auto-renew` `{ enabled }` | on: a mandate to authorise; off: cancel |
| `POST /api/v1/billing/auto-renew/confirm` | Razorpay's result after authorising |
| `GET /api/v1/billing/invoices/:id/pdf` | download one of the hotel's invoices |
| `GET` / `PUT /api/v1/billing/details` | the name, GSTIN and address on its invoices (saving: owner only) |
| `POST /api/v1/billing/webhooks/razorpay` | Razorpay → us, signed |

Staff: `/api/v1/admin/billing/*`, see `../admin/README.md` (permissions `billing.view`, `billing.manage`).

## Setup

| Env | Where |
|---|---|
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay → Account & Settings → API keys (`rzp_test_…` to test) |
| `RAZORPAY_WEBHOOK_SECRET` | the secret you type when adding the webhook |

Webhook URL: `<PUBLIC_URL>/api/v1/billing/webhooks/razorpay`. Events: `payment.captured`,
`payment.failed`, `order.paid`, `subscription.authenticated`, `subscription.activated`,
`subscription.charged`, `subscription.halted`, `subscription.paused`, `subscription.resumed`,
`subscription.cancelled`, `subscription.completed`.

`CORS_ORIGINS` must list the dashboard's and the website's origins.

Step-by-step testing: `docs/BILLING-TESTING.md`.

## Shared with gian

gian's old `/api/v1/subscription/create-order` and `/verify-payment` still exist and write the
same `payments` collection. Nothing calls them after this ships; they can be retired.
gian's `/subscription/my` reads the same subscription document, so the lock screen and the menu
follow a payment made here.

## Not built yet

- (Renewal reminders: built 2026-11-11 in `modules/renewal-reminders`, email + WhatsApp.)
- Credit notes for refunds (refunds themselves are done in Razorpay's dashboard).
- Refunds (done in Razorpay's dashboard by hand).
- Enforcing team-member and property limits (shown on the plans and subscription pages).

## Zoho Books (added 2026-11-11)

A second way to pay, for the team that already invoices in Zoho Books. Razorpay stays the default; nothing changes until a super admin flips the switch.

**Switch** (`zoho_connection` `_id: "payment_setup"`, admin `PUT /admin/zoho/provider`): `razorpay` (default) or `zoho`. With `zoho`, `POST /billing/checkout` answers `status: "invoice"`: a Zoho invoice made from the same server quote (lines for the whole period, the cycle discount + offer + credit as one discount before tax, the GST tax chosen in the console), marked sent, with its payment page in `invoiceUrl`. Auto-renew can't be turned on meanwhile; existing Razorpay mandates keep charging. If Zoho isn't configured on a server, checkout ignores the saved switch and stays on Razorpay. Disconnecting while on Zoho puts the switch back on Razorpay.

**Getting paid:** our order id (`zinv_…`) is the invoice's reference number and is stored in `zoho_invoices`. Zoho's workflow webhook (`POST /billing/webhooks/zoho?token=ZOHO_WEBHOOK_TOKEN`, body `{"invoice_id": "..."}`) and a check every 30 minutes (`ZohoPoller`, paid invoices most recently changed first) read the invoice back from Zoho's API, never trusting the body, and call the same `CheckoutService.applyPaid` as Razorpay: once only. We don't issue our own GST invoice for a Zoho payment; Zoho's is the invoice.

**Invoices the team makes in Zoho Books** land in `zoho_invoices` with `source: "zoho"`. The client comes from `zoho_customer_links` (one Zoho customer ↔ one ndid, linked in the console with name/email suggestions). Staff confirm the plan and months (prefilled from the current plan and the amount); `ZohoSyncService.apply` records a payment (`zoho_<invoiceId>`, method `zoho`) and runs `PeriodActivator`: same plan = after the current end, another plan = from today. An invoice that isn't for a plan can be set aside.

**Staff invoices:** `POST /admin/zoho/clients/:ndid/invoice` makes a Zoho invoice for a client at dashboard prices whichever way the switch is, and Zoho can email it.

**Connection:** one OAuth connection for Eazotel's organisation (`ZohoConnectionService`): a one-time `state` in `zoho_oauth_states` (10 minutes, TTL index), the refresh token AES-256-GCM encrypted with `ZOHO_TOKEN_KEY` (`TokenCipher`), access tokens refreshed when they expire. Env: `ZOHO_CLIENT_ID`, `ZOHO_CLIENT_SECRET`, `ZOHO_ACCOUNTS_URL`, `ZOHO_API_URL` (India data centre by default), `ZOHO_TOKEN_KEY`, `ZOHO_WEBHOOK_TOKEN`. Redirect URI: `<PUBLIC_URL>/api/v1/billing/zoho/callback`. Client: `src/integrations/zoho/zoho-books.client.ts` (fetch + zod, no SDK). Tests: `__tests__/zoho.test.ts` over `FakeZohoBooks`.

## Zoho Books dashboard (added 2026-12-22)

The admin console's Billing → Zoho Books tabs (Overview, Invoices, Payments, Calculator) read a **local copy** of Zoho Books, because Zoho has no reports API and allows about 100 calls a minute and 1,000–10,000 a day (by Zoho plan).

- **Copy** (`ZohoBooksService`, `zoho_books_invoices`, `zoho_books_payments`, state in `zoho_connection` `_id: "books_mirror"`): the 30-minute `ZohoPoller` tick reads what changed (invoices newest change first, payments newest date first, stopping at the first page with nothing new, at most 5 pages), and everything once a day (at most 100 pages of 200 each). A complete full read deletes rows that are gone from Zoho. One run at a time across servers (a lease with a heartbeat; a run quiet for 5 minutes is taken over), pages 0.7 s apart, a stop on Zoho's "too many calls" (kept as `lastError`, the next tick continues). Staff's Refresh runs in the background; a manual full read at most every 15 minutes.
- **Figures** (`ZohoBooksAnalytics`, pure): invoiced (sent invoices in the range; drafts and void left out), collected (payments in the range), outstanding / overdue / aging as of today ("overdue" is worked out from the due date, not Zoho's last word), GST worked out at the billing GST rate (Zoho's list has no tax split), 12 months, top customers, payment methods.
- **Actions** (billing.manage, logged): payment reminder (Zoho's own email to the customer's contacts, once per invoice per 12 hours, claimed atomically), mark sent, void (nothing paid yet), write off, record a payment (at most the balance, not in the future; a plan invoice that becomes paid renews the plan through `ZohoSyncService.syncInvoice`). Each action reads the invoice from Zoho first, refuses a second click on the same invoice while one is in flight, and updates the copy from Zoho's answer. Zoho's refusals come back as `ZOHO_REJECTED` with Zoho's message.
- **Calculator**: `POST /admin/zoho/books/quote` is `CheckoutService.quote` for a client, or for a new hotel. Nothing is saved.
- Scoped staff (assigned properties) see only Zoho customers linked to their clients.
- Routes: `/api/v1/admin/zoho/books/*` (admin module, `AdminZohoBooksService`). Tests: `__tests__/zoho-books.test.ts`.
- Credit notes, recurring invoices and expenses: see below.

## Zoho credit notes, recurring invoices, expenses (added 2026-12-22)

Three more Billing → Zoho Books tabs, built the same way as the invoices copy.

- **Copy** (`ZohoBooksExtrasService`; `zoho_books_credit_notes`, `zoho_books_recurring`, `zoho_books_expenses`; state in `zoho_connection` `_id: "books_extras"`, one `{lastReadAt, lastError, rows}` per section): each is a section added to `ZohoBooksService` (`addSection`), so it is read in the same 30-minute / daily run, under the same lease and pacing. A section that fails is noted on that section (shown on its tab) and the run goes on; only Zoho's "too many calls" stops the run.
- **Credit notes**: list with filters (open, closed, draft, void), totals. Make one (lines in rupees, optional GST), optionally applied straight away to an invoice (at most what is due; "Make a credit note" on an invoice opens it prefilled). Apply to an invoice of the same customer (at most the credit left and the amount due; the invoice is then re-read, and a plan invoice that becomes paid renews the plan). Refund (from a bank/cash account, not in the future). Void (only if nothing was used).
- **Recurring invoices**: list, average-month amount, what goes out in the next 30 days, the next 5. Stop (with a reason) and resume. New profiles are still made in Zoho itself.
- **Expenses**: list, summary with categories (top 8 + Other) and 12 months of received vs spent. Add (category from the chart of accounts, paid from a bank/cash/card account, optional GST, not in the future) and delete (not if already invoiced). Company-wide only: scoped staff get `403 COMPANY_WIDE_ONLY`.
- Scoped staff see credit notes and recurring invoices of their clients' Zoho customers only; someone else's gives 404.
- Routes (admin module, `AdminZohoBooksExtrasService`, `/api/v1/admin/zoho/books/*`): `GET extras/status`, `GET|POST credit-notes`, `POST credit-notes/:id/apply|refunds|void`, `GET refund-accounts`, `GET recurring`, `POST recurring/:id/stop|resume`, `GET expenses`, `GET expenses/summary`, `GET expenses/options`, `POST expenses`, `POST expenses/:id/delete`. Lists need billing.view, actions billing.manage; every action is logged (`zoho.credit_note_*`, `zoho.recurring_*`, `zoho.expense_*`).
- Tests: `__tests__/zoho-books-extras.test.ts`, `admin/__tests__/admin-zoho.http.test.ts`.
- **Check on live after deploy** (field names not confirmed from Zoho's docs; the readers accept either form): credit-note list keys, recurring list key and id (`recurrence_id` / `recurring_invoice_id`), expense `paid_through_account_name` / `vendor_name`, the refund and apply bodies, and whether making a credit note needs an `account_id`.

## AI credit recharges

Hotels buy AI credits the same way they buy plans (`services/ai-credit-checkout.service.ts`):

1. `GET /api/v1/billing/ai-credits`: active packages from gian's `aicreditpackages` (set in the admin console, AI credits → Packages). The price there is **before GST**. The answer adds GST from `billing_settings.gstPercent` and gives `pricePaise`, `gstPaise` and `totalPaise`.
2. `POST /api/v1/billing/ai-credits/checkout` `{ packageId, expectedTotalPaise }` creates a Razorpay order and a `payments` row with `kind: "ai_credits"` and `aiCredits` (package, credits, taxable, GST, total). Only owners, account admins and staff can do this, as with plans.
3. `POST /api/v1/billing/ai-credits/confirm` (Razorpay's handler result), or the `payment.captured` / `order.paid` webhook on `/billing/webhooks/razorpay`, claims the order. It then adds the credits through the ai-credits module (`WalletLedgerRepository.purchase`: wallet `$inc` and a `purchase` ledger row keyed `purchase:<orderId>`, in one transaction, the same key gian uses). Then it issues the GST invoice and emails the receipt with the PDF.

AI credit payments are skipped by `hasPaid` / `lastSuccessful`, so they never count as a plan payment (first-purchase offers, credit for unused time). The plan `/checkout/confirm` refuses them. gian's old `/api/v1/ai-credits/recharge` is left as it is. The dashboard no longer calls it.
