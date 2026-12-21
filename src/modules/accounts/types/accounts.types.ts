/** What the onboarding form sends (website /onboarding and the dashboard). */
export interface NewAccountInput {
  hotelName: string;
  hotelEmail: string;
  hotelPhone: string;
  category: string;
  city: string;
  state: string;
  country: string;
  pinCode: string | null;
  currency: string;
  logo: string | null;
  /** optional details some sign-up forms collect; kept in the onboarding record */
  description?: string | null;
  starRating?: string | null;
  website?: string | null;
  address?: string | null;
}

/** Another location of the same account (Add location). */
export interface NewPropertyInput {
  name: string;
  city: string;
  state: string | null;
  country: string;
  pinCode: string | null;
  /** its own contact details, as the sign-up form collects them; without them the first location's stay */
  phone?: string | null;
  email?: string | null;
  category?: string | null;
  address?: string | null;
}

export type ProvisioningStepName =
  | "profile"
  | "website"
  | "engine"
  | "ota"
  | "links"
  | "otp"
  | "trial"
  | "owner";

export interface AccountLinks {
  website: string | null;
  engine: string | null;
}

export interface AccountResult {
  ndid: string;
  hid: string;
  domain: string;
  links: AccountLinks;
  /** false: the account was already set up; nothing new was created */
  created: boolean;
  /** steps this call carried out (a retry only does the missing ones) */
  steps: ProvisioningStepName[];
}

export interface PropertyResult {
  ndid: string;
  hid: string;
  name: string;
}

/** The fixed identity of one account being set up, kept across retries. */
export interface ProvisioningPlan {
  ndid: string;
  hid: string;
  domain: string;
  ownerEmail: string;
  input: NewAccountInput;
}

/** Everything the steps read and write (Mongo in production, memory in tests). */
export interface AccountStore {
  /** the provisioning record of this account, created with `plan` the first time */
  claim(plan: ProvisioningPlan): Promise<{ hid: string; domain: string; done: ProvisioningStepName[] }>;
  markDone(ndid: string, step: ProvisioningStepName, at: Date): Promise<void>;

  profile(ndid: string): Promise<{ hotelName: string | null; hids: string[]; domain: string | null; subscriptionId: unknown } | null>;
  hidInUse(hid: string): Promise<boolean>;
  domainInUse(domain: string): Promise<boolean>;
  insertProfile(doc: Record<string, unknown>): Promise<void>;
  /** fills a profile left blank (no hotelName); false when it was not blank any more */
  fillBlankProfile(ndid: string, set: Record<string, unknown>): Promise<boolean>;
  setProfile(ndid: string, set: Record<string, unknown>): Promise<void>;

  hasWebsite(ndid: string): Promise<boolean>;
  insertWebsite(doc: Record<string, unknown>): Promise<void>;
  /** the website content of one location, or null */
  websiteLocation(ndid: string, hid: string): Promise<Record<string, unknown> | null>;
  setWebsiteLocation(ndid: string, hid: string, content: Record<string, unknown>): Promise<void>;

  hasEngine(ndid: string, hid: string): Promise<boolean>;
  insertEngine(doc: Record<string, unknown>): Promise<void>;
  engineDetails(ndid: string, hid: string): Promise<Record<string, unknown> | null>;

  hasOta(ndid: string, hid: string): Promise<boolean>;
  insertOta(doc: Record<string, unknown>): Promise<void>;

  hasLinks(ndid: string): Promise<boolean>;
  /** Zucks_hotellinks with id = the highest id + 1, as nexon does */
  insertLinks(doc: { ndid: string; websiteLink: string; bookingEngineLink: string; dashboardLink: string }): Promise<void>;
  links(ndid: string): Promise<{ websiteLink: string | null; bookingEngineLink: string | null } | null>;

  hasOtpRecord(ndid: string): Promise<boolean>;
  insertOtpRecord(ndid: string, otp: string): Promise<void>;

  subscriptionId(ndid: string): Promise<unknown>;
  activeAppIds(): Promise<unknown[]>;
  insertSubscription(doc: Record<string, unknown>): Promise<unknown>;

  /** Zucks_users.onboarding = true for everyone of the account */
  markOnboarded(ndid: string): Promise<void>;
  /** the owner's phone, only when they have none; true when it was filled */
  fillOwnerPhone(ndid: string, email: string, phone: string): Promise<boolean>;
  /** WhatsApp lead alerts to `phone` for a property that has no alert settings yet */
  seedAlerts(ndid: string, hid: string, phone: string): Promise<void>;
  recordOnboarding(doc: Record<string, unknown>): Promise<void>;
}
