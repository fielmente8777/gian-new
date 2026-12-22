import {
  ADMIN_BASE_PERMISSIONS,
  ADMIN_ROLE_INFO,
  ALL_ADMIN_PERMISSIONS,
  type AdminPermission,
} from "../constants/admin-permissions.js";
import type { AdminRecord, AdminRole } from "../types/admin.types.js";

/** Answers "what may this staff member do, and where?". The one place these rules live. */
export class AdminPermissions {
  /** tech or super admin: every permission */
  static isSuperAdmin(admin: Pick<AdminRecord, "role">): boolean {
    return ADMIN_ROLE_INFO[admin.role]?.allPermissions === true;
  }

  static isTech(admin: Pick<AdminRecord, "role">): boolean {
    return admin.role === "tech";
  }

  /** tech and super admin: the team must keep at least two of them active */
  static isProtected(role: AdminRole): boolean {
    return ADMIN_ROLE_INFO[role]?.allPermissions === true;
  }

  static effective(admin: AdminRecord): AdminPermission[] {
    if (AdminPermissions.isSuperAdmin(admin)) return [...ALL_ADMIN_PERMISSIONS];
    return [...ADMIN_BASE_PERMISSIONS, ...admin.advancedPermissions];
  }

  static has(admin: AdminRecord, permission: AdminPermission): boolean {
    return AdminPermissions.effective(admin).includes(permission);
  }

  /** whether the role sees every client (tech, super admin, accounts, manager) */
  static seesAllClients(admin: Pick<AdminRecord, "role">): boolean {
    return ADMIN_ROLE_INFO[admin.role]?.allClients === true;
  }

  /**
   * The properties this person may see, as hids per client ndid. Null means every property
   * (roles that see every client). Otherwise a client shows once any of its properties is
   * assigned to them, and within it only their assigned properties.
   */
  static propertyScope(admin: AdminRecord): Map<string, Set<string>> | null {
    if (AdminPermissions.seesAllClients(admin)) return null;
    const scope = new Map<string, Set<string>>();
    for (const { ndid, hid } of admin.assignedProperties) {
      scope.set(ndid, (scope.get(ndid) ?? new Set()).add(hid));
    }
    return scope;
  }
}
