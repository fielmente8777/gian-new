import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Request, RequestHandler } from "express";

import { AuthContext } from "../../auth/index.js";
import type { UserRecord } from "../../users/index.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type { AdminTokenService } from "../services/admin-token.service.js";
import type { AdminRecord } from "../types/admin.types.js";

const user = (email: string): UserRecord => ({
  id: "u1",
  ndid: "n1",
  email,
  displayName: null,
  userName: null,
  phone: null,
  role: "owner",
  isAdmin: true,
  isActive: true,
  googleId: "g1",
  scopes: [],
  locations: [],
  onboarding: false,
  createdAt: null,
});

const admin = (email: string, fields: Partial<AdminRecord> = {}): AdminRecord => ({
  id: `a-${email}`,
  email,
  name: null,
  role: "admin",
  status: "active",
  googleId: null,
  advancedPermissions: ["clients.open_account"],
  assignedProperties: [],
  lastLoginAt: null,
  ...fields,
});

const team = new Map<string, AdminRecord>([
  ["boss@fielmente.com", admin("boss@fielmente.com")],
  ["noperm@eazotel.com", admin("noperm@eazotel.com", { advancedPermissions: [] })],
  ["off@eazotel.com", admin("off@eazotel.com", { status: "disabled" as AdminRecord["status"] })],
]);

const middleware = new AdminAuthenticateMiddleware({} as AdminTokenService, {
  findById: async () => null,
  findByEmail: async (email) => team.get(email) ?? null,
}).requireStaffSignIn("clients.open_account");

/** Runs the check for a hotel login; the error code, or "ok" with the admin it found. */
async function check(email: string, staff: boolean): Promise<string> {
  const req = { auth: AuthContext.fromUser(user(email), "legacy", null, { staff }) } as unknown as Request;
  try {
    await (middleware as RequestHandler)(req, {} as never, () => undefined);
    return `ok ${req.admin?.email}`;
  } catch (err) {
    return (err as { code?: string }).code ?? String(err);
  }
}

describe("dashboard account switcher: who may switch", () => {
  it("lets in a staff login that is in the admin team with clients.open_account", async () => {
    assert.equal(await check("Boss@Fielmente.com", true), "ok boss@fielmente.com");
  });

  it("refuses hotel logins, staff outside the team, disabled staff and staff without the permission", async () => {
    assert.equal(await check("boss@fielmente.com", false), "ADMIN_NOT_ALLOWED");
    assert.equal(await check("someone@eazotel.com", true), "ADMIN_NOT_ALLOWED");
    assert.equal(await check("off@eazotel.com", true), "ADMIN_NOT_ALLOWED");
    assert.equal(await check("noperm@eazotel.com", true), "PERMISSION_DENIED");
  });
});
