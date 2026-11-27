import type { Mailer } from "../../../integrations/mail/mailer.js";
import type { WhatsappSender } from "../../../integrations/whatsapp/whatsapp-cloud.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { parseTemplates, type TradeDirectoryConfig } from "../config/trade-directory.config.js";
import {
  ChannelNotReadyError,
  NoRecipientsError,
  OutreachBusyError,
  OutreachNotFoundError,
} from "../errors/trade-directory.errors.js";
import { OutreachRepository } from "../repositories/outreach.repository.js";
import type { PartnerRepository, PoolQuery, Recipient } from "../repositories/partner.repository.js";
import type { Channel, Creator, OutreachCampaign, OutreachOptions, PartnerFilter } from "../types/trade-directory.types.js";
import type { OptOutLinks } from "./opt-out-links.js";
import type { WhatsappWallet } from "./whatsapp-wallet.js";

/** The client's credit wallet (ai-credits). Absent, or a price of 0: outreach is free. */
export interface OutreachCredits {
  /** takes credits; throws NotEnoughCreditsError when the wallet can't cover it. Same key twice = once. */
  deduct(ndid: string, amount: number, key: string, reason: string): Promise<void>;
  refund(ndid: string, amount: number, key: string, reason: string): Promise<void>;
}

/** The hotel a campaign is sent for: its name in the message, its email for replies. */
export type HotelLookup = (ndid: string) => Promise<{ hotelName: string | null; email: string | null }>;

export const MAX_RECIPIENTS = 5_000;
const MAX_ACTIVE_CAMPAIGNS = 3;

export interface Selection {
  ids?: string[];
  filter?: PartnerFilter;
}

export interface CampaignDraft {
  channel: Channel;
  subject?: string | null;
  message?: string | null;
  /** email: an HTML design (from the email marketing compose window) */
  html?: string | null;
  template?: string | null;
  /** who it is for, shown in the outreach log ("Travel Agents, Yoga & Retreats") */
  audience?: string | null;
}

/**
 * Outreach to directory partners or the client's own contacts. Contacts never leave the server:
 * the client picks partners, the server sends. Credits are taken when the campaign is accepted
 * and the unsent part given back at the end.
 */
export class OutreachService {
  private readonly templates: { name: string; language: string }[];

  constructor(
    private readonly partners: PartnerRepository,
    private readonly campaigns: OutreachRepository,
    private readonly config: TradeDirectoryConfig,
    private readonly deps: {
      mailer: Mailer;
      whatsapp: WhatsappSender | null;
      optOut: OptOutLinks | null;
      credits: OutreachCredits | null;
      wallet: WhatsappWallet | null;
      logger: Logger;
    },
    private readonly now: () => Date = () => new Date(),
  ) {
    this.templates = parseTemplates(config.TRADE_WHATSAPP_TEMPLATES);
  }

  /** rupees per message from the property's WhatsApp wallet (WhatsApp only: Eazotel pays Meta) */
  rupees(channel: Channel): number {
    return channel === "whatsapp" && this.deps.wallet ? this.config.TRADE_OUTREACH_WHATSAPP_INR : 0;
  }

  price(channel: Channel): number {
    if (!this.deps.credits) return 0;
    return {
      email: this.config.TRADE_OUTREACH_CREDITS_EMAIL,
      whatsapp: this.config.TRADE_OUTREACH_CREDITS_WHATSAPP,
      call: this.config.TRADE_OUTREACH_CREDITS_CALL,
    }[channel];
  }

  /** Why a channel can't be used yet, or null when it can. */
  /**
   * Why a channel can't be used yet, or null when it can. Hotels read this, so it never names a
   * setting; the server log says what to set (TradeDirectoryModule, at start).
   */
  notReady(channel: Channel): string | null {
    if (!this.config.TRADE_OUTREACH_SENDING)
      return "Send to trade partners from Email marketing or WhatsApp marketing (Trade partners), with your own email and WhatsApp number.";
    if (channel === "email")
      return this.deps.optOut ? null : "Email to trade partners isn't switched on yet. Eazotel is setting it up; please try again later.";
    if (channel === "whatsapp") {
      if (!this.deps.whatsapp || !this.templates.length)
        return "WhatsApp to Eazotel's directory isn't switched on yet. Eazotel is setting it up; please try again later.";
      return null;
    }
    return "Calls through Eazotel are coming soon.";
  }

  options(): OutreachOptions {
    return {
      channels: (["email", "whatsapp", "call"] as const).map((channel) => {
        const reason = this.notReady(channel);
        return { channel, ready: reason === null, credits: this.price(channel), rupees: this.rupees(channel), reason };
      }),
      templates: this.templates,
      weeklyCap: this.config.TRADE_OUTREACH_WEEKLY_CAP,
    };
  }

  /** How many of the selection this channel reaches, and the cost, before anything is sent. */
  async preview(pool: PoolQuery, selection: Selection, channel: Channel, payer?: { ndid: string; hid?: string | null }) {
    const ids = await this.partners.resolveIds(pool, selection, MAX_RECIPIENTS);
    const reachable = await this.reachable(ids, channel);
    const perMessage = this.rupees(channel);
    const walletBalance =
      perMessage > 0 && payer?.hid && this.deps.wallet ? await this.deps.wallet.balance(payer.ndid, payer.hid) : null;
    return {
      selected: ids.length,
      reachable: reachable.length,
      credits: reachable.length * this.price(channel),
      rupees: Math.round(reachable.length * perMessage * 100) / 100,
      rupeesPerMessage: perMessage,
      /** null: no WhatsApp wallet for this property (or no rupee price) */
      walletBalance,
      capped: ids.length >= MAX_RECIPIENTS,
    };
  }

  async create(
    pool: PoolQuery,
    ndid: string,
    creator: Creator,
    selection: Selection,
    draft: CampaignDraft,
    hid: string | null = null,
  ): Promise<OutreachCampaign> {
    const reason = this.notReady(draft.channel);
    if (reason) throw new ChannelNotReadyError(reason);
    if (draft.channel === "whatsapp" && !this.templates.some((t) => t.name === draft.template))
      throw new ChannelNotReadyError("Pick one of the approved WhatsApp templates.");
    if ((await this.campaigns.activeCount(ndid)) >= MAX_ACTIVE_CAMPAIGNS) throw new OutreachBusyError();

    const ids = await this.partners.resolveIds(pool, selection, MAX_RECIPIENTS);
    const reachable = await this.reachable(ids, draft.channel);
    if (!reachable.length) throw new NoRecipientsError();

    const id = OutreachRepository.newId();
    const perMessage = this.price(draft.channel);
    const total = perMessage * reachable.length;
    const rupeesPerMessage = this.rupees(draft.channel);
    const rupees = Math.round(rupeesPerMessage * reachable.length * 100) / 100;
    if (rupees > 0 && !hid) throw new ChannelNotReadyError("Choose the property whose WhatsApp wallet pays for this.");
    // WhatsApp wallet first (the most likely to be short), then credits; undo the first if the second fails
    if (rupees > 0)
      await this.deps.wallet!.charge(ndid, hid!, rupees, `trade-outreach:${id}`, `Trade Directory WhatsApp to ${reachable.length}`);
    if (total > 0) {
      try {
        await this.deps.credits!.deduct(ndid, total, `trade-outreach:${id}`, `Trade Directory ${draft.channel} to ${reachable.length}`);
      } catch (err) {
        if (rupees > 0) await this.deps.wallet!.refund(ndid, hid!, rupees, `trade-outreach:${id}:undo`, "Credits short").catch(() => undefined);
        throw err;
      }
    }
    try {
      return await this.campaigns.create(
        {
          id,
          ndid,
          channel: draft.channel,
          createdBy: creator,
          subject: draft.subject ?? null,
          message: draft.message ?? null,
          template: draft.template ?? null,
          html: draft.channel === "email" ? (draft.html ?? null) : null,
          audience: draft.audience ?? null,
          partnerIds: reachable,
          creditsPerMessage: perMessage,
          creditsCharged: total,
          hid,
          rupeesPerMessage,
          rupeesCharged: rupees,
        },
        this.now(),
      );
    } catch (err) {
      if (total > 0)
        await this.deps.credits!.refund(ndid, total, `trade-outreach:${id}:undo`, "Trade Directory campaign not saved").catch(() => undefined);
      if (rupees > 0)
        await this.deps.wallet!.refund(ndid, hid!, rupees, `trade-outreach:${id}:undo`, "Trade Directory campaign not saved").catch(() => undefined);
      throw err;
    }
  }

  list(ndid: string | undefined, limit = 50): Promise<OutreachCampaign[]> {
    return this.campaigns.list({ ndid }, limit);
  }

  /** Stops a campaign and gives back the credits of everyone not yet sent to. */
  async cancel(id: string, ndid: string | null): Promise<OutreachCampaign> {
    const stopped = await this.campaigns.cancel(id, ndid, this.now());
    if (!stopped) throw new OutreachNotFoundError();
    const unsent = Math.max(0, stopped.recipients - stopped.sent);
    const refund = unsent * stopped.creditsPerMessage;
    const rupees = Math.round(unsent * stopped.rupeesPerMessage * 100) / 100;
    if (refund > 0 && this.deps.credits)
      await this.deps.credits.refund(stopped.ndid, refund, `trade-outreach:${id}:cancel`, "Trade Directory campaign stopped");
    if (rupees > 0 && this.deps.wallet && stopped.hid)
      await this.deps.wallet.refund(stopped.ndid, stopped.hid, rupees, `trade-outreach:${id}:cancel`, "Trade Directory campaign stopped");
    if (refund > 0 || rupees > 0) await this.campaigns.addRefund(id, refund, rupees);
    return { ...stopped, creditsRefunded: stopped.creditsRefunded + refund, rupeesRefunded: stopped.rupeesRefunded + rupees };
  }

  /**
   * The ids this channel can reach (has the contact, not opted out), in batches of 1,000. One
   * message per address: the same email / number in Eazotel's list and the client's own contacts
   * (or in two agencies) is sent to once.
   */
  private async reachable(ids: string[], channel: Channel): Promise<string[]> {
    const out: string[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < ids.length; i += 1000) {
      const batch = await this.partners.recipients(ids.slice(i, i + 1000));
      for (const r of batch) {
        if (!OutreachService.canReach(r, channel)) continue;
        const address = (channel === "email" ? r.emails[0] : r.phones[0]?.replace(/\D/g, "").slice(-10)) ?? r.id;
        if (seen.has(address)) continue;
        seen.add(address);
        out.push(r.id);
      }
    }
    return out;
  }

  static canReach(r: Recipient, channel: Channel): boolean {
    if (r.optOut[channel]) return false;
    if (channel === "email") return r.emails.length > 0;
    if (channel === "whatsapp") return r.mobile;
    return r.phones.length > 0;
  }

  /** {{agency}}, {{person}}, {{hotel}} in the subject and message (escape = for HTML designs) */
  static fill(text: string, r: Recipient, hotelName: string, escape: (s: string) => string = (s) => s): string {
    const person = r.person ?? r.company ?? "there";
    return text
      .replace(/\{\{\s*agency\s*\}\}/gi, () => escape(r.company ?? person))
      .replace(/\{\{\s*(person|name)\s*\}\}/gi, () => escape(person))
      .replace(/\{\{\s*hotel\s*\}\}/gi, () => escape(hotelName));
  }
}
