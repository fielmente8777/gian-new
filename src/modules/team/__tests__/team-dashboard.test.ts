import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AuthContext } from "../../auth/index.js";
import { InMemoryUsers } from "../../auth/__tests__/fakes.js";
import { TeamDashboardService } from "../services/team-dashboard.service.js";
import { TeamMembersService } from "../services/team-members.service.js";
import { WelcomeEmailMessage } from "../services/welcome-email.mailer.js";
import { WelcomeEmailQueue } from "../services/welcome-email.queue.js";
import { InMemoryActivity, InMemoryWelcomeEmails, RecordingMailer, silentLogger } from "./fakes.js";

const NDID = "tenant-1";

function setup() {
  const users = new InMemoryUsers();
  const owner = users.add({ email: "owner@hotel.com", ndid: NDID, isAdmin: true });
  const helper = users.add({ email: "lead@hotel.com", ndid: NDID, isAdmin: false });
  const emails = new InMemoryWelcomeEmails();
  const activity = new InMemoryActivity();
  const queue = new WelcomeEmailQueue(emails, new RecordingMailer(), new WelcomeEmailMessage("https://d.test"), silentLogger, {
    gapMs: 1,
    mode: "hand_off",
  });
  const members = new TeamMembersService(users, queue, emails, activity);
  const hotels = async () => ({
    hotelName: "Lake Group",
    properties: [
      { hid: "11111111", name: "Lake View" },
      { hid: "22222222", name: "Hill Top" },
    ],
  });
  const service = new TeamDashboardService(members, users, hotels, activity);
  const ctx = (userId: string, isAdmin: boolean, props: { hid: string; perms: string[] }[]) =>
    new AuthContext({
      userId,
      ndid: NDID,
      email: "x@hotel.com",
      role: isAdmin ? "superadmin" : "admin",
      isAdmin,
      perms: [],
      props,
      isStaff: false,
      actor: null,
      source: "legacy",
      sessionId: null,
    } as never);
  return { users, owner, helper, service, ctx, activity };
}

const row = (email: string, hid: string, areas: string[]) => ({
  name: "Riya",
  email,
  phone: "9876543210",
  password: "secret123",
  locations: [{ hid, areas: areas as never }],
});

describe("TeamDashboardService (the hotel dashboard's Add several)", () => {
  it("an admin may give every property and area", async () => {
    const { service, ctx, owner } = setup();
    const options = await service.addOptions(ctx(owner.id, true, []));
    assert.equal(options.properties.length, 2);
    assert.ok(options.areas.length > 10);
  });

  it("a team member with Team management only gives their own properties and areas", async () => {
    const { service, ctx, helper, users } = setup();
    const me = ctx(helper.id, false, [{ hid: "11111111", perms: ["usermanagement", "enquiriesManagement"] }]);
    const options = await service.addOptions(me);
    assert.deepEqual(options.properties.map((p) => p.hid), ["11111111"]);
    assert.deepEqual(options.areas.map((a) => a.id).sort(), ["leads", "team"]);

    await assert.rejects(service.addMembers(me, [row("a@x.test", "11111111", ["seo"])], { sendWelcome: false, checkOnly: false }), {
      code: "TEAM_MEMBER_INVALID",
    });
    const other = await service.addMembers(me, [row("a@x.test", "22222222", ["leads"])], { sendWelcome: false, checkOnly: false });
    assert.equal(other.rejected, true);

    const ok = await service.addMembers(me, [row("a@x.test", "11111111", ["leads"])], { sendWelcome: true, checkOnly: false });
    assert.equal(ok.created.length, 1);
    assert.equal(ok.created[0]!.welcomeEmail, "queued");
    assert.ok((await users.listByNdid(NDID)).some((u) => u.email === "a@x.test"));
  });

  it("the hotel's log shows only its own team, never Eazotel staff", async () => {
    const { service, ctx, owner, helper, activity } = setup();
    const at = new Date();
    await activity.create(
      [
        { ndid: NDID, hid: null, actor: { kind: "staff", id: "s1", email: "ops@eazotel.com", name: null }, source: "admin", action: "team.member_added", summary: "Added", details: null, ip: null, at },
        { ndid: NDID, hid: null, actor: { kind: "staff", id: null, email: "ops@eazotel.com", name: null }, source: "dashboard", action: "dashboard.action", summary: null, details: null, ip: null, at },
        { ndid: NDID, hid: null, actor: { kind: "member", id: owner.id, email: "owner@hotel.com", name: null }, source: "dashboard", action: "member.signed_in", summary: null, details: null, ip: null, at },
        { ndid: NDID, hid: null, actor: { kind: "member", id: helper.id, email: "lead@hotel.com", name: null }, source: "dashboard", action: "dashboard.action", summary: null, details: null, ip: null, at },
      ],
      at,
    );
    const me = ctx(owner.id, true, []);
    const all = await service.list(me, 50);
    assert.deepEqual(all.items.map((i) => i.actor.kind), ["member", "member"]);
    const one = await service.list(me, 50, undefined, helper.id);
    assert.deepEqual(one.items.map((i) => i.actor.email), ["lead@hotel.com"]);
  });

  it("someone without Team management can't add anyone", async () => {
    const { service, ctx, helper } = setup();
    await assert.rejects(service.addOptions(ctx(helper.id, false, [{ hid: "11111111", perms: ["cms"] }])), {
      code: "PERMISSION_DENIED",
    });
  });
});

describe("TeamDashboardService.report (what the dashboard says its user did)", () => {
  const staffCtx = (ownerId: string) =>
    new AuthContext({
      userId: ownerId,
      ndid: NDID,
      email: "owner@hotel.com",
      role: "superadmin",
      isAdmin: true,
      perms: [],
      props: [],
      isStaff: false,
      actor: { sub: "admin-7", email: "sachin@eazotel.test" },
      source: "legacy",
      sessionId: null,
    } as never);
  const event = { action: "dashboard.action" as const, hid: "11111111", summary: "Opened lead Riya", details: { endpoint: "openLead" } };

  it("the hotel's own user goes to the hotel log", async () => {
    const { service, ctx, owner, activity } = setup();
    assert.equal(await service.report(ctx(owner.id, true, []), [event]), 1);
    assert.equal(activity.rows.length, 1);
    assert.equal(activity.rows[0]!.actor.kind, "member");
  });

  it("a staff member inside the account goes to the audit sink under their own name, not the owner's", async () => {
    const { users, owner, activity } = setup();
    const sent: { staff: unknown; account: unknown; count: number }[] = [];
    const members = new TeamMembersService(users, null as never, null as never, activity);
    const service = new TeamDashboardService(members, users, async () => null, activity, () => new Date(), undefined, async (staff, account, lines) => {
      sent.push({ staff, account, count: lines.length });
    });
    assert.equal(await service.report(staffCtx(owner.id), [event, event]), 2);
    assert.deepEqual(sent, [{ staff: { id: "admin-7", email: "sachin@eazotel.test" }, account: { ndid: NDID, email: "owner@hotel.com" }, count: 2 }]);
    assert.equal(activity.rows.length, 0);
  });
});
