import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ProfileRecord } from "../../profiles/index.js";
import type { SubscriptionRecord } from "../../subscriptions/index.js";
import { ClientNotFoundError } from "../errors/admin.errors.js";
import { MemoryClientProducts } from "../repositories/client-products.repository.js";
import type { AdminAuditService } from "../services/admin-audit.service.js";
import { AdminClientProductsService } from "../services/admin-client-products.service.js";
import type { AdminClientsService } from "../services/admin-clients.service.js";
import type { AdminRecord, NewAdminAuditEntry } from "../types/admin.types.js";

// The Products screen: a record of what each client really uses, next to its plan and paid
// add-ons. Saving only writes the record (and the activity log).

const profile = (ndid: string, hotelName: string): ProfileRecord => ({
  ndid,
  hotelName,
  hotelDescription: null,
  hotelEmail: `${ndid}@example.com`,
  hotelPhone: null,
  marketingEmail: null,
  domain: null,
  currency: "INR",
  isVerified: true,
  plan: null,
  onboardedAt: null,
  businessCategory: null,
  properties: [{ hid: "111", name: hotelName, city: null, state: null, country: null, pinCode: null }],
});

const staff: AdminRecord = {
  id: "a1",
  email: "ops@eazotel.com",
  name: "Ops",
  role: "super_admin",
  status: "active",
  googleId: null,
  advancedPermissions: [],
  assignedProperties: [],
  lastLoginAt: null,
};

const now = new Date("2026-12-08T10:00:00Z");

const setup = () => {
  const profiles = [profile("b", "Zen Stay"), profile("a", "Alpine Inn")];
  const clients = {
    list: async (_admin: AdminRecord, q: { after?: string }) =>
      q.after ? { items: [], nextCursor: null } : { items: profiles, nextCursor: null },
    get: async (_admin: AdminRecord, ndid: string) => {
      const p = profiles.find((x) => x.ndid === ndid);
      if (!p) throw new ClientNotFoundError();
      return { profile: p, owner: null, trash: null };
    },
  } as unknown as Pick<AdminClientsService, "list" | "get">;
  const sub = {
    ndid: "a",
    plan: { id: "p", name: "Enterprise", price: 0 },
    status: "ACTIVE",
    apps: [
      { appId: "1", name: "Booking", code: "booking_engine", isTrial: false, startDate: now, endDate: new Date("2027-01-01") },
      { appId: "2", name: "Eazbot", code: "eazbot", isTrial: false, startDate: now, endDate: new Date("2026-01-01") },
    ],
  } as unknown as SubscriptionRecord;
  const subscriptions = { list: async () => ({ items: [{ ...sub, state: "active" as const }], total: 1, counts: {} as never }) };
  const store = new MemoryClientProducts();
  const logged: NewAdminAuditEntry[] = [];
  const audit = { record: async (e: NewAdminAuditEntry) => void logged.push(e) } as unknown as AdminAuditService;
  const service = new AdminClientProductsService(clients, subscriptions, store, audit, () => now);
  return { service, store, logged };
};

describe("admin: client products record", () => {
  it("lists every client by name with its plan, paid add-ons still running, and the ticks", async () => {
    const { service, store } = setup();
    await store.save("a", ["website"], "uses our site only", "x", now);
    const page = await service.list(staff, "clients");
    assert.ok(page.products.some((p) => p.key === "booking_engine"));
    assert.deepEqual(
      page.clients.map((c) => [c.ndid, c.plan, c.paidApps, c.products, c.note]),
      [
        ["a", "Enterprise", ["booking_engine"], ["website"], "uses our site only"],
        ["b", null, [], [], ""],
      ],
    );
  });

  it("saves the ticks in catalogue order, logs what changed, and nothing when unchanged", async () => {
    const { service, logged } = setup();
    const saved = await service.save(staff, "a", { products: ["whatsapp", "website"], note: "  call Monday " }, "10.0.0.1");
    assert.deepEqual(saved.products, ["website", "whatsapp"]);
    assert.equal(saved.note, "call Monday");
    assert.equal(logged.length, 1);
    assert.equal(logged[0]!.action, "client.products_changed");
    assert.deepEqual(logged[0]!.details, { hotelName: "Alpine Inn", added: ["website", "whatsapp"], removed: [] });

    await service.save(staff, "a", { products: ["website", "whatsapp"], note: "call Monday" });
    assert.equal(logged.length, 1);
    await service.save(staff, "a", { products: ["website"], note: "call Monday" });
    assert.deepEqual(logged[1]!.details, { hotelName: "Alpine Inn", added: [], removed: ["whatsapp"] });
  });

  it("a client outside someone's properties is not found", async () => {
    const { service } = setup();
    await assert.rejects(service.save(staff, "zzz", { products: [], note: "" }), { code: "CLIENT_NOT_FOUND" });
  });
});
