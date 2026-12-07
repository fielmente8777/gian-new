/** A lead as the dashboard sees it (gian's ContactUs row, cleaned). */
export interface LeadView {
  id: string;
  hid: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  subject: string | null;
  message: string | null;
  /** where it came from: website, facebook, whatsapp, eazbot, instagram, google, exotel, … */
  source: string | null;
  /** the lead's stage as stored (Open, Follow Up 1, Converted, …) */
  stage: string | null;
  /** when it came in: Meta's form time when there is one, else Created_at */
  createdAt: string | null;
  /** "Attempted by": the team member's name */
  assignee: string | null;
  /** email of the team member who moved it to Converted */
  convertedBy: string | null;
  notesCount: number;
  /** Meta ad details, for Facebook / Instagram lead ads */
  campaign: { id: string | null; name: string | null; adId: string | null; adName: string | null; formId: string | null } | null;
  /** an Instagram DM lead's @username */
  instagramUsername: string | null;
}

/** The list filters (see LeadQueryBuilder). */
export interface LeadFilters {
  ndid: string;
  hid: string;
  search?: string;
  /** business days "YYYY-MM-DD", both or neither */
  from?: string;
  to?: string;
  /** the page: a source (website, facebook, …), "visitors" (no phone and no email), or none = every lead */
  page?: string;
  /** stages, any of them */
  stages?: string[];
  /** sources, any of them (only with no `page`) */
  sources?: string[];
  /** true = has notes, false = has none */
  hasNotes?: boolean;
  /** "Attempted by" names; NO_ASSIGNEE = nobody yet */
  assignees?: string[];
  convertedBy?: string;
}

export interface LeadPage {
  items: LeadView[];
  total: number;
  page: number;
  limit: number;
  /** Meta campaign names of the property, for the campaign filter */
  campaigns: string[];
}

export interface LeadStore {
  list(filters: LeadFilters, page: number, limit: number): Promise<{ items: LeadView[]; total: number }>;
  campaignNames(ndid: string, hid: string): Promise<string[]>;
}
