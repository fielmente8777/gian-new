import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { InMemoryUsers } from "../../auth/__tests__/fakes.js";
import { TeamAccess } from "../constants/team-access.js";
import { MemberFields } from "../services/member-fields.js";
import { TeamMembersService } from "../services/team-members.service.js";
import { WelcomeEmailMessage } from "../services/welcome-email.mailer.js";
import { WelcomeEmailQueue } from "../services/welcome-email.queue.js";
import type { ActivityActor, NewMemberInput } from "../types/team.types.js";
import { InMemoryActivity, InMemoryWelcomeEmails, RecordingMailer, silentLogger } from "./fakes.js";

const NDID = "tenant-1";
const PROPERTIES = [
  { hid: "11111111", name: "Lake View" },
  { hid: "22222222", name: "Hill Top" },
];
const STAFF: ActivityActor = { kind: "staff", id: "a1", email: "ops@eazotel.com", name: "Ops" };

function setup() {
  const users = new InMemoryUsers();
  const owner = users.add({ email: "owner@hotel.com", ndid: NDID, isAdmin: true });
  const emails = new InMemoryWelcomeEmails();
  const activity = new InMemoryActivity();
  const mailer = new RecordingMailer();
  const queue = new WelcomeEmailQueue(emails, mailer, new WelcomeEmailMessage("https://dashboard.eazotel.com"), silentLogger, {
    gapMs: 1,
  });
  const service = new TeamMembersService(users, queue, emails, activity);
  return { users, owner, emails, activity, mailer, queue, service };
}

const row = (overrides: Partial<NewMemberInput> = {}): NewMemberInput => ({
  name: "Riya Sharma",
  email: "Riya@Hotel.com",
  phone: "98765 43210",
  password: "secret123",
  locations: [{ hid: "11111111", areas: ["leads", "whatsapp"] }],
  ...overrides,
});

describe("MemberFields", () => {
  it("cleans email, name and phone the way the rest of Eazotel stores them", () => {
    assert.equal(MemberFields.email("  Riya@Hotel.COM "), "riya@hotel.com");
    assert.equal(MemberFields.email("not-an-email"), null);
    assert.equal(MemberFields.phone("98765 43210"), "+919876543210");
    assert.equal(MemberFields.phone("+44 20 7946 0958"), "+442079460958");
    assert.equal(MemberFields.phone("0044 20 7946 0958"), "+442079460958");
    assert.equal(MemberFields.phone("12345"), null);
    assert.equal(MemberFields.name("  Riya   Sharma "), "Riya Sharma");
    assert.ok(MemberFields.passwordProblem("short"));
    assert.equal(MemberFields.passwordProblem("long enough"), null);
  });
});

describe("TeamAccess", () => {
  it("stores every nexon flag, on only for the chosen areas, and reads the areas back", () => {
    const scope = TeamAccess.scopeFor(["leads", "reservations"]);
    assert.equal(scope.enquiriesManagement, true);
    assert.equal(scope.reservationDesk, true);
    assert.equal(scope.booking_engine, true);
    assert.equal(scope.cms, false);
    assert.equal(Object.keys(scope).length >= 22, true);
    assert.deepEqual(TeamAccess.areasOf(["enquiriesManagement", "booking_engine"]), ["leads", "reservations"]);
  });
});

describe("TeamMembersService.add", () => {
  it("saves nothing when any row has a problem, and names every problem", async () => {
    const { service, users } = setup();
    const result = await service.add(
      NDID,
      "Lake Group",
      PROPERTIES,
      [
        row(),
        row({ email: "riya@hotel.com", name: "" }), // same email as row 1, no name
        row({ email: "owner@hotel.com", phone: "12" }), // taken, bad phone
        row({ email: "x@hotel.com", locations: [{ hid: "99999999", areas: ["leads"] }] }), // not this client's
        row({ email: "y@hotel.com", password: "short" }),
      ],
      { sendWelcome: true, checkOnly: false },
      STAFF,
    );
    assert.equal(result.rejected, true);
    assert.equal(result.created.length, 0);
    assert.equal((await users.listByNdid(NDID)).length, 1);
    const fields = result.problems.map((p) => `${p.row}:${p.field}`);
    assert.deepEqual(
      fields.sort(),
      ["1:email", "1:name", "2:email", "2:phone", "3:locations", "4:password"].sort(),
    );
  });

  it("checkOnly only checks", async () => {
    const { service, users } = setup();
    const result = await service.add(NDID, null, PROPERTIES, [row()], { sendWelcome: true, checkOnly: true }, STAFF);
    assert.deepEqual(result, { rejected: false, problems: [], created: [], failed: [] });
    assert.equal((await users.listByNdid(NDID)).length, 1);
  });

  it("creates team members as nexon does, queues one welcome email each and logs each", async () => {
    const { service, users, mailer, queue, activity } = setup();
    const result = await service.add(
      NDID,
      "Lake Group",
      PROPERTIES,
      [row(), row({ email: "aman@hotel.com", name: "Aman", locations: [{ hid: "22222222", areas: ["website"] }] })],
      { sendWelcome: true, checkOnly: false },
      STAFF,
    );
    assert.equal(result.rejected, false);
    assert.deepEqual(
      result.created.map((c) => [c.email, c.welcomeEmail]),
      [
        ["riya@hotel.com", "queued"],
        ["aman@hotel.com", "queued"],
      ],
    );
    const riya = (await users.listByNdid(NDID)).find((u) => u.email === "riya@hotel.com")!;
    assert.equal(riya.isAdmin, false);
    assert.equal(riya.role, "admin");
    assert.equal(riya.phone, "+919876543210");
    assert.deepEqual(riya.locations[0]!.hid, "11111111");
    assert.ok(riya.locations[0]!.scopes.includes("enquiriesManagement"));
    assert.ok(riya.locations[0]!.scopes.includes("whatsapp"));
    assert.equal(users.legacyHashes.get(riya.id), TeamMembersService.legacyHash("secret123"));

    await queue.drain();
    assert.equal(mailer.sent.length, 2);
    const email = mailer.sent[0]!;
    assert.match(email.text, /https:\/\/dashboard\.eazotel\.com/);
    assert.match(email.text, /riya@hotel\.com/);
    assert.match(email.text, /Lake View: Leads, WhatsApp/);
    assert.doesNotMatch(email.text, /secret123/);
    assert.equal(activity.rows.filter((r) => r.action === "team.member_added").length, 2);
  });

  it("sendWelcome false adds without an email", async () => {
    const { service, mailer, queue } = setup();
    const result = await service.add(NDID, null, PROPERTIES, [row()], { sendWelcome: false, checkOnly: false }, STAFF);
    await queue.drain();
    assert.equal(result.created[0]!.welcomeEmail, "off");
    assert.equal(mailer.sent.length, 0);
  });
});

describe("TeamMembersService.update / remove", () => {
  it("keeps properties the staff member can't see, and never touches admins", async () => {
    const { service, users, owner } = setup();
    await service.add(
      NDID,
      null,
      PROPERTIES,
      [row({ locations: [{ hid: "11111111", areas: ["leads"] }, { hid: "22222222", areas: ["seo"] }] })],
      { sendWelcome: false, checkOnly: false },
      STAFF,
    );
    const member = (await users.listByNdid(NDID)).find((u) => !u.isAdmin)!;
    // this staff member only has Lake View
    const { after } = await service.update(
      NDID,
      [PROPERTIES[0]!],
      member.id,
      { locations: [{ hid: "11111111", areas: ["website"] }], name: "Riya S." },
      STAFF,
    );
    assert.equal(after.name, "Riya S.");
    const saved = (await users.listByNdid(NDID)).find((u) => u.id === member.id)!;
    assert.deepEqual(
      saved.locations.map((l) => [l.hid, TeamAccess.areasOf(l.scopes)]),
      [
        ["22222222", ["seo"]],
        ["11111111", ["website"]],
      ],
    );
    await assert.rejects(service.remove(NDID, [PROPERTIES[0]!], member.id, STAFF), { code: "TEAM_MEMBER_OUT_OF_SCOPE" });
    await assert.rejects(service.update(NDID, PROPERTIES, owner.id, { name: "x" }, STAFF), { code: "TEAM_MEMBER_IS_ADMIN" });
    await service.remove(NDID, PROPERTIES, member.id, STAFF);
    assert.equal((await users.listByNdid(NDID)).length, 1);
  });
});
