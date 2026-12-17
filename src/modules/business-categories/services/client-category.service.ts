import type { AuthContext } from "../../auth/index.js";
import type { ProfilesPort } from "../../profiles/index.js";
import { BusinessCategoryOwnerOnlyError } from "../errors/business-categories.errors.js";
import type { BusinessCategory, CategoryChoice } from "../types/business-categories.types.js";
import type { BusinessCategoriesService } from "./business-categories.service.js";

export interface ClientCategoryView {
  /** the client's category; null: not chosen yet */
  current: BusinessCategory | null;
  /** what the client can pick from (active categories) */
  categories: BusinessCategory[];
  canChange: boolean;
}

/** The hotel dashboard's "Business category" (Settings › Profile): the signed-in client's own. */
export class ClientCategoryService {
  constructor(
    private readonly categories: BusinessCategoriesService,
    private readonly profiles: Pick<ProfilesPort, "findByNdid" | "setBusinessCategory">,
  ) {}

  async view(auth: AuthContext): Promise<ClientCategoryView> {
    const [profile, all] = await Promise.all([
      this.profiles.findByNdid(auth.ndid),
      this.categories.list({ includeInactive: true }),
    ]);
    const code = profile?.businessCategory ?? null;
    return {
      // a hidden category the client already has still shows as theirs
      current: (code && all.find((c) => c.code === code)) || null,
      categories: all.filter((c) => c.isActive),
      canChange: auth.isAdmin,
    };
  }

  async set(auth: AuthContext, choice: CategoryChoice): Promise<ClientCategoryView> {
    if (!auth.isAdmin) throw new BusinessCategoryOwnerOnlyError();
    const category = await this.categories.resolve(choice, { kind: "client", email: auth.email, ndid: auth.ndid });
    await this.profiles.setBusinessCategory(auth.ndid, category.code);
    return this.view(auth);
  }
}
