# Server safety: read this before changing anything

Every new feature and every fix in this backend must follow these rules (the same file is in gian and gian-new: change both). They come from real
incidents. On 2026-11-18 two email campaigns ran at the same time through one hotel's mailbox
(One.com): the server fired emails in parallel with no pacing, the mail provider answered
"451 Too many mails within the last 5 minutes", and 8,199 of ~10,000 recipients failed. Only
18 were real bad addresses. The team then added pacing, pause-and-resume and run heartbeats
(see "What the email fix taught us" below).

If you are an AI agent (Claude Code, ChatGPT/Codex, Cursor …): read this whole file first, and
say in your answer which of these rules your change touches.

## 1. Never send or call in an unbounded burst

- No `Promise.all(list.map(send))` over a list that can grow (recipients, hotels, leads, pages).
  Work in small batches with a pause, or with a fixed concurrency (`mapLimit`-style), and know
  the number: "20 at a time, 1 s apart".
- Every outside service has a limit. Find it and stay under it:
  - hotel mailboxes: about 25 emails / 5 min on One.com, ~500/day on Gmail (MailboxThrottle);
  - Amazon SES: the account's max send rate (emails per second) and daily quota;
  - Meta Graph / Marketing API: rate-limited per app and per ad account (error codes 4, 17, 32,
    613, 80000-80004); WhatsApp Cloud API: per-number messaging tier;
  - Google APIs, OpenAI: per-minute quotas.
- When the provider says "slow down" (SMTP 421/451, HTTP 429, Meta rate-limit codes), stop or
  wait. Never retry at once in a loop. Keep what is left as pending and resume later.

## 2. One job, one runner

- Anything that sends (campaigns, reports, reminders, broadcasts) must be claimed before it
  runs, with an atomic database update or a unique index, so two servers, two clicks or a
  restart can never send it twice.
- Long runs keep a heartbeat (`updatedAt` every minute) so a crashed run can be told apart
  from a slow one, and taken again safely.
- Buttons that send ("Send", "Send now", "Retry") need a server-side guard as well as a
  disabled button: an in-flight set and a cooldown.

## 3. Bound everything you hold in memory

- Paginate database reads (`.limit()`), never load a whole collection.
- Cap what you keep: list sizes in snapshots, file sizes, attachment totals.
- Don't log whole documents (campaign HTML, Graph answers) on every loop: log ids and counts.
- Every HTTP call to an outside service has a timeout (axios `timeout`), and every long job has
  an overall time limit.

## 4. Work that takes long does not run inside a request

- A request answers fast (under a few seconds). Long work runs in the background (BullMQ
  worker, or a claimed job with a heartbeat), and the page polls or listens for the result.
- Limit how many heavy jobs run at once per process (the Meta report: 2 builds), and refuse
  the rest with HTTP 429 and a clear message, rather than queueing them in memory.
- Per-client daily limits on anything expensive (the Meta report: 20 per property per day).

## 5. Schedules (cron) are safe to repeat

- Production only (`isProductionServer()`), with an env switch to turn it off.
- Skip if the previous tick is still running.
- Idempotent: a tick that runs twice, or after a restart, sends nothing twice.
- Pace between clients (a few seconds), and stop for the day on a provider rate limit.
- Respect the owner rules: an ended / paused subscription gets no notifications
  (`clientServices.isServing`).

## 6. Fail one client, not the server

- One client's error must not stop the others: try/catch per client in loops, record the
  failure on that client's row.
- An optional package or service that is missing must not crash startup: load it when first
  used (example: `pdfkit` in services/metaReport/metaReportPdf.ts).
- Never `throw` from a timer or event handler without a catch: an unhandled rejection can
  stop the process.

## 7. Before you say "done"

- [ ] What is the biggest number of items this code can loop over? Is it batched and paced?
- [ ] What does the outside service allow per second / minute / day? Are we under it?
- [ ] What happens on a double click, two servers, a restart in the middle?
- [ ] What happens when the provider says "too many" or times out?
- [ ] Is anything held in memory without a cap?
- [ ] Tests for the limits (see tests/metaReport/limits.test.ts).

## What the email fix taught us (2026-11-17 to 11-23)

Built by the team in gian:

- `services/senderMailbox/mailboxThrottle.ts` (MailboxThrottle): one sliding window per
  mailbox, shared by all campaigns, with each provider's limit (One.com 24 / 5 min). A 451
  holds the mailbox off for 5 min 15 s; four in a row pause the campaign with the rest kept
  pending (`CampaignDelivery.endsRun`).
- `services/senderMailbox/sentFolderCopier.ts`: Sent-folder copies share one IMAP login, at
  most 50 queued per mailbox, a 10-minute pause after 3 failed connections, and a stop at 85%
  mailbox quota. A Sent copy can never slow or stop sending.
- `services/campaignDelivery/campaignRun.ts` and `dispatchCampaignEmails`: a heartbeat every
  minute, Stop / Start that really stop (pending recipients are "held"), and a claim on the
  campaign so it never runs twice.
- `services/emailQuota/*`: every mail server reply is recorded for 7 days, so limits come from
  real answers, not guesses.

Copy these patterns for any new sending feature.
