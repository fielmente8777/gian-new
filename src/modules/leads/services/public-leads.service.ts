import { NotFoundError } from "../../../shared/errors/http-errors.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { Doc, LeadNotifier, LeadsProfile, LeadsStore, RequestInfo } from "../types/leads.types.js";
import type { EnquiriesService } from "./enquiries.service.js";
import { LeadValues } from "./lead-values.js";

/** A lead sent from a hotel's website: a contact form, a lead form or the chatbot widget. */
export interface PublicLeadInput {
  /** which account: ndid (+ hid), as the chatbot widget knows them, or the website's domain as sites send it */
  ndid: string | null;
  hid: string | null;
  domain: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  subject: string | null;
  message: string | null;
  checkIn: string | null;
  checkOut: string | null;
  guests: string | null;
  source: string | null;
  sourceUrl: string | null;
  location: unknown;
  status: string | null;
}

/** What the chatbot widget changes on its lead as the visitor answers. */
export interface PublicLeadChanges {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  subject?: string | null;
  message?: string | null;
  checkIn?: string | null;
  checkOut?: string | null;
  guests?: string | null;
  status?: string | null;
}

/**
 * The public side of leads (no sign-in, open CORS): what hotel websites and the chatbot widget
 * call. Replaces nexon /eazotel/addcontacts, /eazotel/edit-lead and /leadeazbot/get/dashboard.
 */
export class PublicLeadsService {
  constructor(
    private readonly store: LeadsStore,
    private readonly enquiries: EnquiriesService,
    private readonly notifier: LeadNotifier,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The published chatbot of a property (time_interval in seconds); null when it has none. */
  async eazbot(ndid: string, hid: string): Promise<Doc | null> {
    const bot = await this.store.eazbot(ndid, hid);
    if (!bot) return null;
    const ms = Number(bot.time_interval);
    return { ...bot, time_interval: Number.isFinite(ms) ? Math.trunc(ms / 1000) : bot.time_interval };
  }

  /** nexon addcontacts: a new lead of the account, on the given property or its first one. */
  async create(input: PublicLeadInput, request: RequestInfo): Promise<{ id: string }> {
    const account = await this.account(input);
    const hid = input.hid && account.hids.includes(input.hid) ? input.hid : account.hids[0];
    if (!hid) throw new NotFoundError("This website has no property yet", { code: "LEAD_ACCOUNT_NOT_FOUND" });
    const { id } = await this.enquiries.record(
      {
        ndid: account.ndid,
        hid,
        name: input.name ?? "",
        phone: LeadValues.phone(input.phone),
        email: input.email,
        source: LeadValues.source(input.source),
        subject: input.subject,
        message: input.message,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        sourceUrl: input.sourceUrl,
        location: input.location ?? null,
        extra: {
          ...(input.status && { status: input.status }),
          ...(input.guests && { number_of_guest: input.guests }),
        },
      },
      request,
    );
    return { id };
  }

  /**
   * nexon edit-lead: the widget updates its lead after each answer. Once the lead has a phone and
   * an email it is handed to gian once (auto-reply, hotel alerts), as nexon does.
   */
  async update(guestId: string, changes: PublicLeadChanges): Promise<{ id: string }> {
    const lead = await this.store.enquiryByGuestId(guestId);
    if (!lead) throw new NotFoundError("No such lead", { code: "LEAD_NOT_FOUND" });

    const phone = changes.phone !== undefined ? (LeadValues.phone(changes.phone) ?? changes.phone) : undefined;
    const set: Doc = {};
    if (changes.name !== undefined) set.Name = changes.name;
    if (phone !== undefined) set.Contact = phone;
    if (changes.email !== undefined) set.Email = changes.email;
    if (changes.subject !== undefined) set.Subject = changes.subject;
    if (changes.message !== undefined) set.Message = changes.message;
    if (changes.checkIn !== undefined) set.check_in = changes.checkIn;
    if (changes.checkOut !== undefined) set.check_out = changes.checkOut;
    if (changes.guests !== undefined) set.number_of_guest = changes.guests;
    if (changes.status) set.status = changes.status;
    set.updated_at = LeadValues.timestamp(this.now());

    const merged = { ...lead, ...set };
    const readyPhone = typeof merged.Contact === "string" ? LeadValues.phone(merged.Contact) : null;
    if (!lead.sentNotification && readyPhone && merged.Email) {
      set.sentNotification = true;
      this.notifier.newLead({
        ndid: String(lead.ndid),
        hid: String(lead.hId),
        name: String(merged.Name ?? ""),
        phone: readyPhone,
        email: String(merged.Email),
        source: "eazbot",
        sourceUrl: "",
        message: (merged.Message as string | null) ?? null,
      });
    }
    await this.store.updateEnquiryByGuestId(guestId, set);

    const contact: Doc = {};
    if (changes.name !== undefined) contact.name = changes.name;
    if (phone !== undefined) contact.phone = phone;
    if (changes.email !== undefined) contact.email = changes.email;
    if (Object.keys(contact).length) {
      await this.store.updateContactByGuestId(guestId, contact).catch((err: unknown) => this.logger.warn({ err, guestId }, "lead updated, contact not"));
    }
    return { id: guestId };
  }

  private async account(input: PublicLeadInput): Promise<LeadsProfile> {
    const account = input.ndid ? await this.store.profile(input.ndid) : input.domain ? await this.store.profileByDomain(input.domain) : null;
    if (!account) throw new NotFoundError("No Eazotel account for this website", { code: "LEAD_ACCOUNT_NOT_FOUND" });
    return account;
  }
}
