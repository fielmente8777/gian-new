/** One kind of business a client can be (hotel, resort, travel company ...). */
export interface BusinessCategory {
  /** stable id stored on the profile (Zucks_profile.businessCategory), e.g. "travel_company" */
  code: string;
  name: string;
  /** false: hidden from the lists to pick from; clients that have it keep it */
  isActive: boolean;
  sortOrder: number;
  /** seed: one of the defaults; staff: added in the admin console; client: typed under "Other" */
  addedBy: { kind: "seed" | "staff" | "client"; email: string | null; ndid: string | null };
  createdAt: Date | null;
}

export interface NewBusinessCategory {
  code: string;
  name: string;
  sortOrder: number;
  addedBy: BusinessCategory["addedBy"];
}

/** business_categories, faked in tests. */
export interface BusinessCategoryStore {
  /** every category, in sortOrder then name */
  all(): Promise<BusinessCategory[]>;
  findByCode(code: string): Promise<BusinessCategory | null>;
  /** case- and space-insensitive name match */
  findByName(name: string): Promise<BusinessCategory | null>;
  /** creates it; when the code exists already, answers the existing one unchanged */
  insert(category: NewBusinessCategory): Promise<BusinessCategory>;
  update(code: string, changes: Partial<Pick<BusinessCategory, "name" | "isActive" | "sortOrder">>): Promise<BusinessCategory | null>;
  /** adds the defaults that are missing (never changes ones staff edited) */
  seed(defaults: NewBusinessCategory[]): Promise<void>;
}

/** Choosing a category: one from the list, or a new name typed under "Other". */
export type CategoryChoice = { code: string } | { name: string };

/** What other modules (the admin console, onboarding later) may do with categories. */
export interface BusinessCategoriesPort {
  /** the categories a client can pick (active only), or every one for staff */
  list(options?: { includeInactive?: boolean }): Promise<BusinessCategory[]>;
  /**
   * The category for a choice: an existing code (active, unless `allowInactive`), or a typed name,
   * which reuses a category of the same name or adds a new one (`addedBy`).
   */
  resolve(choice: CategoryChoice, addedBy: BusinessCategory["addedBy"], options?: { allowInactive?: boolean }): Promise<BusinessCategory>;
  create(name: string, addedBy: BusinessCategory["addedBy"], sortOrder?: number): Promise<BusinessCategory>;
  update(code: string, changes: Partial<Pick<BusinessCategory, "name" | "isActive" | "sortOrder">>): Promise<BusinessCategory>;
}
