import { randomUUID } from "node:crypto";

import type { Mailer } from "../../../integrations/mail/mailer.js";
import { WhatsappCloudClient, type WhatsappSender } from "../../../integrations/whatsapp/whatsapp-cloud.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type {
  AlertRecipients,
  PoolAlertKind,
  PoolStateStore,
  SentAlert,
  TopUpStore,
  TrackedCostStore,
} from "../types/ai-credits.types.js";
import { BadRequestError, ConflictError } from "../../../shared/errors/http-errors.js";
import type { AiPoolService, PoolOverview } from "./ai-pool.service.js";

export class WhatsappNotConfiguredError extends ConflictError {
  constructor() {
    super("WhatsApp alerts are not set up: set GIAN_INTERNAL_URL and GIAN_INTERNAL_TOKEN (they are sent through gian)", {
      code: "WHATSAPP_NOT_CONFIGURED",
    });
  }
}

export class BadPhoneError extends BadRequestError {
  constructor() {
    super("Use a phone number with its country code, e.g. +91 98765 43210", { code: "BAD_PHONE" });
  }
}

/** one message a day at most (owner, 2026-12-21) */
const ONCE_A_DAY_MS = 24 * 60 * 60_000;
/** only one server sends at a time; a crashed one frees the lock after this */
const LOCK_MS = 5 * 60_000;
const LOCK = "pool-alerts";

/** Where the alerts go besides the super admins and the addresses saved in the console. */
export interface PoolAlertChannels {
  /** always emailed (Eazotel support) */
  alwaysEmail: string[];
  /** Eazotel's own WhatsApp number; null = no WhatsApp alerts (number or token not set) */
  whatsapp: WhatsappSender | null;
}

/**
 * Tells Eazotel when the OpenAI account needs money:
 *   - out_of_credit  OpenAI refused calls with credit_balance_exhausted in the last 2 hours
 *                    (the AI replies have stopped)
 *   - low_pool       the recorded balance is below `lowPoolUsd`
 *   - low_runway     it lasts fewer than `lowRunwayDays` at the last 7 days' spend
 *
 * How often: ONE message a day, whatever is wrong, and `alertMaxReminders` (3) messages for the
 * same problem; then silence until OpenAI has credit again:
 *   - low balance: a top-up or balance was recorded after the last message
 *   - out of credit: OpenAI answered a call after the last message (it was recharged, and ran out again)
 * The one exception to "one a day": running OUT is told at once, even if "low" went out that day.
 *
 * By email to Eazotel support, every active super admin and the console's extra addresses, and by
 * WhatsApp (an approved template, from Eazotel's own number) to the console's alert numbers.
 */
export class PoolAlertService {
  constructor(
    private readonly pool: Pick<AiPoolService, "overview">,
    private readonly state: Pick<PoolStateStore, "lastAlert" | "markAlert" | "acquireLock" | "releaseLock">,
    private readonly topUps: Pick<TopUpStore, "list">,
    private readonly tracked: Pick<TrackedCostStore, "answeredSince">,
    private readonly recipients: AlertRecipients,
    private readonly mailer: Mailer,
    private readonly logger: Logger,
    private readonly consoleUrl: string | null,
    private readonly channels: PoolAlertChannels = { alwaysEmail: [], whatsapp: null },
  ) {}

  /** Sends what is due; returns the conditions that were sent. */
  async check(now: Date): Promise<PoolAlertKind[]> {
    // the cost sync, the 15-minute check, the console button and a second server can meet here
    const owner = randomUUID();
    if (!(await this.state.acquireLock(LOCK, owner, new Date(now.getTime() + LOCK_MS), now))) return [];
    try {
      return await this.send(now);
    } finally {
      await this.state.releaseLock(LOCK, owner);
    }
  }

  /** The problems to tell now, each with which reminder this is (1 = first). See the class comment. */
  private async due(overview: PoolOverview, now: Date): Promise<Map<PoolAlertKind, number>> {
    const due = new Map<PoolAlertKind, number>();
    if (overview.alerts.length === 0) return due;
    const [out, pool, runway] = await Promise.all([
      this.state.lastAlert("out_of_credit"),
      this.state.lastAlert("low_pool"),
      this.state.lastAlert("low_runway"),
    ]);
    // "below $25" and "lasts fewer than 5 days" are one problem (low balance): one shared count
    const low = [pool, runway].filter((s) => s !== null).sort((a, b) => b.at.getTime() - a.at.getTime())[0] ?? null;
    const today = (at: Date) => now.getTime() - at.getTime() < ONCE_A_DAY_MS;

    const max = overview.settings.alertMaxReminders;
    for (const kind of overview.alerts) {
      const last: SentAlert | null = kind === "out_of_credit" ? out : low;
      if (last && today(last.at)) continue;
      const count = last && !(await this.solvedSince(kind, last.at)) ? last.count : 0;
      if (count < max) due.set(kind, count + 1);
    }
    // another message already went out today: only the first "it has run out" may follow it
    if ([out, low].some((s) => s !== null && today(s.at))) {
      return new Map([...due].filter(([kind, nth]) => kind === "out_of_credit" && nth === 1));
    }
    return due;
  }

  /** Whether the problem told at `at` was solved since, so the one we see now is a new one. */
  private async solvedSince(kind: PoolAlertKind, at: Date): Promise<boolean> {
    if (kind === "out_of_credit") return this.tracked.answeredSince(at);
    return (await this.topUps.list()).some((t) => t.createdAt > at);
  }

  private async send(now: Date): Promise<PoolAlertKind[]> {
    const overview = await this.pool.overview(now);
    const reminders = await this.due(overview, now);
    const due = [...reminders.keys()];
    if (due.length === 0) return [];
    const reminder = { nth: Math.max(...reminders.values()), max: overview.settings.alertMaxReminders };

    const emails = [
      ...new Set(
        [...this.channels.alwaysEmail, ...(await this.recipients()), ...overview.settings.alertEmails].map((e) =>
          e.trim().toLowerCase(),
        ),
      ),
    ].filter(Boolean);
    const phones = [
      ...new Set(
        overview.settings.alertWhatsappNumbers
          .map((n) => WhatsappCloudClient.normalisePhone(n))
          .filter((n): n is string => n !== null),
      ),
    ];

    const message = PoolAlertService.compose(due, overview, this.consoleUrl, reminder);
    let sent = 0;
    for (const address of emails) {
      try {
        await this.mailer.send({ to: address, ...message });
        sent += 1;
      } catch (err) {
        this.logger.error({ err, to: address }, "could not email the OpenAI alert");
      }
    }
    if (this.channels.whatsapp && phones.length) {
      const { name, language } = overview.settings.alertWhatsappTemplate;
      const params = PoolAlertService.whatsappParams(due, overview, reminder);
      for (const to of phones) {
        try {
          await this.channels.whatsapp.sendTemplate({ to, template: name, language, params });
          sent += 1;
        } catch (err) {
          this.logger.error({ err, to, template: name }, "could not send the OpenAI alert on WhatsApp");
        }
      }
    } else if (phones.length) {
      this.logger.warn("OpenAI alert numbers are set but Eazotel's WhatsApp number is not configured");
    }

    if (sent === 0) {
      this.logger.warn({ alerts: due }, "OpenAI needs money but no alert could be sent");
      return [];
    }
    for (const [kind, count] of reminders) await this.state.markAlert(kind, { at: now, count });
    this.logger.warn({ alerts: due, remainingUsd: overview.openai.remainingUsd, sent }, "OpenAI alert sent");
    return due;
  }

  /**
   * A test of the WhatsApp alert to one number, now, whatever is due: it says what the OpenAI
   * account looks like at this moment (out of credit, low, or fine). Marks nothing as sent.
   * Returns Meta's message id; Meta's refusal (e.g. the template not approved yet) is thrown.
   */
  async sendTest(to: string, now: Date): Promise<{ to: string; messageId: string; params: string[] }> {
    if (!this.channels.whatsapp) throw new WhatsappNotConfiguredError();
    const phone = WhatsappCloudClient.normalisePhone(to);
    if (!phone) throw new BadPhoneError();
    const overview = await this.pool.overview(now);
    const kinds: PoolAlertKind[] = overview.alerts.length ? overview.alerts : ["low_pool"];
    const params = PoolAlertService.whatsappParams(kinds, overview);
    const { name, language } = overview.settings.alertWhatsappTemplate;
    const messageId = await this.channels.whatsapp.sendTemplate({ to: phone, template: name, language, params });
    this.logger.info({ to: phone, template: name }, "OpenAI alert test sent on WhatsApp");
    return { to: phone, messageId, params };
  }

  /** Where the OpenAI account is recharged. */
  static readonly RECHARGE_URL = "https://platform.openai.com/settings/organization/billing/overview";

  /**
   * The 2 values of the approved template "openai_balance_low" (an OpenAI-only message; Meta files
   * it as Marketing, which it does for every internal alert): {{1}} what happened, {{2}} what to do.
   * "Eazotel system alert: {{1}}. What to do: {{2}}. This is an automatic message from Eazotel."
   */
  static whatsappParams(kinds: PoolAlertKind[], o: PoolOverview, reminder?: { nth: number; max: number }): [string, string] {
    const usd = (n: number | null) => (n === null ? "unknown" : `$${Math.max(0, n).toFixed(2)}`);
    const what = kinds.includes("out_of_credit")
      ? `OpenAI has run out of credit: ${o.openai.outOfCredit?.calls ?? 0} AI replies failed in the last 2 hours`
      : `OpenAI balance is low: about ${usd(o.openai.remainingUsd)} left` +
        (o.openai.runwayDays === null ? "" : `, ${o.openai.runwayDays} days at the current spend`);
    const which = reminder && reminder.max > 1 ? ` (message ${reminder.nth} of ${reminder.max})` : "";
    return [`${what}${which}`, `Please recharge the OpenAI account (${PoolAlertService.RECHARGE_URL}) and record it in the admin console`];
  }

  static compose(kinds: PoolAlertKind[], o: PoolOverview, consoleUrl: string | null, reminder: { nth: number; max: number }) {
    const usd = (n: number | null) => (n === null ? "unknown" : `$${n.toFixed(2)}`);
    const out = kinds.includes("out_of_credit");
    const lines = [
      out
        ? "The company OpenAI account has run out of credit. AI replies are failing right now."
        : "The company OpenAI account is running low.",
      "",
      ...(o.openai.outOfCredit
        ? [
            `Calls refused for want of credit (last 2 hours): ${o.openai.outOfCredit.calls}`,
            `Features affected: ${o.openai.outOfCredit.services.join(", ")}`,
            `Last refusal: ${o.openai.outOfCredit.lastAt.toISOString()}`,
            "",
          ]
        : []),
      `Remaining (recorded balance and top-ups minus spend): ${usd(o.openai.remainingUsd)}`,
      `Average daily spend, last 7 days: ${usd(o.openai.avgDailyUsd)}`,
      `Runway: ${o.openai.runwayDays === null ? "unknown" : `${o.openai.runwayDays} days`}`,
      `Unused client credits would cost: ${usd(o.coverage.liabilityUsd)}`,
      "",
      ...kinds.flatMap((k) =>
        k === "low_pool"
          ? [`- Below the $${o.settings.lowPoolUsd} alert level.`]
          : k === "low_runway"
            ? [`- Lasts fewer than ${o.settings.lowRunwayDays} days.`]
            : [],
      ),
      "",
      "Please recharge: platform.openai.com > Settings > Billing. Then record the payment, or the balance",
      "OpenAI shows, in the admin console (AI credits > OpenAI).",
      ...(consoleUrl ? [`${consoleUrl.replace(/\/$/, "")}/ai-credits/openai`] : []),
      "",
      reminder.nth >= reminder.max
        ? `This is message ${reminder.nth} of ${reminder.max}, the last one about this until OpenAI has credit again.`
        : `Message ${reminder.nth} of ${reminder.max}, at most one a day.`,
    ];
    return {
      subject: out ? "OpenAI is out of credit: AI replies are failing" : "OpenAI balance is low: please recharge",
      text: lines.join("\n"),
    };
  }
}
