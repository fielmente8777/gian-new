import type { BusinessCategoriesPort, BusinessCategory, CategoryChoice } from "../../business-categories/index.js";
import type { ProfilesPort } from "../../profiles/index.js";
import { ClientNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

export interface AdminCategoryView extends BusinessCategory {
  /** clients with this category (every client, whatever the staff member's scope) */
  clients: number;
}

export interface AdminCategoriesPage {
  categories: AdminCategoryView[];
  /** clients that haven't chosen a category */
  withoutCategory: number;
}

/**
 * Business categories in the admin console: the list (with how many clients have each), adding,
 * renaming, ordering and hiding them, and setting a client's category. Logged.
 */
export class AdminBusinessCategoriesService {
  constructor(
    private readonly categories: BusinessCategoriesPort,
    private readonly profiles: Pick<ProfilesPort, "findByNdid" | "setBusinessCategory" | "countByBusinessCategory">,
    private readonly audit: AdminAuditService,
  ) {}

  async page(): Promise<AdminCategoriesPage> {
    const [categories, counts] = await Promise.all([
      this.categories.list({ includeInactive: true }),
      this.profiles.countByBusinessCategory(),
    ]);
    return {
      categories: categories.map((c) => ({ ...c, clients: counts[c.code] ?? 0 })),
      withoutCategory: counts.none ?? 0,
    };
  }

  async create(admin: AdminRecord, name: string, sortOrder: number | undefined, ip?: string): Promise<BusinessCategory> {
    const created = await this.categories.create(name, { kind: "staff", email: admin.email, ndid: null }, sortOrder);
    await this.audit.record({
      action: "business_category.created",
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: created.code,
      details: { name: created.name },
      ip: ip ?? null,
    });
    return created;
  }

  async update(
    admin: AdminRecord,
    code: string,
    changes: Partial<Pick<BusinessCategory, "name" | "isActive" | "sortOrder">>,
    ip?: string,
  ): Promise<BusinessCategory> {
    const before = (await this.categories.list({ includeInactive: true })).find((c) => c.code === code) ?? null;
    const after = await this.categories.update(code, changes);
    const diff = Object.fromEntries(
      (Object.keys(changes) as (keyof typeof changes)[])
        .filter((k) => before?.[k] !== after[k])
        .map((k) => [k, { from: before?.[k] ?? null, to: after[k] }]),
    );
    if (Object.keys(diff).length) {
      await this.audit.record({
        action: "business_category.updated",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: code,
        changes: diff,
        details: { name: after.name },
        ip: ip ?? null,
      });
    }
    return after;
  }

  async setClientCategory(
    admin: AdminRecord,
    ndid: string,
    choice: CategoryChoice | null,
    ip?: string,
  ): Promise<{ ndid: string; businessCategory: BusinessCategory | null }> {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(ndid)) throw new ClientNotFoundError();
    const profile = await this.profiles.findByNdid(ndid);
    if (!profile) throw new ClientNotFoundError();
    // staff may give a hidden category on purpose; a typed name is added as staff's
    const category = choice
      ? await this.categories.resolve(choice, { kind: "staff", email: admin.email, ndid: null }, { allowInactive: true })
      : null;
    await this.profiles.setBusinessCategory(profile.ndid, category?.code ?? null);
    if ((profile.businessCategory ?? null) !== (category?.code ?? null)) {
      await this.audit.record({
        action: "client.business_category_changed",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        changes: { businessCategory: { from: profile.businessCategory, to: category?.code ?? null } },
        details: { hotelName: profile.hotelName, category: category?.name ?? null },
        ip: ip ?? null,
      });
    }
    return { ndid: profile.ndid, businessCategory: category };
  }
}
