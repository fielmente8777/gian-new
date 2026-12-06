/**
 * The trade directory: travel agents, MICE, wedding planners and other partners hotels sell to.
 * Everything lives in ONE collection (`trade_partners`). A row belongs to a pool:
 *   - shared  : Eazotel's directory, added by staff. Clients with access see it with contacts masked.
 *   - private : one client's own contacts (ownerNdid). Only that client and staff see them.
 * Every row says who created it (admin or which client) and which imports touched it.
 */

/**
 * A category ("segment") key: "travel_agent", "restaurant", or one staff or the import AI added
 * ("spa_resort"). Categories live in the database (`trade_categories`, see CategoryCatalog);
 * BUILT_IN_CATEGORIES only seeds it, and is what the code falls back to before it is read.
 */
export type Segment = string;
export const UNSORTED: Segment = "unsorted";
export const SEGMENT_KEY = /^[a-z0-9_]{2,40}$/;

export interface CategoryDef {
  key: Segment;
  label: string;
  /**
   * words that name this category in a Category column or a file / tab name ("Wedding Planner",
   * "Zomato"). Up to 4 letters = a whole word ("ta", "food"); longer = anywhere in the text;
   * a trailing * = a word starting with it ("blog*" → "Bloggers").
   */
  keywords: string[];
  /** clear words in a company name or job title that give the category ("… Weddings", "MICE Manager") */
  nameKeywords: string[];
  /** colour (hex) and icon name (lucide, e.g. "plane") the screens show */
  color: string;
  icon: string;
  /** lower is checked first: specific categories before the broad "travel agent" */
  sortOrder: number;
  builtIn: boolean;
}

export const BUILT_IN_CATEGORIES: CategoryDef[] = [
  { key: "mice", label: "MICE & Corporate", keywords: ["mice", "corporate", "conference", "event", "events", "emc"], nameKeywords: ["mice*", "event", "events", "conference*"], color: "#8b5cf6", icon: "briefcase", sortOrder: 10, builtIn: true },
  { key: "wedding_planner", label: "Wedding Planners", keywords: ["wedding", "shaadi", "vivah", "marriage"], nameKeywords: ["wedding", "shaadi", "vivah", "bridal"], color: "#ec4899", icon: "heart", sortOrder: 20, builtIn: true },
  { key: "yoga_retreat", label: "Yoga & Retreats", keywords: ["yoga", "retreat"], nameKeywords: ["yoga", "retreat*"], color: "#10b981", icon: "flower-2", sortOrder: 30, builtIn: true },
  { key: "wellness", label: "Wellness", keywords: ["wellness", "spa", "ayurved", "health"], nameKeywords: ["wellness", "ayurved", "spa"], color: "#14b8a6", icon: "sparkles", sortOrder: 40, builtIn: true },
  { key: "spiritual", label: "Spiritual Orgs", keywords: ["spiritual", "religio", "pilgrim", "temple", "ashram"], nameKeywords: ["ashram", "spiritual", "pilgrim"], color: "#f59e0b", icon: "landmark", sortOrder: 50, builtIn: true },
  { key: "instagram", label: "Instagram Partners", keywords: ["insta*"], nameKeywords: [], color: "#e11d48", icon: "instagram", sortOrder: 60, builtIn: true },
  { key: "blogger", label: "Bloggers & Creators", keywords: ["blog*", "influenc", "creator", "vlog*"], nameKeywords: [], color: "#64748b", icon: "pen-line", sortOrder: 70, builtIn: true },
  { key: "restaurant", label: "Restaurants & Cafés", keywords: ["restaurant", "zomato", "swiggy", "cafe", "cafes", "café", "food", "dining", "dhaba*", "bakery", "bakeries", "eatery", "eateries", "bistro*", "outlet*"], nameKeywords: ["restaurant", "cafe", "café", "bakery", "kitchen", "dhaba", "bistro", "pizzeria", "biryani", "eatery", "sweets", "caterer*"], color: "#ea580c", icon: "utensils-crossed", sortOrder: 80, builtIn: true },
  { key: "travel_agent", label: "Travel Agents", keywords: ["travel", "agent", "tour", "tours", "holiday", "dmc", "b2b", "b2c", "ta"], nameKeywords: ["tour", "tours", "travel", "holiday*", "dmc", "tourism", "journey*", "trip", "trips", "vacation*", "expedition*"], color: "#3b82f6", icon: "plane", sortOrder: 90, builtIn: true },
  { key: UNSORTED, label: "Not sorted yet", keywords: [], nameKeywords: [], color: "#94a3b8", icon: "circle-dashed", sortOrder: 999, builtIn: true },
];

/** the built-in keys (tests and seeding) */
export const SEGMENTS = BUILT_IN_CATEGORIES.map((c) => c.key);

export type PartnerScope = "shared" | "private";

/** shared pool: ownerNdid null; private pool: the client's ndid */
export interface Pool {
  scope: PartnerScope;
  ownerNdid: string | null;
}

export const SHARED_POOL: Pool = { scope: "shared", ownerNdid: null };

export interface Creator {
  kind: "admin" | "client";
  /** admin user id, or the hotel user id */
  id: string;
  email: string;
  /** the client account, for kind client */
  ndid: string | null;
  /** staff name or hotel name, for display */
  name: string | null;
}

/** active: listed; review: possible duplicate or bad data, staff should look; hidden: never listed to clients */
export const PARTNER_STATUSES = ["active", "review", "hidden"] as const;
export type PartnerStatus = (typeof PARTNER_STATUSES)[number];

/** client_edited: a client changed a contact of Eazotel's directory; staff check and approve it */
export const REVIEW_REASONS = ["shared_contact", "email_looks_wrong", "phone_looks_wrong", "client_edited"] as const;
export type ReviewReason = (typeof REVIEW_REASONS)[number];

export const CHANNELS = ["email", "whatsapp", "call"] as const;
export type Channel = (typeof CHANNELS)[number];

export interface PartnerFields {
  /** the agency / company */
  company: string | null;
  person: string | null;
  designation: string | null;
  /** normalised, best first: "+91 98765 43210", landlines and foreign numbers kept as written digits */
  phones: string[];
  emails: string[];
  city: string | null;
  state: string | null;
  segment: Segment;
  niche: string | null;
  grade: string | null;
  address: string | null;
  website: string | null;
  instagram: string | null;
  leadSource: string | null;
  notes: string | null;
  /** the id the row had in the imported sheet (C-00001…), shown to staff */
  ref: string | null;
}

/** who changed or hid a contact, and when (the console shows it) */
export interface ChangeMark {
  kind: "admin" | "client";
  /** admin user id, or the hotel user id */
  id: string;
  email: string;
  /** the client account, for kind client */
  ndid: string | null;
  /** the person: staff name, or the hotel user's name */
  name: string | null;
  /** the client's hotel name (kind client) */
  hotelName: string | null;
  at: Date;
}

/** one change to a contact: the fields that changed, before and after */
export interface PartnerEdit {
  by: ChangeMark;
  changes: Record<string, { from: unknown; to: unknown }>;
}

/**
 * A client took a contact out of its own view: "hide" on Eazotel's directory, "delete" on its own
 * contacts. The row is kept (only that client stops seeing it); staff see who did it and can
 * restore it or delete it for good.
 */
export interface HideMark extends ChangeMark {
  action: "hide" | "delete";
}

export interface RemovedEmail {
  email: string;
  why: string;
  kind: "bounce" | "import" | "send_check" | "directory_check" | "manual";
  ndid: string | null;
  at: Date;
}

export interface PartnerRecord extends PartnerFields {
  id: string;
  scope: PartnerScope;
  ownerNdid: string | null;
  createdBy: Creator;
  status: PartnerStatus;
  reviewReasons: ReviewReason[];
  /** what this partner can be reached by */
  reach: { email: boolean; whatsapp: boolean; phone: boolean };
  /** the partner asked not to be contacted on this channel (applies to every client) */
  optOut: { email: boolean; whatsapp: boolean; call: boolean };
  /** a private contact that is also in Eazotel's shared directory */
  inDirectory: boolean;
  contactCount: number;
  lastContactedAt: Date | null;
  /** clients (ndid) that hid or deleted this contact: they no longer see it */
  hiddenFor: string[];
  /** who hid / deleted it, last 50 (staff only) */
  hiddenBy: HideMark[];
  /** the last change by hand (not imports), and the last 30 changes (staff only) */
  updatedBy: ChangeMark | null;
  edits: PartnerEdit[];
  /**
   * addresses gian took off because they can't receive email (hard bounce, failed check),
   * newest last: who found it (hotel ndid, null = the background check) and why
   */
  removedEmails: RemovedEmail[];
  createdAt: Date;
  updatedAt: Date;
}

/** One row as read from a sheet or typed in, before cleaning. */
export type PartnerInput = Partial<Omit<PartnerFields, "phones" | "emails" | "segment">> & {
  phones?: string[];
  emails?: string[];
  segment?: string | null;
  /** imports only: a PIN code gives the state (and city) when the sheet has none */
  pincode?: string | null;
  /** imports only: "Lower Parel, Mumbai", used as the address when there is none */
  locality?: string | null;
};

export interface PartnerFilter {
  segment?: Segment;
  /** several categories at once ("Travel Agents" + "Yoga & Retreats"); wins over `segment` */
  segments?: Segment[];
  state?: string;
  city?: string;
  reach?: "email" | "whatsapp" | "phone";
  status?: PartnerStatus;
  createdBy?: "admin" | "client";
  /** staff: contacts a client edited, or hid / deleted */
  clientAction?: "edited" | "hidden";
  search?: string;
}

/** A contact in the same list that shares a phone, an email or the agency name (review screen). */
export interface RelatedPartner {
  partner: PartnerRecord;
  /** this contact's phones / emails that the reviewed one also has */
  sharedPhones: string[];
  sharedEmails: string[];
  /** the same agency name once "Pvt Ltd", "Tours"… are left out */
  sameName: boolean;
}

export interface PartnerPage {
  items: PartnerRecord[];
  /** pass as `after` for the next page; null on the last page */
  nextCursor: string | null;
  /** only on the first page (no `after`), so later pages stay fast */
  total: number | null;
}

export interface Facets {
  total: number;
  segments: { segment: Segment; count: number }[];
  states: { state: string; count: number }[];
  cities: { city: string; state: string | null; count: number }[];
  reach: { email: number; whatsapp: number; phone: number };
}

// ── imports ──────────────────────────────────────────────────────────────────

export const IMPORT_KINDS = ["file", "link", "manual"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export type ImportStatus = "running" | "done" | "failed";

export interface ImportCounts {
  /** rows received */
  rows: number;
  /** new partners saved */
  inserted: number;
  /** rows that added a phone, email or missing detail to a partner already saved */
  merged: number;
  /** rows that were already saved exactly: nothing new */
  duplicates: number;
  /** saved, but marked for staff to check (same phone/email under another agency, bad email…) */
  review: number;
  /** rows with no name and no contact at all */
  empty: number;
  /** private imports: rows that are also in Eazotel's directory */
  inDirectory: number;
  /** new partners the import couldn't put in a category: set later (filter "Not sorted yet") */
  unsorted: number;
}

export interface ImportJob {
  id: string;
  pool: Pool;
  kind: ImportKind;
  createdBy: Creator;
  fileName: string | null;
  url: string | null;
  defaultSegment: Segment;
  /** what each column holds, as the import AI or staff decided (null = from the header names) */
  columns: string[] | null;
  status: ImportStatus;
  counts: ImportCounts;
  /** total rows expected (file imports tell us up front) */
  expectedRows: number | null;
  error: string | null;
  startedAt: Date;
  heartbeatAt: Date;
  finishedAt: Date | null;
}

export const emptyCounts = (): ImportCounts => ({
  rows: 0,
  inserted: 0,
  merged: 0,
  duplicates: 0,
  review: 0,
  empty: 0,
  inDirectory: 0,
  unsorted: 0,
});

// ── access ───────────────────────────────────────────────────────────────────

export const ACCESS_STATUSES = ["none", "pending", "approved", "rejected", "revoked"] as const;
export type AccessStatus = (typeof ACCESS_STATUSES)[number];

export interface AccessRecord {
  ndid: string;
  status: AccessStatus;
  hotelName: string | null;
  requestedBy: string | null;
  requestedAt: Date | null;
  note: string | null;
  decidedBy: string | null;
  decidedAt: Date | null;
  /**
   * the categories of Eazotel's directory this client may use (e.g. only travel agents);
   * null = every category. Staff set it in the console when approving, or change it later.
   */
  segments: Segment[] | null;
  /** staff's note when they gave access without a request (requestedBy null) */
  staffNote: string | null;
}

// ── outreach ─────────────────────────────────────────────────────────────────

export type OutreachStatus = "queued" | "running" | "paused" | "done" | "cancelled" | "failed";

export interface OutreachCampaign {
  id: string;
  ndid: string;
  channel: Channel;
  createdBy: Creator;
  /** email */
  subject: string | null;
  message: string | null;
  /** whatsapp template name */
  template: string | null;
  /** email: true when it is sent as an HTML design (kept apart: not sent back in lists) */
  design: boolean;
  /** who it was for, as the client chose it ("Travel Agents, Yoga & Retreats") */
  audience: string | null;
  recipients: number;
  status: OutreachStatus;
  sent: number;
  failed: number;
  /** skipped at send time: opted out since, or the weekly cap for that partner was reached */
  skipped: number;
  creditsPerMessage: number;
  creditsCharged: number;
  creditsRefunded: number;
  /** WhatsApp: the property whose WhatsApp wallet pays, and the rupees */
  hid: string | null;
  rupeesPerMessage: number;
  rupeesCharged: number;
  rupeesRefunded: number;
  pausedUntil: Date | null;
  lastError: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}

export interface OutreachOptions {
  /** credits per message from the credit wallet; rupees per message from the WhatsApp wallet */
  channels: { channel: Channel; ready: boolean; credits: number; rupees: number; reason: string | null }[];
  templates: { name: string; language: string }[];
  /** messages one partner can get per 7 days, from every hotel together */
  weeklyCap: number;
}
