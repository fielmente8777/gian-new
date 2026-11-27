import { randomUUID } from "node:crypto";

import type { Mailer } from "../../../integrations/mail/mailer.js";
import { WhatsappError, type WhatsappSender } from "../../../integrations/whatsapp/whatsapp-cloud.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { TradeDirectoryConfig } from "../config/trade-directory.config.js";
import type { CampaignWork, OutreachRepository } from "../repositories/outreach.repository.js";
import type { PartnerRepository, Recipient } from "../repositories/partner.repository.js";
import type { OptOutLinks } from "./opt-out-links.js";
import { OutreachDesign } from "./outreach-design.js";
import type { WhatsappWallet } from "./whatsapp-wallet.js";
import { OutreachService, type HotelLookup, type OutreachCredits } from "./outreach.service.js";

const TICK_MS = 30_000;
/** one tick sends for at most this long, then lets the next tick (maybe another campaign) run */
const SLICE_MS = 4 * 60_000;
const HEARTBEAT_MS = 60_000;
/** a provider "slow down" pauses the campaign this long */
const BACKOFF_MS = 30 * 60_000;
/** this many failures in a row pauses the campaign too (something is wrong with the sender) */
const MAX_FAILS_IN_A_ROW = 15;
const RECIPIENT_BATCH = 50;

// Meta rate-limit codes (SERVER-SAFETY §1) and SMTP "try later" codes
const META_SLOW_DOWN = new Set([4, 17, 32, 613, 80007, 130429, 131048, 131056]);
const SMTP_SLOW_DOWN = new Set([421, 450, 451, 452, 454]);

class SlowDown extends Error {}

/**
 * Sends queued campaigns in the background, one at a time per server (SERVER-SAFETY):
 *   - claimed with a token, heartbeat every minute, retaken only after 3 minutes of silence;
 *   - every partner claimed in trade_outreach_log before sending, so a restart never sends twice;
 *   - paced per channel (TRADE_OUTREACH_*_PER_MINUTE), and each partner capped per week across
 *     all hotels (TRADE_OUTREACH_WEEKLY_CAP);
 *   - a provider "slow down" pauses the campaign for 30 minutes instead of retrying at once;
 *   - failures and skips are refunded when the campaign ends.
 */
export class OutreachRunner {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly campaigns: OutreachRepository,
    private readonly partners: PartnerRepository,
    private readonly config: TradeDirectoryConfig,
    private readonly deps: {
      mailer: Mailer;
      whatsapp: WhatsappSender | null;
      optOut: OptOutLinks | null;
      credits: OutreachCredits | null;
      wallet: WhatsappWallet | null;
      hotels: HotelLookup;
      logger: Logger;
    },
    private readonly now: () => Date = () => new Date(),
    private readonly sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  start(): void {
    if (this.timer || !this.config.TRADE_OUTREACH_SENDING) return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One slice of work; never two at once, never throws. */
  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const token = randomUUID();
      const campaign = await this.campaigns.claimNext(token, this.now());
      if (campaign) await this.run(campaign, token);
    } catch (err) {
      this.deps.logger.error({ err }, "trade outreach tick failed");
    } finally {
      this.running = false;
    }
  }

  private async run(c: CampaignWork, token: string): Promise<void> {
    const started = Date.now();
    const gap = 60_000 / (c.channel === "email" ? this.config.TRADE_OUTREACH_EMAILS_PER_MINUTE : this.config.TRADE_OUTREACH_WHATSAPP_PER_MINUTE);
    const hotel = await this.deps.hotels(c.ndid);
    const hotelName = hotel.hotelName ?? "our hotel";
    let cursor = c.cursor;
    let failsInRow = 0;
    let lastBeat = Date.now();
    const delta = { sent: 0, failed: 0, skipped: 0 };
    const flush = async () => {
      const ok = await this.campaigns.progress(c.id, token, { cursor, ...delta }, this.now());
      delta.sent = delta.failed = delta.skipped = 0;
      lastBeat = Date.now();
      return ok;
    };

    while (cursor < c.partnerIds.length) {
      const ids = c.partnerIds.slice(cursor, cursor + RECIPIENT_BATCH);
      const byId = new Map((await this.partners.recipients(ids)).map((r) => [r.id, r]));
      for (const id of ids) {
        cursor++;
        const r = byId.get(id);
        const fresh = await this.campaigns.claimRecipient(c.id, id, c.ndid, c.channel, this.now());
        if (!fresh) continue; // handled by an earlier run
        if (!r || !OutreachService.canReach(r, c.channel) || !(await this.partners.takeContactSlot(id, c.channel, this.config.TRADE_OUTREACH_WEEKLY_CAP, this.now()))) {
          delta.skipped++;
          await this.campaigns.markRecipient(c.id, id, "skipped", r ? "weekly cap or opted out" : "contact deleted");
          continue;
        }
        try {
          await this.send(c, r, hotelName, hotel.email);
          delta.sent++;
          failsInRow = 0;
          await this.campaigns.markRecipient(c.id, id, "sent", null);
        } catch (err) {
          const message = err instanceof Error ? err.message.slice(0, 200) : "send failed";
          await this.campaigns.markRecipient(c.id, id, "failed", message);
          if (err instanceof SlowDown) {
            // this partner was not reached: count as failed (refunded at the end), resume later
            delta.failed++;
            await flush();
            await this.campaigns.pause(c.id, token, new Date(this.now().getTime() + BACKOFF_MS), message);
            this.deps.logger.warn({ campaignId: c.id }, "trade outreach paused: provider asked to slow down");
            return;
          }
          delta.failed++;
          if (++failsInRow >= MAX_FAILS_IN_A_ROW) {
            await flush();
            await this.campaigns.pause(c.id, token, new Date(this.now().getTime() + BACKOFF_MS), `Many failures in a row: ${message}`);
            return;
          }
        }
        if (Date.now() - lastBeat >= HEARTBEAT_MS && !(await flush())) return; // cancelled
        if (Date.now() - started >= SLICE_MS) {
          if (await flush()) await this.campaigns.release(c.id, token);
          return;
        }
        await this.sleep(gap);
      }
      if (!(await flush())) return;
    }

    const done = await this.campaigns.get(c.id);
    const unsent = done ? done.failed + done.skipped : 0;
    const refund = unsent * c.creditsPerMessage;
    const rupees = Math.round(unsent * c.rupeesPerMessage * 100) / 100;
    if (refund > 0 && this.deps.credits)
      await this.deps.credits
        .refund(c.ndid, refund, `trade-outreach:${c.id}:refund`, "Trade Directory messages not delivered")
        .catch((err) => this.deps.logger.error({ err, campaignId: c.id }, "trade outreach refund failed"));
    if (rupees > 0 && this.deps.wallet && c.hid) {
      await this.deps.wallet
        .refund(c.ndid, c.hid, rupees, `trade-outreach:${c.id}:refund`, "Trade Directory WhatsApp not delivered")
        .catch((err) => this.deps.logger.error({ err, campaignId: c.id }, "trade outreach wallet refund failed"));
      await this.campaigns.addRefund(c.id, 0, rupees);
    }
    await this.campaigns.finish(c.id, token, "done", refund, null, this.now());
  }

  private async send(c: CampaignWork, r: Recipient, hotelName: string, replyTo: string | null): Promise<void> {
    if (c.channel === "email") {
      const stopUrl = this.deps.optOut!.url(r.id);
      const footer = `\n\n—\nSent by ${hotelName} through Eazotel. Don't want these emails? ${stopUrl}`;
      const html = c.html ? OutreachDesign.personalise(c.html, r, hotelName, stopUrl) : null;
      const text = c.message ? OutreachService.fill(c.message, r, hotelName) : html ? OutreachDesign.toText(html) : "";
      try {
        await this.deps.mailer.send({
          to: r.emails[0]!,
          subject: OutreachService.fill(c.subject ?? `A note from ${hotelName}`, r, hotelName).slice(0, 200),
          text: text + footer,
          ...(html ? { html } : {}),
          ...(replyTo ? { replyTo } : {}),
          fromName: `${hotelName} via Eazotel`,
        });
      } catch (err) {
        const code = Number((err as { responseCode?: number }).responseCode);
        if (SMTP_SLOW_DOWN.has(code)) throw new SlowDown(`Mail server asked to slow down (${code})`);
        throw err;
      }
      return;
    }
    if (c.channel === "whatsapp") {
      const template = OutreachRunner.templateLanguage(this.config.TRADE_WHATSAPP_TEMPLATES, c.template!);
      const to = r.phones[0]!.replace(/\D/g, "");
      try {
        await this.deps.whatsapp!.sendTemplate({
          to: to.length === 10 ? `91${to}` : to,
          template: c.template!,
          language: template,
          params: [r.person ?? r.company ?? "there", hotelName],
        });
      } catch (err) {
        if (err instanceof WhatsappError && (err.status === 429 || META_SLOW_DOWN.has(err.metaCode ?? -1)))
          throw new SlowDown(`WhatsApp asked to slow down (${err.metaCode ?? err.status})`);
        throw err;
      }
      return;
    }
    throw new Error("Calls are not available yet");
  }

  private static templateLanguage(raw: string, name: string): string {
    const match = raw.split(",").map((t) => t.trim().split(":")).find(([n]) => n?.trim() === name);
    return match?.[1]?.trim() || "en";
  }
}
