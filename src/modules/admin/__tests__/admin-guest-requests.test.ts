import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { GrmPropertySummary, GuestRequestDoc, GuestRequestsPort, RequestStatus } from "../../guest-requests/index.js";
import type { ProfileRecord } from "../../profiles/index.js";
import type { AdminAuditService } from "../services/admin-audit.service.js";
import { AdminGuestRequestsService } from "../services/admin-guest-requests.service.js";
import type { AdminRecord, NewAdminAuditEntry } from "../types/admin.types.js";

// Staff see GRM across clients and handle a hotel's requests: only inside their properties, changes logged.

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

const row = (ndid: string, hid: string, pending: number): GrmPropertySummary => ({
  ndid, hid, requests: pending + 1, pending, inProgress: 0, completed: 1, cancelled: 0, lastRequestAt: null, emergencies: 0, lastEmergencyAt: null,
});

class FakeGrm implements GuestRequestsPort {
  doc: GuestRequestDoc = {
    ndid: "acct-1", hid: "111", requestId: "r1", guestName: "Asha", guestPhoneNumber: "900", roomNumber: "101", roomType: "Deluxe",
    requestedItems: [], specialRequest: "Water", status: "Pending", createdAt: new Date(), updatedAt: new Date(),
  };
  async list() {
    return { items: [this.doc], page: 1, limit: 50, total: 1 };
  }
  async setStatus(_n: string, _h: string, requestId: string, status: RequestStatus) {
    if (requestId !== "r1") throw Object.assign(new Error("not found"), { code: "REQUEST_NOT_FOUND" });
    this.doc = { ...this.doc, status };
    return this.doc;
  }
  async emergencies() {
    return [];
  }
  async feedbackList() {
    return { items: [], page: 1, limit: 50, total: 0, average: null };
  }
  async summary() {
    return [row("acct-1", "111", 3), row("acct-1", "222", 1), row("gone", "9", 0)];
  }
}

const setup = () => {
  const grm = new FakeGrm();
  const logged: NewAdminAuditEntry[] = [];
  const audit = { record: async (e: NewAdminAuditEntry) => void logged.push(e) } as unknown as AdminAuditService;
  const service = new AdminGuestRequestsService({ findByNdid: async (n) => (n === profile.ndid ? profile : null) }, grm, audit);
  return { grm, logged, service };
};

describe("admin: GRM", () => {
  it("the overview names each hotel and property, and shows staff only their properties", async () => {
    const { service } = setup();
    const all = await service.summary(admin("super_admin"));
    assert.deepEqual(all.map((r) => [r.hotelName, r.property, r.pending]), [["Sea View", "Beach", 3], ["Sea View", "Hills", 1], [null, null, 0]]);
    const mine = await service.summary(admin("admin", [{ ndid: "acct-1", hid: "222" }]));
    assert.deepEqual(mine.map((r) => r.hid), ["222"]);
  });

  it("reads a property's requests only inside the staff member's properties", async () => {
    const { service } = setup();
    const assigned = admin("admin", [{ ndid: "acct-1", hid: "111" }]);
    assert.equal((await service.requests(assigned, "acct-1", "111", { page: 1, limit: 50 })).total, 1);
    await assert.rejects(service.requests(assigned, "acct-1", "222", { page: 1, limit: 50 }), { code: "PROPERTY_NOT_FOUND" });
    await assert.rejects(service.emergencies(admin("admin"), "acct-1", "111", 10), { code: "CLIENT_NOT_FOUND" });
  });

  it("logs a status change made for the hotel", async () => {
    const { service, logged } = setup();
    const done = await service.setStatus(admin("super_admin"), "acct-1", "111", "r1", "Completed", "10.0.0.1");
    assert.equal(done.status, "Completed");
    assert.equal(logged[0]?.action, "client.grm_request_changed");
    assert.deepEqual(logged[0]?.details, { hotelName: "Sea View", hid: "111", property: "Beach", requestId: "r1", room: "101", status: "Completed" });
    await assert.rejects(service.setStatus(admin("super_admin"), "acct-1", "111", "nope", "Completed"), { code: "REQUEST_NOT_FOUND" });
    assert.equal(logged.length, 1);
  });
});
