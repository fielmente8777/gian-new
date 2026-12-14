import {
  BusinessCategoryNameTakenError,
  BusinessCategoryNotFoundError,
} from "../errors/business-categories.errors.js";
import type {
  BusinessCategoriesPort,
  BusinessCategory,
  BusinessCategoryStore,
  CategoryChoice,
  NewBusinessCategory,
} from "../types/business-categories.types.js";

/**
 * The defaults, added when missing (staff can rename, reorder or hide them). The first six are
 * the onboarding's PROPERTY_CATEGORIES; the rest are businesses that aren't a hotel.
 */
export const DEFAULT_BUSINESS_CATEGORIES: readonly { code: string; name: string }[] = [
  { code: "hotel", name: "Hotel" },
  { code: "resort", name: "Resort" },
  { code: "homestay", name: "Homestay" },
  { code: "villa", name: "Villa" },
  { code: "boutique_stay", name: "Boutique Stay" },
  { code: "hostel", name: "Hostel" },
  { code: "guest_house", name: "Guest House" },
  { code: "serviced_apartment", name: "Serviced Apartment" },
  { code: "travel_company", name: "Travel Company" },
  { code: "tour_operator", name: "Tour Operator" },
  { code: "travel_agency", name: "Travel Agency" },
  { code: "restaurant", name: "Restaurant" },
];

/** Categories typed under "Other" sort after the defaults, in the order they were added. */
const ADDED_SORT_ORDER = 1000;

/**
 * Business categories: the list a client picks from (dashboard, admin console, onboarding), and
 * "Other", where a typed name becomes a new category for everyone (or reuses one of that name).
 */
export class BusinessCategoriesService implements BusinessCategoriesPort {
  constructor(private readonly store: BusinessCategoryStore) {}

  async seedDefaults(): Promise<void> {
    await this.store.seed(
      DEFAULT_BUSINESS_CATEGORIES.map((c, i) => ({
        ...c,
        sortOrder: (i + 1) * 10,
        addedBy: { kind: "seed", email: null, ndid: null },
      })),
    );
  }

  async list({ includeInactive = false }: { includeInactive?: boolean } = {}): Promise<BusinessCategory[]> {
    const all = await this.store.all();
    return includeInactive ? all : all.filter((c) => c.isActive);
  }

  async resolve(
    choice: CategoryChoice,
    addedBy: BusinessCategory["addedBy"],
    { allowInactive = false }: { allowInactive?: boolean } = {},
  ): Promise<BusinessCategory> {
    if ("code" in choice) {
      const found = await this.store.findByCode(choice.code);
      if (!found || (!found.isActive && !allowInactive)) throw new BusinessCategoryNotFoundError();
      return found;
    }
    // "Other": the same name (any case or spacing) is the same category
    const existing = await this.store.findByName(choice.name);
    if (existing) {
      if (!existing.isActive && !allowInactive) throw new BusinessCategoryNotFoundError();
      return existing;
    }
    return this.add(choice.name, addedBy, ADDED_SORT_ORDER);
  }

  async create(name: string, addedBy: BusinessCategory["addedBy"], sortOrder = ADDED_SORT_ORDER): Promise<BusinessCategory> {
    if (await this.store.findByName(name)) throw new BusinessCategoryNameTakenError(BusinessCategoriesService.clean(name));
    return this.add(name, addedBy, sortOrder);
  }

  async update(
    code: string,
    changes: Partial<Pick<BusinessCategory, "name" | "isActive" | "sortOrder">>,
  ): Promise<BusinessCategory> {
    if (changes.name !== undefined) {
      const same = await this.store.findByName(changes.name);
      if (same && same.code !== code) throw new BusinessCategoryNameTakenError(BusinessCategoriesService.clean(changes.name));
    }
    const updated = await this.store.update(code, changes);
    if (!updated) throw new BusinessCategoryNotFoundError();
    return updated;
  }

  /** "Travel & Tours Co." -> "travel_tours_co"; a number is added when the code is taken. */
  static codeFor(name: string): string {
    const base = name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32);
    return base || "category";
  }

  static clean(name: string): string {
    return name.trim().replace(/\s+/g, " ");
  }

  private async add(name: string, addedBy: BusinessCategory["addedBy"], sortOrder: number): Promise<BusinessCategory> {
    const base = BusinessCategoriesService.codeFor(name);
    let code = base;
    for (let n = 2; await this.store.findByCode(code); n++) code = `${base}_${n}`;
    const category: NewBusinessCategory = { code, name: BusinessCategoriesService.clean(name), sortOrder, addedBy };
    return this.store.insert(category);
  }
}
