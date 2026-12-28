/**
 * The blocks of the dashboard's home page, in their default order. A new block is added at the end
 * of this list; clients that already saved a layout get it hidden until they switch it on.
 */
export const HOME_SECTIONS = [
  "leads",
  "recent_leads",
  "google_ads",
  "meta",
  "website",
  "search_console",
  "email",
  "calls",
] as const;
export type HomeSection = (typeof HOME_SECTIONS)[number];

/**
 * Blocks that can give the four numbers at the top of the page. Not Search Console: it answers
 * only the top searches, so it has no true total.
 */
export const HOME_HEADLINES = ["leads", "google_ads", "meta", "website", "email", "calls"] as const;
export type HomeHeadline = (typeof HOME_HEADLINES)[number];

export interface HomeSectionChoice {
  key: HomeSection;
  visible: boolean;
}

export interface HomeLayoutChoice {
  /** whose numbers sit at the top; null = the dashboard picks (automatic) */
  headline: HomeHeadline | null;
  /** every block, in the order shown */
  sections: HomeSectionChoice[];
}

export interface HomeLayoutRecord extends HomeLayoutChoice {
  ndid: string;
  hid: string;
  updatedAt: Date;
  updatedBy: { email: string; staffEmail: string | null };
}

/** What the dashboard gets. saved=false: nothing chosen yet, the dashboard orders by what is connected. */
export interface HomeLayoutView extends HomeLayoutChoice {
  hid: string;
  saved: boolean;
  canChange: boolean;
  updatedAt: Date | null;
  updatedBy: HomeLayoutRecord["updatedBy"] | null;
}

/** home_layouts, faked in tests. */
export interface HomeLayoutStore {
  find(ndid: string, hid: string): Promise<HomeLayoutRecord | null>;
  save(record: HomeLayoutRecord): Promise<HomeLayoutRecord>;
  remove(ndid: string, hid: string): Promise<void>;
}
