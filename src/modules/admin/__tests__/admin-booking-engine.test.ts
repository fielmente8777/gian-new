import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { EngineSettingsPatch, EngineSettingsView, SettingsActor, SettingsAudience } from "../../booking-engine/index.js";
import type { ProfileRecord } from "../../profiles/index.js";
import type { AdminAuditService } from "../services/admin-audit.service.js";
import { AdminBookingEngineService } from "../services/admin-booking-engine.service.js";
import type { AdminRecord, NewAdminAuditEntry } from "../types/admin.types.js";

// Staff change a property's booking engine settings: only inside their properties, every change logged,
// the Razorpay secret never shown in the log.

const profile: ProfileRecord = {
  ndid: "acct-1",
  hotelName: "Sea View",
  hotelDescription: null,
  hotelEmail: "hotel@example.com",
  hotelPhone: null,
  marketingEmail: null,
  domain: null,
  currency: "INR",
  isVerified: true,
  plan: null,
  onboardedAt: null,
  businessCategory: null,
  properties: [
    { hid: "111", name: "Beach", city: null, state: null, country: null, pinCode: null },
    { hid: "222", name: "Hills", city: null, state: null, country: null, pinCode: null },
  ],
};

const admin = (role: AdminRecord["role"], assigned: { ndid: string; hid: string }[] = []): AdminRecord => ({
  id: "a1",
  email: "ops@eazotel.com",
  name: "Ops",
  role,
  status: "active",
  googleId: null,
  advancedPermissions: [],
  assignedProperties: assigned,
  lastLoginAt: null,
});

class FakeEngine {
  taxRate = 18;
  calls: { patch: EngineSettingsPatch; actor: SettingsActor; audience: SettingsAudience }[] = [];
  async view(ndid: string, hid: string, _audience: SettingsAudience): Promise<EngineSettingsView> {
    return { ndid, hid, taxRate: this.taxRate } as EngineSettingsView;
  }
  async update(ndid: string, hid: string, patch: EngineSettingsPatch, actor: SettingsActor, audience: SettingsAudience) {
    this.calls.push({ patch, actor, audience });
    const changed: string[] = [];
    if (patch.taxRate !== undefined && patch.taxRate !== this.taxRate) {
      this.taxRate = patch.taxRate;
      changed.push("taxRate");
    }
    if (patch.razorpayKeySecret) changed.push("razorpayKeySecret");
    return { settings: await this.view(ndid, hid, audience), changed };
  }
}

const setup = () => {
  const engine = new FakeEngine();
  const logged: NewAdminAuditEntry[] = [];
  const audit = { record: async (e: NewAdminAuditEntry) => void logged.push(e) } as unknown as AdminAuditService;
  const service = new AdminBookingEngineService({ findByNdid: async (n) => (n === profile.ndid ? profile : null) }, engine, audit);
  return { engine, logged, service };
};

describe("admin: booking engine settings", () => {
  it("staff see and change only the properties they hold", async () => {
    const { service } = setup();
    const assigned = admin("admin", [{ ndid: "acct-1", hid: "111" }]);
    assert.equal((await service.view(assigned, "acct-1", "111")).taxRate, 18);
    await assert.rejects(service.view(assigned, "acct-1", "222"), { code: "PROPERTY_NOT_FOUND" });
    await assert.rejects(service.view(assigned, "other", "111"), { code: "CLIENT_NOT_FOUND" });
    await assert.rejects(service.update(admin("admin"), "acct-1", "111", { taxRate: 5 }), { code: "CLIENT_NOT_FOUND" });
    // a super admin sees every client; a property the client doesn't have is not found
    assert.equal((await service.view(admin("super_admin"), "acct-1", "222")).hid, "222");
    await assert.rejects(service.view(admin("super_admin"), "acct-1", "999"), { code: "PROPERTY_NOT_FOUND" });
  });

  it("logs each change as staff, with the secret hidden; no change, no log", async () => {
    const { service, engine, logged } = setup();
    const staff = admin("super_admin");
    await service.update(staff, "acct-1", "111", { taxRate: 12, razorpayKeySecret: "abcdefghijklmnop1234" }, "10.0.0.1");
    assert.deepEqual(engine.calls[0]!.actor, { kind: "staff", id: "a1", email: "ops@eazotel.com" });
    assert.equal(logged.length, 1);
    assert.equal(logged[0]!.action, "client.booking_engine_changed");
    assert.deepEqual(logged[0]!.changes, { taxRate: { from: 18, to: 12 }, razorpayKeySecret: { from: "(hidden)", to: "(new secret)" } });
    assert.doesNotMatch(JSON.stringify(logged), /abcdefghijklmnop1234/);
    assert.deepEqual(logged[0]!.details, { hotelName: "Sea View", hid: "111", property: "Beach", fields: ["taxRate", "razorpayKeySecret"] });
    await service.update(staff, "acct-1", "111", { taxRate: 12 });
    assert.equal(logged.length, 1);
  });
});
