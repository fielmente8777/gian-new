import { randomUUID } from "node:crypto";

import { ForbiddenError, NotFoundError, ServiceUnavailableError } from "../../../shared/errors/http-errors.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { AuthContext } from "../../auth/index.js";
import type { LeadsConfig } from "../config/leads.config.js";
import type { Doc, LeadNotifier, LeadsStore, RequestInfo } from "../types/leads.types.js";
import { LEAD_PERMISSIONS, LeadAccess } from "./lead-access.js";
import { LeadValues } from "./lead-values.js";

/** The most enquiries one list returns (the analytics page counts them in the browser). */
export const ENQUIRY_LIST_MAX = 50_000;

export interface LeadNote {
  activitySource?: string;
  message?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** A lead added by hand in the dashboard. */
export interface NewEnquiryInput {
  hid: string;
  name: string;
  phone: string;
  email: string | null;
  source: string | null;
  stage: string;
  campaign: string | null;
  notes: LeadNote[];
  checkIn: string | null;
  checkOut: string | null;
  guests: string | null;
  subject: string | null;
  message: string | null;
}

export interface LeadParts {
  ndid: string;
  hid: string;
  name: string;
  phone: string | null;
  email: string | null;
  source: string;
  subject: string | null;
  message: string | null;
  checkIn: string | null;
  checkOut: string | null;
  sourceUrl?: string | null;
  location?: unknown;
  extra: Doc;
}

/**
 * Enquiries (ContactUs, the Leads pages). A new lead is written as nexon's /eazotel/addcontacts
 * writes it, also goes to Contacts, and is handed to gian for the WhatsApp auto-reply and the
 * hotel's alerts, as nexon does.
 */
export class EnquiriesService {
  constructor(
    private readonly store: LeadsStore,
    private readonly notifier: LeadNotifier,
    private readonly config: LeadsConfig,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(ctx: AuthContext, hid: string): Promise<Doc[]> {
    LeadAccess.read(ctx, hid);
    return this.store.enquiries(ctx.ndid, hid, ENQUIRY_LIST_MAX);
  }

  async add(ctx: AuthContext, input: NewEnquiryInput, request: RequestInfo): Promise<{ id: string; enquiryId: string }> {
    LeadAccess.write(ctx, input.hid, LEAD_PERMISSIONS.enquiries);
    await LeadAccess.ownProperty(this.store, ctx.ndid, input.hid);
    return this.record(
      {
        ndid: ctx.ndid,
        hid: input.hid,
        name: input.name,
        phone: LeadValues.phone(input.phone),
        email: input.email,
        source: LeadValues.dashboardSource(input.source),
        subject: input.subject,
        message: input.message,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        extra: {
          status: input.stage,
          notes: input.notes,
          campaign_name: input.campaign ?? "",
          number_of_guest: input.guests ?? "",
          added_by: ctx.email,
        },
      },
      request,
    );
  }

  /**
   * "I'm interested in services" from a hotel's dashboard: a lead in Eazotel's own account
   * (LEADS_REQUESTS_DOMAIN), filled from the hotel's profile. Replaces the dashboard posting
   * straight into that account through nexon's public /eazotel/addcontacts.
   */
  async serviceRequest(ctx: AuthContext, services: string[], request: RequestInfo): Promise<{ id: string; enquiryId: string }> {
    const hotel = await this.store.profile(ctx.ndid);
    const target = await this.store.profileByDomain(this.config.LEADS_REQUESTS_DOMAIN);
    const hid = target?.hids[0];
    if (!target || !hid) throw new ServiceUnavailableError("Requests can't be sent right now", { code: "REQUESTS_ACCOUNT_MISSING" });
    return this.record(
      {
        ndid: target.ndid,
        hid,
        name: hotel?.hotelName || ctx.email,
        phone: LeadValues.phone(hotel?.hotelPhone),
        email: hotel?.hotelEmail || ctx.email,
        source: LeadValues.source("Dashboard"),
        subject: "",
        message: `Interested Sevices: ${services.join(",")}`,
        checkIn: "",
        checkOut: "",
        extra: { Remark: "I'm interested in services", requested_by: { ndid: ctx.ndid, email: ctx.email } },
      },
      request,
    );
  }

  /** Deletes up to 100 enquiries of the account; each one's property must allow it. */
  async remove(ctx: AuthContext, ids: string[]): Promise<{ deleted: number }> {
    const found = await this.store.enquiryHids(ctx.ndid, ids);
    if (found.length === 0) throw new NotFoundError("No such enquiries", { code: "ENQUIRY_NOT_FOUND" });
    for (const { hid } of found) {
      if (ctx.isAdmin) break;
      if (!hid || !ctx.canOpenProperty(hid) || !ctx.can(LEAD_PERMISSIONS.enquiries, hid)) {
        throw new ForbiddenError("You can't delete enquiries of a property you don't manage", { code: "PERMISSION_DENIED" });
      }
    }
    const deleted = await this.store.deleteEnquiries(ctx.ndid, found.map((f) => f.id));
    this.logger.info({ ndid: ctx.ndid, deleted, by: ctx.email }, "enquiries deleted");
    return { deleted };
  }

  /**
   * Saves a new lead as nexon's addcontacts does, adds the contact, and hands it to gian when it
   * has a name and a phone (then `sentNotification` is true, so a later update doesn't send again).
   */
  async record(lead: LeadParts, request: RequestInfo): Promise<{ id: string; enquiryId: string }> {
    const now = LeadValues.timestamp(this.now());
    const guestId = randomUUID();
    const notify = Boolean(lead.name && lead.phone);
    const enquiryId = await this.store.insertEnquiry({
      ndid: lead.ndid,
      hId: lead.hid,
      Name: lead.name,
      guest_id: guestId,
      Contact: lead.phone,
      Email: lead.email,
      Subject: lead.subject,
      Message: lead.message,
      check_in: lead.checkIn,
      check_out: lead.checkOut,
      location: lead.location ?? null,
      Created_at: now,
      created_from: lead.source,
      status: "Open",
      updated_at: now,
      is_convertable: true,
      is_converted: false,
      converted_by: "",
      source_url: lead.sourceUrl ?? null,
      Remark: "",
      chats: [],
      sentNotification: notify,
      request_metadata: {
        ip: request.ip,
        user_agent: request.userAgent,
        referer: request.referer,
        origin: request.origin,
        host: request.host,
        accept_language: request.acceptLanguage,
        geo: {},
      },
      ...lead.extra,
    });

    // nexon: a contact too, when name, email and phone are all there
    if (lead.name && lead.email && lead.phone) {
      await this.store
        .insertContact({ ndid: lead.ndid, guest_id: guestId, name: lead.name, email: lead.email, phone: lead.phone, added_from: lead.source, created_at: this.now() })
        .catch((err: unknown) => this.logger.warn({ err, ndid: lead.ndid }, "lead saved, contact not added"));
    }
    if (notify && lead.phone) {
      this.notifier.newLead({ ndid: lead.ndid, hid: lead.hid, name: lead.name, phone: lead.phone, email: lead.email, source: lead.source, sourceUrl: lead.sourceUrl ?? null, message: lead.message });
    }
    return { id: guestId, enquiryId };
  }
}
