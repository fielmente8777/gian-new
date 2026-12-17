import { NotFoundError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";
import { WEBHOOK_KINDS, type Doc, type LeadsProfile, type LeadsStore, type RequestInfo, type WebhookKind } from "../types/leads.types.js";
import type { EnquiriesService } from "./enquiries.service.js";
import { LEAD_PERMISSIONS, LeadAccess } from "./lead-access.js";
import { LeadValues } from "./lead-values.js";

/** A form's answers as label -> text, whatever shape the sender used. */
type Answers = Record<string, string>;

const str = (value: unknown): string => (value === null || value === undefined ? "" : String(value).trim());
/** "Phone Number 2" / "phone_number" / "PHONE-NUMBER" -> "phone number 2" */
const label = (key: string): string => key.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
/** a Webflow email can come as "[a@b.c](mailto:a@b.c)" */
const email = (value: string): string => value.match(/\]\(mailto:([^)]+)\)/)?.[1]?.trim() ?? value;

const NAME = ["name", "full name", "your name", "guest name"];
const EMAIL = ["email", "email address", "your email", "e mail"];
const PHONE = ["phone", "phone number", "contact number", "mobile number", "mobile", "contact", "whatsapp number"];

/**
 * Reads the person out of a form's answers and keeps every other answer (other_details).
 * A field matches by its label, alone or with a number after it ("Name 2", as Webflow numbers
 * repeated fields).
 */
export class FormAnswers {
  constructor(private readonly answers: Answers) {}

  private find(names: string[]): { key: string; value: string } | null {
    for (const [key, value] of Object.entries(this.answers)) {
      const l = label(key);
      if (value && names.some((n) => l === n || new RegExp(`^${n} \\d+$`).test(l))) return { key, value };
    }
    return null;
  }

  person(): { name: string; email: string; phone: string; others: Answers } {
    const name = this.find(NAME);
    const mail = this.find(EMAIL);
    const phone = this.find(PHONE);
    const used = new Set([name?.key, mail?.key, phone?.key]);
    const others: Answers = {};
    for (const [key, value] of Object.entries(this.answers)) {
      if (used.has(key)) continue;
      const k = label(key).replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "");
      others[k || key] = value;
    }
    return { name: name?.value ?? "", email: email(mail?.value ?? ""), phone: phone?.value ?? "", others };
  }

  /**
   * WordPress (Elementor Pro "Webhook" action) sends any of:
   *  - advanced data as JSON: { fields: { id: { title, value } }, form: { name } }
   *  - advanced data as a form post: "fields[id][title]=…&fields[id][value]=…"
   *  - simple data: { "Full Name": "…", "Email": "…", … }
   * Contact Form 7 / WPForms webhook add-ons send the simple shape too.
   */
  static fromWordPress(body: Doc): FormAnswers {
    const out: Answers = {};
    const fields = body.fields;
    if (fields && typeof fields === "object") {
      for (const [id, field] of Object.entries(fields as Doc)) {
        const f = (field ?? {}) as Doc;
        const title = str(f.title) || id;
        out[title] = str(f.value);
      }
      return new FormAnswers(out);
    }
    const bracket: Record<string, { title?: string; value?: string }> = {};
    for (const [key, value] of Object.entries(body)) {
      const m = key.match(/^fields\[([^\]]+)\]\[(title|value)\]$/);
      if (m) {
        (bracket[m[1]!] ??= {})[m[2] as "title" | "value"] = str(value);
        continue;
      }
      if (key.startsWith("form[") || key.startsWith("meta[") || key === "form" || key === "meta") continue;
      if (typeof value !== "object") out[key] = str(value);
    }
    for (const [id, f] of Object.entries(bracket)) out[f.title || id] = f.value ?? "";
    return new FormAnswers(out);
  }

  /** Webflow form-submission webhook: { triggerType, payload: { name, data: { label: value }, pageUrl } } */
  static fromWebflow(body: Doc): FormAnswers {
    const data = ((body.payload as Doc | undefined)?.data ?? {}) as Doc;
    return new FormAnswers(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, str(v)])));
  }
}

/**
 * Leads that other platforms post to Eazotel: Google Ads lead forms, WordPress forms and Webflow
 * forms. Replaces gian /api/v1/lead-webhook/{create, wordpress/:ndid/create, webflow/:ndid/create}
 * (gian's stay working until hotels have moved to these). Each lead is saved like a website lead
 * (ContactUs, Contacts) and handed to gian for the WhatsApp auto-reply and the hotel's alerts.
 */
export class LeadWebhooksService {
  constructor(
    private readonly store: LeadsStore,
    private readonly enquiries: EnquiriesService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * For the dashboard's Lead webhooks card, per webhook: did the old gian link ever bring this
   * account a lead (`usedOld`), and has the hotel said it moved to the new link (`movedAt`)?
   * The card shows the old link only when usedOld and not moved.
   */
  async status(ctx: AuthContext, hid: string): Promise<Record<WebhookKind, { usedOld: boolean; movedAt: string | null }>> {
    LeadAccess.read(ctx, hid);
    const [used, moves] = await Promise.all([this.store.oldWebhookUse(ctx.ndid), this.store.webhookMoves(ctx.ndid)]);
    return Object.fromEntries(
      WEBHOOK_KINDS.map((kind) => [kind, { usedOld: used[kind], movedAt: moves[kind] ? new Date(moves[kind]!.at).toISOString() : null }]),
    ) as Record<WebhookKind, { usedOld: boolean; movedAt: string | null }>;
  }

  /** The hotel ticks "moved to the new link" (or unticks it). Needs the leads permission. */
  async setMoved(ctx: AuthContext, hid: string, kind: WebhookKind, moved: boolean) {
    LeadAccess.write(ctx, hid, LEAD_PERMISSIONS.enquiries);
    await this.store.setWebhookMove(ctx.ndid, kind, moved ? { at: this.now(), by: ctx.email || ctx.userId } : null);
    return this.status(ctx, hid);
  }

  /**
   * Google Ads lead form webhook. `google_key` (typed in Google Ads → lead form → webhook "Key")
   * says whose lead it is: a "gak_…" key Eazotel gave a linked Google Ads account (names the
   * property too), or the account's ndid (its first property).
   */
  async google(body: Doc, request: RequestInfo): Promise<{ id: string }> {
    const key = str(body.google_key);
    let ndid = key;
    let hid: string | null = null;
    if (key.startsWith("gak_")) {
      const link = await this.store.googleLeadLink(key);
      if (!link) throw new NotFoundError("Unknown Google Ads key", { code: "LEAD_ACCOUNT_NOT_FOUND" });
      ({ ndid, hid } = link);
    }
    const account = key ? await this.store.profile(ndid) : null;
    if (!account) throw new NotFoundError("Unknown Google Ads key", { code: "LEAD_ACCOUNT_NOT_FOUND" });

    const columns: Answers = {};
    for (const item of Array.isArray(body.user_column_data) ? (body.user_column_data as Doc[]) : []) {
      const id = str(item?.column_id);
      if (id) columns[id] = str(item.string_value ?? item.value);
    }
    const name = columns.FULL_NAME || [columns.FIRST_NAME, columns.LAST_NAME].filter(Boolean).join(" ");
    const micros = Number(body.advertiser_timestamp_micros);

    return this.save(account, hid, request, {
      name,
      phone: columns.PHONE_NUMBER ?? "",
      email: columns.EMAIL ?? "",
      source: "google_ads",
      sourceUrl: null,
      duplicateCheck: false,
      extra: {
        leadId: str(body.lead_id) || null,
        campaignId: body.campaign_id ?? null,
        formId: body.form_id ?? null,
        isTest: body.is_test === true,
        ...(Number.isFinite(micros) && micros > 0 && { receivedAt: new Date(micros / 1000) }),
        customFields: columns,
      },
    });
  }

  /** A WordPress form (see FormAnswers.fromWordPress). The account is in the link. */
  async wordpress(ndid: string, hid: string | null, body: Doc, request: RequestInfo): Promise<{ id: string }> {
    const account = await this.account(ndid);
    const { name, email, phone, others } = FormAnswers.fromWordPress(body).person();
    const form = body.form as Doc | undefined;
    return this.save(account, hid, request, {
      name,
      phone,
      email,
      source: "webform",
      sourceUrl: str(form?.name ?? body["form[name]"]) || null,
      duplicateCheck: true,
      extra: { other_details: others, added_from: "wordpress" },
    });
  }

  /** A Webflow form submission. The account is in the link; ?hid= picks the property. */
  async webflow(ndid: string, hid: string | null, body: Doc, request: RequestInfo): Promise<{ id: string }> {
    const account = await this.account(ndid);
    const { name, email, phone, others } = FormAnswers.fromWebflow(body).person();
    return this.save(account, hid, request, {
      name,
      phone,
      email,
      source: "webform",
      sourceUrl: str((body.payload as Doc | undefined)?.pageUrl) || null,
      duplicateCheck: true,
      extra: { other_details: others, added_from: "webflow" },
    });
  }

  private async account(ndid: string): Promise<LeadsProfile> {
    const account = await this.store.profile(ndid);
    if (!account) throw new NotFoundError("No Eazotel account for this link", { code: "LEAD_ACCOUNT_NOT_FOUND" });
    return account;
  }

  private async save(
    account: LeadsProfile,
    wantedHid: string | null,
    request: RequestInfo,
    lead: { name: string; phone: string; email: string; source: string; sourceUrl: string | null; duplicateCheck: boolean; extra: Doc },
  ): Promise<{ id: string }> {
    const hid = wantedHid && account.hids.includes(wantedHid) ? wantedHid : account.hids[0];
    if (!hid) throw new NotFoundError("This account has no property yet", { code: "LEAD_ACCOUNT_NOT_FOUND" });
    const phone = LeadValues.phone(lead.phone);
    const mail = lead.email || null;
    // gian marked a form lead "Duplicate" when the same phone or email had written before
    // (it looked in every account; here only in this one)
    const duplicate = lead.duplicateCheck && (await this.store.enquiryExists(account.ndid, { phone, email: mail }));
    const { id } = await this.enquiries.record(
      {
        ndid: account.ndid,
        hid,
        name: lead.name,
        phone,
        email: mail,
        source: lead.source,
        subject: null,
        message: "",
        checkIn: null,
        checkOut: null,
        sourceUrl: lead.sourceUrl,
        location: null,
        extra: { ...lead.extra, ...(duplicate && { status: "Duplicate" }) },
      },
      request,
    );
    return { id };
  }
}
