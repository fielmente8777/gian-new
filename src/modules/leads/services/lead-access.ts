import { ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";
import type { LeadsProfile, LeadsStore } from "../types/leads.types.js";

/** The team permissions (Zucks_users accessScope flags) each area needs to change things. */
export const LEAD_PERMISSIONS = {
  enquiries: "enquiriesManagement",
  leadForms: "leadgenform",
  eazbot: "eazbot",
} as const;

/**
 * Who may do what. Anyone who can open a property reads its leads and tools; changing them needs
 * the area's permission on that property (an account admin has every one). nexon checked only
 * that the token belonged to the account; the menu already hid the areas a member lacks.
 */
export class LeadAccess {
  static read(ctx: AuthContext, hid: string): void {
    if (!ctx.canOpenProperty(hid)) throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
  }

  static write(ctx: AuthContext, hid: string, permission: string): void {
    LeadAccess.read(ctx, hid);
    if (!ctx.isAdmin && !ctx.can(permission, hid)) {
      throw new ForbiddenError("You don't have permission to change this", { code: "PERMISSION_DENIED" });
    }
  }

  /** the account's profile, and that `hid` is one of its properties (before creating anything for it) */
  static async ownProperty(store: LeadsStore, ndid: string, hid: string): Promise<LeadsProfile> {
    const profile = await store.profile(ndid);
    if (!profile?.hids.includes(hid)) throw new NotFoundError("This property is not part of the account", { code: "PROPERTY_NOT_FOUND" });
    return profile;
  }
}
