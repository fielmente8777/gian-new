import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { AppError } from "../../../shared/errors/app-error.js";
import { AuthContext } from "../../auth/index.js";
import { InMemoryProfiles } from "../../profiles/__tests__/fakes.js";
import { BusinessCategoriesService } from "../services/business-categories.service.js";
import { ClientCategoryService } from "../services/client-category.service.js";
import { InMemoryBusinessCategories } from "./fakes.js";

const auth = (isAdmin: boolean) =>
  new AuthContext({
    userId: "u1",
    ndid: "travel",
    email: "owner@travel.test",
    role: isAdmin ? "Admin" : "Staff",
    isAdmin,
    perms: [],
    props: [],
    isStaff: false,
    actor: null,
    source: "access",
    sessionId: null,
  });

describe("business categories", () => {
  let store: InMemoryBusinessCategories;
  let service: BusinessCategoriesService;
  let profiles: InMemoryProfiles;
  let client: ClientCategoryService;

  beforeEach(async () => {
    store = new InMemoryBusinessCategories();
    service = new BusinessCategoriesService(store);
    await service.seedDefaults();
    profiles = new InMemoryProfiles();
    profiles.add("travel", "Wander Trails");
    client = new ClientCategoryService(service, profiles);
  });

  it("seeds the defaults once, in order, keeping staff's edits", async () => {
    const first = await service.list();
    assert.equal(first[0]!.code, "hotel");
    assert.ok(first.some((c) => c.code === "travel_company"));
    await service.update("hotel", { name: "Hotels" });
    await service.seedDefaults();
    assert.equal((await service.list()).length, first.length);
    assert.equal((await service.list())[0]!.name, "Hotels");
  });

  it("a client picks from the list; 'Other' adds a category for everyone, reused by name", async () => {
    const view = await client.set(auth(true), { code: "travel_company" });
    assert.equal(view.current?.code, "travel_company");
    assert.equal((await profiles.findByNdid("travel"))?.businessCategory, "travel_company");

    const other = await client.set(auth(true), { name: "  Adventure   Camps " });
    assert.equal(other.current?.code, "adventure_camps");
    assert.equal(other.current?.name, "Adventure Camps");
    assert.deepEqual(other.current?.addedBy, { kind: "client", email: "owner@travel.test", ndid: "travel" });
    assert.ok(other.categories.some((c) => c.code === "adventure_camps"));
    // the same name again (any case) is the same category, not a second one
    await client.set(auth(true), { name: "adventure camps" });
    assert.equal(store.rows.filter((c) => c.name === "Adventure Camps").length, 1);
  });

  it("only the owner or an admin changes it; hidden categories can't be picked but stay with clients", async () => {
    await assert.rejects(client.set(auth(false), { code: "hotel" }), (e: AppError) => e.code === "BUSINESS_CATEGORY_OWNER_ONLY");
    await client.set(auth(true), { code: "hostel" });
    await service.update("hostel", { isActive: false });
    const view = await client.view(auth(true));
    assert.equal(view.current?.code, "hostel");
    assert.ok(!view.categories.some((c) => c.code === "hostel"));
    await assert.rejects(client.set(auth(true), { code: "hostel" }), (e: AppError) => e.code === "BUSINESS_CATEGORY_NOT_FOUND");
  });

  it("staff can't add or rename to a name that exists; codes never clash", async () => {
    await assert.rejects(service.create("travel company", { kind: "staff", email: "s@e.test", ndid: null }), (e: AppError) => e.status === 409);
    await assert.rejects(service.update("villa", { name: "RESORT" }), (e: AppError) => e.status === 409);
    await service.update("hotel", { name: "Hotel (city)" });
    const again = await service.create("Hotel", { kind: "staff", email: "s@e.test", ndid: null });
    assert.equal(again.code, "hotel_2");
    assert.equal(BusinessCategoriesService.codeFor("Travel & Tours Co."), "travel_tours_co");
  });
});
