import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { Env } from "../../../config/env.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import {
  FakeGoogle,
  FakeMailbox,
  InMemoryCredentials,
  InMemoryLoginChallenges,
  InMemoryRefreshTokens,
  InMemoryUsers,
  testConfig,
} from "../../auth/__tests__/fakes.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";
import type { UserRecord } from "../../users/index.js";
import { teamConfig } from "../config/team.config.js";
import { TeamAccess } from "../constants/team-access.js";
import { TeamModule } from "../team.module.js";
import { InMemoryActivity, InMemoryWelcomeEmails, RecordingMailer } from "./fakes.js";

const NDID = "lake-group";
const LAKE = "11111111";
const HILL = "22222222";
const PASSWORD = "secret123";
const sha = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
const scopes = (areas: Parameters<typeof TeamAccess.scopeFor>[0]) =>
  Object.entries(TeamAccess.scopeFor(areas))
    .filter(([, on]) => on)
    .map(([key]) => key)
    .sort();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

describe("/api/v1/team/members (the hotel dashboard's team page)", () => {
  const config = testConfig({ AUTH_OTP_MAX_PER_HOUR: "1000", AUTH_OTP_REQUEST_LIMIT: "1000" });
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const refreshTokens = new InMemoryRefreshTokens();
  const mailbox = new FakeMailbox();
  const activity = new InMemoryActivity();
  const legacy = new LegacyTokenService(config.auth);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events: new EventBus(logger),
    users,
    mailer: mailbox,
    overrides: {
      credentials: new InMemoryCredentials(),
      refreshTokens,
      challenges: new InMemoryLoginChallenges(),
      google: new FakeGoogle(),
    },
  });
  const team = new TeamModule({
    config: Env.validate({ team: teamConfig }, {}).team,
    logger,
    mailer: new RecordingMailer(),
    auth: auth.authenticate,
    users,
    hotels: async () => ({
      hotelName: "Lake Group",
      properties: [
        { hid: LAKE, name: "Lake View" },
        { hid: HILL, name: "Hill Top" },
      ],
    }),
    endSessions: auth.endAllSessions,
    overrides: { welcomeEmails: new InMemoryWelcomeEmails(), activity, sleep: async () => {} },
  });
  const server = new App({ config: config.app, logger, modules: [auth, team] }).express.listen(0);
  let base = "";

  const call = async (method: string, path: string, email: string, body?: unknown) =>
    fetch(`${base}/api/v1/team${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await legacy.sign(email)}`,
        ...(body ? { "content-type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  let owner: UserRecord;
  let manager: UserRecord;
  let lakeDesk: UserRecord;
  let both: UserRecord;

  beforeEach(() => {
    users.records.clear();
    owner = users.add({ email: "owner@lake.test", ndid: NDID, isAdmin: true, role: "superadmin", displayName: "Owner" });
    // Team management, but only at Lake View
    manager = users.add({
      email: "manager@lake.test",
      ndid: NDID,
      isAdmin: false,
      role: "admin",
      scopes: [],
      displayName: "Manager",
      locations: [{ hid: LAKE, scopes: scopes(["team", "leads"]) }],
    });
    lakeDesk = users.add(
      {
        email: "desk@lake.test",
        ndid: NDID,
        isAdmin: false,
        role: "admin",
        scopes: [],
        displayName: "Desk",
        locations: [{ hid: LAKE, scopes: scopes(["leads"]) }],
      },
      sha(PASSWORD),
    );
    both = users.add({
      email: "both@lake.test",
      ndid: NDID,
      isAdmin: false,
      role: "admin",
      scopes: [],
      displayName: "Both",
      locations: [
        { hid: LAKE, scopes: scopes(["leads"]) },
        { hid: HILL, scopes: scopes(["website"]) },
      ],
    });
    users.add({ email: "spectra.lake@view.invalid", ndid: NDID, isAdmin: false, role: "viewer", scopes: [] });
    users.add({ email: "someone@other.test", ndid: "other-group", isAdmin: false, role: "admin" });
  });

  before(async () => {
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  describe("GET /members", () => {
    it("the owner sees the whole team (not view-only logins, not other accounts) and may change members", async () => {
      const res = await call("GET", "/members", owner.email);
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.deepEqual(
        data.members.map((m: { email: string }) => m.email),
        ["owner@lake.test", "both@lake.test", "desk@lake.test", "manager@lake.test"],
      );
      const byEmail = new Map(data.members.map((m: { email: string }) => [m.email, m]));
      assert.deepEqual(
        [byEmail.get("owner@lake.test"), byEmail.get("both@lake.test")].map((m: any) => [m.isYou, m.canEdit, m.canRemove]),
        [
          [true, false, false],
          [false, true, true],
        ],
      );
      assert.equal(data.properties.length, 2);
      assert.ok(!JSON.stringify(data).includes("accesskey"));
    });

    it("a manager sees only their own properties and can't touch people who also work elsewhere", async () => {
      const { data } = await json(await call("GET", "/members", manager.email));
      assert.deepEqual(
        data.properties.map((p: { hid: string }) => p.hid),
        [LAKE],
      );
      assert.deepEqual(
        data.areas.map((a: { id: string }) => a.id).sort(),
        ["leads", "team"],
      );
      const row = (email: string) => data.members.find((m: { email: string }) => m.email === email);
      assert.equal(row("desk@lake.test").canEdit, true);
      assert.equal(row("both@lake.test").canEdit, false);
      // Hill Top is not shown to someone who doesn't work there
      assert.deepEqual(
        row("both@lake.test").locations.map((l: { hid: string }) => l.hid),
        [LAKE],
      );
      assert.equal(row("manager@lake.test").isYou, true);
    });

    it("a member without Team management is refused", async () => {
      const res = await call("GET", "/members", lakeDesk.email);
      assert.equal(res.status, 403);
      assert.equal((await json(res)).error.code, "PERMISSION_DENIED");
    });
  });

  describe("GET /directory", () => {
    it("any team member reads the names (no access areas, no view-only logins, no other accounts)", async () => {
      const res = await call("GET", "/directory", lakeDesk.email);
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.deepEqual(
        data.map((m: { email: string }) => m.email).sort(),
        ["both@lake.test", "desk@lake.test", "manager@lake.test", "owner@lake.test"],
      );
      const row = data.find((m: { email: string }) => m.email === "both@lake.test");
      assert.deepEqual(row.locations, [
        { hid: LAKE, name: "Lake View" },
        { hid: HILL, name: "Hill Top" },
      ]);
      assert.ok(!JSON.stringify(data).includes("areas"));
      assert.ok(!JSON.stringify(data).includes("welcomeEmail"));
    });

    it("needs a sign-in", async () => {
      assert.equal((await fetch(`${base}/api/v1/team/directory`)).status, 401);
    });
  });

  describe("PATCH /members/:id", () => {
    it("the owner changes name, phone and access, and it is logged", async () => {
      const res = await call("PATCH", `/members/${lakeDesk.id}`, owner.email, {
        name: "Desk Lead",
        phone: "+91 98765 43210",
        locations: [{ hid: HILL, areas: ["website", "seo"] }],
      });
      assert.equal(res.status, 200);
      const { data } = await json(res);
      assert.equal(data.name, "Desk Lead");
      assert.deepEqual(data.locations, [{ hid: HILL, name: "Hill Top", areas: ["website", "seo"] }]);
      assert.equal(activity.rows.at(-1)?.action, "team.member_updated");
    });

    it("a new password signs the person out on every device and works for the next sign-in", async () => {
      // the desk person signs in (email + password: a session at once) and holds a refresh cookie
      const verified = await fetch(`${base}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: lakeDesk.email, password: PASSWORD }),
      });
      assert.equal(verified.status, 200);
      const cookie = verified.headers.getSetCookie().find((c) => c.startsWith("ez_rt="))!.split(";")[0]!;

      const res = await call("PATCH", `/members/${lakeDesk.id}`, owner.email, { password: "brand-new-9" });
      assert.equal(res.status, 200);

      const refreshed = await fetch(`${base}/api/v1/auth/refresh`, { method: "POST", headers: { cookie } });
      assert.equal(refreshed.status, 401, "the old session is over");
      assert.equal(users.legacyHashes.get(lakeDesk.id), sha("brand-new-9"));
    });

    it("changing only the name (empty password = keep it) keeps the person signed in", async () => {
      const ended = () => [...refreshTokens.rows.values()].filter((t) => t.revokedReason === "team_change").length;
      const before = ended();
      const res = await call("PATCH", `/members/${lakeDesk.id}`, owner.email, { name: "Desk Two", password: "" });
      assert.equal(res.status, 200);
      assert.equal(ended(), before);
      assert.equal(users.legacyHashes.get(lakeDesk.id), sha(PASSWORD));
    });

    it("refuses the owner, an admin, yourself, unknown people and other accounts", async () => {
      const other = [...users.records.values()].find((u) => u.ndid === "other-group")!;
      const cases: [string, string, number, string][] = [
        [manager.email, owner.id, 409, "TEAM_MEMBER_IS_ADMIN"],
        [manager.email, manager.id, 409, "TEAM_MEMBER_IS_SELF"],
        [owner.email, "aaaaaaaaaaaaaaaaaaaaaaaa", 404, "TEAM_MEMBER_NOT_FOUND"],
        [owner.email, other.id, 404, "TEAM_MEMBER_NOT_FOUND"],
      ];
      for (const [who, id, status, code] of cases) {
        const res = await call("PATCH", `/members/${id}`, who, { name: "X Y" });
        assert.equal(res.status, status, `${who} → ${id}`);
        assert.equal((await json(res)).error.code, code);
      }
    });

    it("a manager gives only properties and areas they have, and only to people within their properties", async () => {
      const outside = await call("PATCH", `/members/${both.id}`, manager.email, { name: "Both Two" });
      assert.equal(outside.status, 403);
      assert.equal((await json(outside)).error.code, "TEAM_MEMBER_OUT_OF_SCOPE");

      const areaTooBig = await call("PATCH", `/members/${lakeDesk.id}`, manager.email, {
        locations: [{ hid: LAKE, areas: ["leads", "website"] }],
      });
      assert.equal(areaTooBig.status, 400);

      const otherProperty = await call("PATCH", `/members/${lakeDesk.id}`, manager.email, {
        locations: [{ hid: HILL, areas: ["leads"] }],
      });
      assert.equal(otherProperty.status, 400);

      const ok = await call("PATCH", `/members/${lakeDesk.id}`, manager.email, {
        locations: [{ hid: LAKE, areas: ["leads", "team"] }],
      });
      assert.equal(ok.status, 200);
    });

    it("rejects an empty change and a bad id", async () => {
      assert.equal((await call("PATCH", `/members/${lakeDesk.id}`, owner.email, {})).status, 400);
      assert.equal((await call("PATCH", "/members/not-an-id", owner.email, { name: "A B" })).status, 400);
    });
  });

  describe("DELETE /members/:id", () => {
    it("the owner removes a member, who is gone and logged", async () => {
      const res = await call("DELETE", `/members/${both.id}`, owner.email);
      assert.equal(res.status, 200);
      assert.equal((await json(res)).data.email, "both@lake.test");
      assert.equal(users.records.has(both.id), false);
      assert.equal(activity.rows.at(-1)?.action, "team.member_removed");
    });

    it("a manager can't remove someone who also works elsewhere, an admin or themselves", async () => {
      assert.equal((await call("DELETE", `/members/${both.id}`, manager.email)).status, 403);
      assert.equal((await call("DELETE", `/members/${owner.id}`, manager.email)).status, 409);
      assert.equal((await call("DELETE", `/members/${manager.id}`, manager.email)).status, 409);
      assert.equal((await call("DELETE", `/members/${lakeDesk.id}`, manager.email)).status, 200);
    });

    it("a member without Team management is refused", async () => {
      assert.equal((await call("DELETE", `/members/${both.id}`, lakeDesk.email)).status, 403);
      assert.equal(users.records.has(both.id), true);
    });
  });
});
