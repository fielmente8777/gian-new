import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AuthContext } from "../../auth/index.js";
import { InMemoryUsers } from "../../auth/__tests__/fakes.js";
import { TeamAccess } from "../constants/team-access.js";
import { TeamDashboardService } from "../services/team-dashboard.service.js";
import { TeamMembersService } from "../services/team-members.service.js";
import { TeamSeatsService } from "../services/team-seats.service.js";
import { WelcomeEmailMessage } from "../services/welcome-email.mailer.js";
import { WelcomeEmailQueue } from "../services/welcome-email.queue.js";
import type { TeamSeatAllowance, TeamSeats } from "../types/team.types.js";
import { InMemoryActivity, InMemoryWelcomeEmails, RecordingMailer, silentLogger } from "./fakes.js";

const NDID = "tenant-1";
const HID = "11111111";

/** Pro bought with 0 extra users: 3 full users, `frontDesk` front-desk users. */
const pro = (frontDesk: number): TeamSeatAllowance => ({
  enforced: true,
  planName: "Pro",
  fullUsers: 3,
  frontDeskUsers: frontDesk,
  extraUserPrice: 499,
  frontDeskUserPrice: 149,
});

function setup(allowance: TeamSeatAllowance) {
  const users = new InMemoryUsers();
  const owner = users.add({ email: "owner@hotel.com", ndid: NDID, isAdmin: true });
  const emails = new InMemoryWelcomeEmails();
  const activity = new InMemoryActivity();
  const queue = new WelcomeEmailQueue(emails, new RecordingMailer(), new WelcomeEmailMessage("https://d.test"), silentLogger, {
    gapMs: 1,
    mode: "hand_off",
  });
  const members = new TeamMembersService(users, queue, emails, activity);
  const hotels = async () => ({ hotelName: "Lake View", properties: [{ hid: HID, name: "Lake View" }] });
  const seats = new TeamSeatsService(users, async () => allowance);
  const service = new TeamDashboardService(members, users, hotels, activity, () => new Date(), seats);
  const ctx = new AuthContext({
    userId: owner.id,
    ndid: NDID,
    email: "owner@hotel.com",
    role: "superadmin",
    isAdmin: true,
    perms: [],
    props: [],
    isStaff: false,
    actor: null,
    source: "legacy",
    sessionId: null,
  } as never);
  const add = (email: string, areas: string[]) =>
    service.addMembers(
      ctx,
      [{ name: "Riya", email, phone: "9876543210", password: "secret123", locations: [{ hid: HID, areas: areas as never }] }],
      { sendWelcome: false, checkOnly: false },
    );
  return { service, ctx, add, users };
}

describe("TeamAccess.kindOf", () => {
  it("only front desk and reservation desk on every property = a front-desk user", () => {
    assert.equal(TeamAccess.kindOf(false, [{ areas: ["front_desk"] }, { areas: ["reservations", "front_desk"] }]), "front_desk");
    assert.equal(TeamAccess.kindOf(false, [{ areas: ["front_desk"] }, { areas: ["leads"] }]), "full");
    assert.equal(TeamAccess.kindOf(false, [{ areas: [] }]), "full");
    assert.equal(TeamAccess.kindOf(true, [{ areas: ["front_desk"] }]), "full");
  });
});

describe("TeamSeatsService.problem", () => {
  const seats = (full: [number, number], frontDesk: [number, number], enforced = true): TeamSeats => ({
    enforced,
    planName: "Pro",
    full: { allowed: full[0], used: full[1] },
    frontDesk: { allowed: frontDesk[0], used: frontDesk[1] },
    extraUserPrice: 499,
    frontDeskUserPrice: 149,
  });

  it("refuses a full user past the plan's full users", () => {
    assert.equal(TeamSeatsService.problem(seats([3, 2], [0, 0]), { full: 1, frontDesk: 0 }), null);
    assert.equal(TeamSeatsService.problem(seats([3, 3], [0, 0]), { full: 1, frontDesk: 0 })?.code, "TEAM_SEATS_FULL");
  });

  it("a front-desk user may take a free full-user place, never the other way round", () => {
    assert.equal(TeamSeatsService.problem(seats([3, 2], [0, 0]), { full: 0, frontDesk: 1 }), null);
    assert.equal(TeamSeatsService.problem(seats([3, 3], [0, 0]), { full: 0, frontDesk: 1 })?.code, "TEAM_SEATS_FULL");
    assert.equal(TeamSeatsService.problem(seats([3, 3], [5, 0]), { full: 1, frontDesk: 0 })?.code, "TEAM_SEATS_FULL");
  });

  it("checks nothing when not enforced, for unlimited plans, or when nobody is added", () => {
    assert.equal(TeamSeatsService.problem(seats([3, 9], [0, 9], false), { full: 1, frontDesk: 1 }), null);
    assert.equal(TeamSeatsService.problem(seats([-1, 40], [-1, 40]), { full: 1, frontDesk: 1 }), null);
    assert.equal(TeamSeatsService.problem(seats([3, 9], [0, 0]), { full: 0, frontDesk: 0 }), null);
  });
});

describe("TeamDashboardService seats", () => {
  it("counts the owner as a full user and front-desk-only members as front-desk users", async () => {
    const { service, ctx, add } = setup(pro(2));
    await add("desk@x.test", ["front_desk", "reservations"]);
    await add("sales@x.test", ["leads"]);
    const seats = await service.seats(ctx);
    assert.deepEqual(seats.full, { allowed: 3, used: 2 });
    assert.deepEqual(seats.frontDesk, { allowed: 2, used: 1 });
  });

  it("stops the dashboard adding a 4th full user on Pro, before anything is saved", async () => {
    const { add, users } = setup(pro(0));
    await add("a@x.test", ["leads"]);
    await add("b@x.test", ["leads"]);
    await assert.rejects(add("c@x.test", ["leads"]), { code: "TEAM_SEATS_FULL" });
    assert.equal((await users.listByNdid(NDID)).length, 3);
  });

  it("an edit that turns a front-desk user into a full user needs a free place", async () => {
    const { service, ctx, add } = setup(pro(1));
    await add("a@x.test", ["leads"]);
    await add("b@x.test", ["leads"]);
    const desk = (await add("desk@x.test", ["front_desk"])).created[0]!;
    await assert.rejects(service.updateMember(ctx, desk.id, { locations: [{ hid: HID, areas: ["front_desk", "leads"] }] }), {
      code: "TEAM_SEATS_FULL",
    });
    // staying a front-desk user is always fine
    const kept = await service.updateMember(ctx, desk.id, { locations: [{ hid: HID, areas: ["front_desk", "reservations"] }] });
    assert.equal(kept.kind, "front_desk");
  });

  it("a team manager's edit keeps the areas they can't give themselves", async () => {
    const { service, add, users } = setup({ ...pro(5), enforced: false });
    const member = (await add("m@x.test", ["leads", "seo"])).created[0]!;
    const manager = (await add("boss@x.test", ["team", "leads"])).created[0]!;
    const managerCtx = new AuthContext({
      userId: manager.id,
      ndid: NDID,
      email: "boss@x.test",
      role: "admin",
      isAdmin: false,
      perms: [],
      props: [{ hid: HID, perms: ["usermanagement", "enquiriesManagement", "leadgenform"] }],
      isStaff: false,
      actor: null,
      source: "legacy",
      sessionId: null,
    } as never);
    const after = await service.updateMember(managerCtx, member.id, { locations: [{ hid: HID, areas: ["team"] }] });
    // leads dropped (the manager can give it), seo kept (they can't)
    assert.deepEqual([...after.locations[0]!.areas].sort(), ["seo", "team"]);
    await service.removeMember(managerCtx, member.id);
    assert.equal((await users.listByNdid(NDID)).some((u) => u.email === "m@x.test"), false);
  });
});
