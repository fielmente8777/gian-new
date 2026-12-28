import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { AppError } from "../../../shared/errors/app-error.js";
import { AuthContext } from "../../auth/index.js";
import { HomeLayoutService } from "../services/home-layout.service.js";
import { HOME_SECTIONS } from "../types/home-layout.types.js";
import { InMemoryHomeLayouts } from "./fakes.js";

const VILLA = "11111111";
const OTHER = "22222222";
const NOW = new Date("2026-12-24T10:00:00.000Z");

const auth = ({ isAdmin = true, props = [] as string[], actor = null as { sub: string; email: string } | null } = {}) =>
  new AuthContext({
    userId: "u1",
    ndid: "villa",
    email: "owner@villa.test",
    role: isAdmin ? "Admin" : "Staff",
    isAdmin,
    perms: [],
    props: props.map((hid) => ({ hid, perms: [] })),
    isStaff: false,
    actor,
    source: "access",
    sessionId: null,
  });

describe("home layout", () => {
  let store: InMemoryHomeLayouts;
  let service: HomeLayoutService;

  beforeEach(() => {
    store = new InMemoryHomeLayouts();
    service = new HomeLayoutService(store, () => NOW);
  });

  it("nothing saved: automatic, every block visible in the default order", async () => {
    const view = await service.view(auth(), VILLA);
    assert.equal(view.saved, false);
    assert.equal(view.headline, null);
    assert.deepEqual(view.sections.map((s) => s.key), [...HOME_SECTIONS]);
    assert.ok(view.sections.every((s) => s.visible));
    assert.equal(view.canChange, true);
  });

  it("saves Google Ads on top for one property only; blocks left out are added hidden", async () => {
    const view = await service.save(auth({ actor: { sub: "s1", email: "staff@eazotel.test" } }), VILLA, {
      headline: "google_ads",
      sections: [
        { key: "google_ads", visible: true },
        { key: "website", visible: true },
        { key: "leads", visible: false },
      ],
    });
    assert.equal(view.saved, true);
    assert.equal(view.headline, "google_ads");
    assert.deepEqual(view.sections.slice(0, 3).map((s) => s.key), ["google_ads", "website", "leads"]);
    assert.equal(view.sections.length, HOME_SECTIONS.length);
    assert.ok(view.sections.slice(2).every((s) => !s.visible));
    assert.deepEqual(view.updatedBy, { email: "owner@villa.test", staffEmail: "staff@eazotel.test" });
    assert.deepEqual(view.updatedAt, NOW);
    assert.equal((await service.view(auth(), OTHER)).saved, false);
  });

  it("refuses a block twice or nothing visible; reset goes back to automatic", async () => {
    await assert.rejects(
      service.save(auth(), VILLA, { headline: null, sections: [{ key: "email", visible: true }, { key: "email", visible: false }] }),
      (e: AppError) => e.code === "HOME_LAYOUT_INVALID",
    );
    await assert.rejects(
      service.save(auth(), VILLA, { headline: null, sections: [{ key: "email", visible: false }] }),
      (e: AppError) => e.code === "HOME_LAYOUT_INVALID",
    );
    await service.save(auth(), VILLA, { headline: "email", sections: [{ key: "email", visible: true }] });
    const reset = await service.reset(auth(), VILLA);
    assert.equal(reset.saved, false);
    assert.equal(store.rows.length, 0);
  });

  it("team members read their properties but can't change them; other properties are closed", async () => {
    const member = auth({ isAdmin: false, props: [VILLA] });
    assert.equal((await service.view(member, VILLA)).canChange, false);
    await assert.rejects(
      service.save(member, VILLA, { headline: null, sections: [{ key: "leads", visible: true }] }),
      (e: AppError) => e.code === "HOME_LAYOUT_OWNER_ONLY",
    );
    await assert.rejects(service.view(member, OTHER), (e: AppError) => e.code === "PROPERTY_ACCESS_DENIED");
  });

  it("an old saved row with an unknown block keeps the known ones", () => {
    const sections = HomeLayoutService.complete([
      { key: "calls", visible: true },
      { key: "gone" as never, visible: true },
      { key: "calls", visible: false },
    ]);
    assert.deepEqual(sections[0], { key: "calls", visible: true });
    assert.equal(sections.length, HOME_SECTIONS.length);
  });
});
