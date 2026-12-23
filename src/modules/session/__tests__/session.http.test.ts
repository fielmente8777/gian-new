import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthContext, AuthModule } from "../../auth/index.js";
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
import { InMemoryProfiles } from "../../profiles/__tests__/fakes.js";
import type { HotelLinks, HotelLinksPort } from "../../profiles/index.js";
import { InMemorySubscriptions } from "../../subscriptions/__tests__/fakes.js";
import { SessionModule } from "../session.module.js";

const NDID = "lake-group";
const NOW = new Date();

class InMemoryLinks implements HotelLinksPort {
  readonly rows = new Map<string, HotelLinks>();
  async findByNdid(ndid: string) {
    return this.rows.get(ndid) ?? null;
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();

describe("GET /api/v1/session", () => {
  const config = testConfig();
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const profiles = new InMemoryProfiles();
  const subscriptions = new InMemorySubscriptions();
  const links = new InMemoryLinks();
  const legacy = new LegacyTokenService(config.auth);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events: new EventBus(logger),
    users,
    mailer: new FakeMailbox(),
    overrides: {
      credentials: new InMemoryCredentials(),
      refreshTokens: new InMemoryRefreshTokens(),
      challenges: new InMemoryLoginChallenges(),
      google: new FakeGoogle(),
    },
  });
  const session = new SessionModule({
    auth: auth.authenticate,
    users,
    profiles,
    links,
    subscriptions,
    now: () => NOW,
  });
  const server = new App({ config: config.app, logger, modules: [auth, session] }).express.listen(0);
  let base = "";
  const get = (token?: string) =>
    fetch(`${base}/api/v1/session`, token ? { headers: { authorization: `Bearer ${token}` } } : {});

  const owner = users.add({
    email: "owner@lake.test",
    ndid: NDID,
    isAdmin: true,
    role: "superadmin",
    displayName: "Asha Owner",
    phone: "9876500000",
    scopes: ["bookingEngine", "cms", "usermanagement"],
  });
  const member = users.add({
    email: "desk@lake.test",
    ndid: NDID,
    isAdmin: false,
    role: "admin",
    displayName: null,
    userName: "Desk Person",
    scopes: [],
    // the second one is a property the hotel no longer has
    locations: [
      { hid: "22222222", scopes: ["enquiriesManagement"] },
      { hid: "99999999", scopes: ["cms"] },
    ],
  });
  profiles.add(NDID, "Lake Group", [
    { hid: "11111111", name: "Lake View", city: "Nainital" },
    { hid: "22222222", name: "Hill Top", city: "Mussoorie" },
  ]);
  subscriptions.add(NDID, "Lake Group", 3, "PRO");
  links.rows.set(NDID, { website: "https://lakegroup.eazotel.com", bookingEngine: null });

  before(async () => {
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => server.close());

  it("answers 401 without a token", async () => {
    const res = await get();
    assert.equal(res.status, 401);
  });

  it("gives the owner every property, the account, links and the subscription in one answer", async () => {
    const res = await get(await legacy.sign(owner.email));
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const { data } = await json(res);

    assert.deepEqual(data.user, {
      id: owner.id,
      email: "owner@lake.test",
      name: "Asha Owner",
      phone: "9876500000",
      role: "superadmin",
      isOwner: true,
    });
    assert.deepEqual(data.perms, ["bookingEngine", "cms", "usermanagement"]);
    assert.equal(data.account.ndid, NDID);
    assert.equal(data.account.name, "Lake Group");
    assert.deepEqual(data.account.links, { website: "https://lakegroup.eazotel.com", bookingEngine: null });
    assert.deepEqual(
      data.properties.map((p: { hid: string; perms: string[] }) => [p.hid, p.perms]),
      [
        ["11111111", ["bookingEngine", "cms", "usermanagement"]],
        ["22222222", ["bookingEngine", "cms", "usermanagement"]],
      ],
    );
    assert.equal(data.subscription.plan.name, "PRO");
    assert.equal(data.subscription.state, "ending");
    assert.equal(data.needsOnboarding, false);
    assert.equal(data.switchedBy, null);
    // never any password hash
    assert.ok(!JSON.stringify(data).includes("accesskey"));
  });

  it("gives a team member their own access and only their properties (not the owner's, as nexon's getuser did)", async () => {
    const { data } = await json(await get(await legacy.sign(member.email)));
    assert.equal(data.user.isOwner, false);
    assert.equal(data.user.name, "Desk Person");
    assert.deepEqual(data.perms, []);
    assert.deepEqual(data.properties, [
      {
        hid: "22222222",
        name: "Hill Top",
        city: "Mussoorie",
        state: null,
        country: null,
        pinCode: null,
        logoUrl: null,
        perms: ["enquiriesManagement"],
      },
    ]);
  });

  it("reads access fresh, so a change shows without a new token", async () => {
    const token = await legacy.sign(member.email);
    users.records.set(member.id, { ...member, locations: [{ hid: "11111111", scopes: ["cms"] }] });
    const { data } = await json(await get(token));
    assert.deepEqual(
      data.properties.map((p: { hid: string }) => p.hid),
      ["11111111"],
    );
    users.records.set(member.id, member);
  });

  it("answers 401 once the person is switched off, although their access token has not expired", async () => {
    // an access token carries its claims, so only the fresh read in this module notices
    const token = (await auth.tokens.signAccessToken(AuthContext.fromUser(member, "access", "sid-2").toClaims("sid-2"))).token;
    users.records.set(member.id, { ...member, isActive: false });
    const res = await get(token);
    users.records.set(member.id, member);
    assert.equal(res.status, 401);
  });

  it("names the staff member working inside the account", async () => {
    const context = AuthContext.fromUser(owner, "access", "sid-1", {
      actor: { sub: "staff-1", email: "ops@eazotel.com" },
    });
    const token = (await auth.tokens.signAccessToken(context.toClaims("sid-1"))).token;
    const { data } = await json(await get(token));
    assert.deepEqual(data.switchedBy, { id: "staff-1", email: "ops@eazotel.com" });
  });

  it("says a new account with no hotel yet needs onboarding", async () => {
    const fresh = users.add({ email: "new@hotel.test", ndid: "fresh-ndid" });
    const { data } = await json(await get(await legacy.sign(fresh.email)));
    assert.equal(data.account, null);
    assert.deepEqual(data.properties, []);
    assert.equal(data.subscription, null);
    assert.equal(data.needsOnboarding, true);
  });
});
