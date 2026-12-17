export type Doc = Record<string, unknown>;

/** The account record fields this module needs (Zucks_profile). */
export interface LeadsProfile {
  ndid: string;
  domain: string | null;
  hotelName: string | null;
  hotelEmail: string | null;
  hotelPhone: string | null;
  hids: string[];
}

/** Who sent a request, saved on a lead as nexon's `request_metadata`. */
export interface RequestInfo {
  ip: string | null;
  userAgent: string | null;
  referer: string | null;
  origin: string | null;
  host: string | null;
  acceptLanguage: string | null;
}

/**
 * nexon's collections for leads and lead tools, read and written in nexon's shapes:
 * ContactUs (enquiries), Contact, LeadGenForm, GlobalFormFields, Eazbot, Careers.
 */
/** the lead webhooks other platforms post to (Google Ads lead forms, WordPress, Webflow) */
export const WEBHOOK_KINDS = ["google", "wordpress", "webflow"] as const;
export type WebhookKind = (typeof WEBHOOK_KINDS)[number];

export interface LeadsStore {
  profile(ndid: string): Promise<LeadsProfile | null>;
  profileByDomain(domain: string): Promise<LeadsProfile | null>;

  /** every enquiry of a property, newest first, at most `limit` (no chat history / request info) */
  enquiries(ndid: string, hid: string, limit: number): Promise<Doc[]>;
  insertEnquiry(doc: Doc): Promise<string>;
  /** the property of each enquiry id of the account that exists */
  enquiryHids(ndid: string, ids: string[]): Promise<{ id: string; hid: string | null }[]>;
  deleteEnquiries(ndid: string, ids: string[]): Promise<number>;
  /** a lead found by its guest_id (the chatbot widget keeps it while the visitor answers) */
  enquiryByGuestId(guestId: string): Promise<Doc | null>;
  updateEnquiryByGuestId(guestId: string, set: Doc): Promise<boolean>;
  updateContactByGuestId(guestId: string, set: Doc): Promise<void>;
  /** the account already has a lead with this phone or email (form webhooks mark repeats "Duplicate") */
  enquiryExists(ndid: string, who: { phone: string | null; email: string | null }): Promise<boolean>;
  /** google_ads_links: the property a Google Ads lead key ("gak_…") belongs to */
  googleLeadLink(leadKey: string): Promise<{ ndid: string; hid: string | null } | null>;
  /** which old gian lead webhooks (/api/v1/lead-webhook/*) ever brought this account a lead */
  oldWebhookUse(ndid: string): Promise<Record<WebhookKind, boolean>>;
  /** lead_webhook_moves (owned by gian-new): when the hotel said it moved each webhook to the new link */
  webhookMoves(ndid: string): Promise<Partial<Record<WebhookKind, { at: Date; by: string | null }>>>;
  setWebhookMove(ndid: string, kind: WebhookKind, move: { at: Date; by: string | null } | null): Promise<void>;

  insertContact(doc: Doc): Promise<string>;
  updateContact(ndid: string, id: string, set: Doc): Promise<boolean>;
  deleteContact(ndid: string, id: string): Promise<boolean>;

  leadForms(ndid: string, hid: string): Promise<Doc[]>;
  leadForm(ndid: string, formId: string): Promise<Doc | null>;
  insertLeadForm(doc: Doc): Promise<void>;
  updateLeadForm(ndid: string, formId: string, set: Doc): Promise<boolean>;
  deleteLeadForm(ndid: string, formId: string): Promise<boolean>;
  /** GlobalFormFields: the kinds of field a form can use */
  fieldTypes(): Promise<unknown[]>;

  eazbot(ndid: string, hid: string): Promise<Doc | null>;
  insertEazbot(doc: Doc): Promise<void>;
  updateEazbot(ndid: string, hid: string, set: Doc): Promise<boolean>;

  /** Careers: job applications sent from the hotel's website */
  applications(ndid: string): Promise<Doc[]>;
  /** the same person already applied for the same job at this account (same email or phone) */
  applicationExists(ndid: string, who: { email: string | null; phone: string | null; jobTitle: string }): Promise<boolean>;
  insertApplication(doc: Doc): Promise<string>;
}

/** A new job application, as the hotel is told about it. */
export interface NewApplication {
  name: string;
  email: string | null;
  phone: string | null;
  jobTitle: string;
  linkedin: string | null;
  resumeUrl: string | null;
  coverLetter: string | null;
}

/** Tells the hotel about a new job application (email). */
export interface ApplicationNotifier {
  newApplication(account: LeadsProfile, application: NewApplication): Promise<void>;
}

/** What a new lead is sent to gian for (auto-reply and alerts); fire and forget. */
export interface LeadNotifier {
  newLead(lead: { ndid: string; hid: string; name: string; phone: string; email: string | null; source: string; sourceUrl: string | null; message: string | null }): void;
}
