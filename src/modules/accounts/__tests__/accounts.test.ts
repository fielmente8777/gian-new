import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AuthContext } from "../../auth/index.js";
import type { UserRecord } from "../../users/index.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { AccountsConfig } from "../config/accounts.config.js";
import { AccountProvisioningService } from "../services/account-provisioning.service.js";
import { PropertiesService } from "../services/properties.service.js";
import type { AccountStore, NewAccountInput, ProvisioningPlan, ProvisioningStepName } from "../types/accounts.types.js";

type Doc = Record<string, unknown>;
type Row = { ndid: string; websiteLink: string; bookingEngineLink: string; dashboardLink: string; id?: number };

/** Every collection in memory, so the tests see exactly what would be written. */
class MemoryStore implements AccountStore {
  provisioning = new Map<string, { hid: string; domain: string; steps: Record<string, Date> }>();
  profiles: Doc[] = [];
  websites: Doc[] = [];
  engines: Doc[] = [];
  otas: Doc[] = [];
  linkRows: Row[] = [{ id: 41, ndid: "someone-else", websiteLink: "x", bookingEngineLink: "x", dashboardLink: "None" }];
  otps: Doc[] = [];
  subscriptions: Doc[] = [];
  users: Doc[] = [{ ndid: "n1", emailId: "owner@hotel.test", isAdmin: true, phone: "" }];
  alerts: Doc[] = [];
  onboarding: Doc[] = [];
  failOn: string | null = null;

  async claim(plan: ProvisioningPlan) {
    const found = this.provisioning.get(plan.ndid) ?? { hid: plan.hid, domain: plan.domain, steps: {} };
    this.provisioning.set(plan.ndid, found);
    return { hid: found.hid, domain: found.domain, done: Object.keys(found.steps) as ProvisioningStepName[] };
  }
  async markDone(ndid: string, step: ProvisioningStepName, at: Date) {
    this.provisioning.get(ndid)!.steps[step] = at;
  }
  private prof(ndid: string) {
    return this.profiles.find((p) => p.ndid === ndid);
  }
  async profile(ndid: string) {
    const p = this.prof(ndid);
    if (!p) return null;
    return {
      hotelName: (p.hotelName as string) || null,
      hids: Object.keys((p.hotels as Doc) ?? {}),
      domain: (p.domain as string) || null,
      subscriptionId: p.subscriptionId ?? null,
    };
  }
  async hidInUse(hid: string) {
    return this.profiles.some((p) => hid in ((p.hotels as Doc) ?? {}));
  }
  async domainInUse(domain: string) {
    return this.websites.some((w) => w.Domain === domain) || this.profiles.some((p) => p.domain === domain);
  }
  async insertProfile(doc: Doc) {
    this.profiles.push(doc);
  }
  async fillBlankProfile(ndid: string, set: Doc) {
    const p = this.prof(ndid);
    if (!p || p.hotelName) return false;
    MemoryStore.apply(p, set);
    return true;
  }
  async setProfile(ndid: string, set: Doc) {
    const p = this.prof(ndid);
    if (p) MemoryStore.apply(p, set);
  }
  /** Mongo's $set with dotted paths */
  private static apply(doc: Doc, set: Doc) {
    for (const [path, value] of Object.entries(set)) {
      const parts = path.split(".");
      let at = doc;
      for (const part of parts.slice(0, -1)) at = (at[part] ??= {}) as Doc;
      at[parts.at(-1)!] = value;
    }
  }
  async hasWebsite(ndid: string) {
    return this.websites.some((w) => w.ndid === ndid);
  }
  async insertWebsite(doc: Doc) {
    if (this.failOn === "website") throw new Error("db down");
    this.websites.push(doc);
  }
  async websiteLocation(ndid: string, hid: string) {
    return (((this.websites.find((w) => w.ndid === ndid)?.hotels as Doc) ?? {})[hid] as Doc) ?? null;
  }
  async setWebsiteLocation(ndid: string, hid: string, content: Doc) {
    (this.websites.find((w) => w.ndid === ndid)!.hotels as Doc)[hid] = content;
  }
  async hasEngine(ndid: string, hid: string) {
    return this.engines.some((e) => e.ndid === ndid && e.hId === hid);
  }
  async insertEngine(doc: Doc) {
    this.engines.push(doc);
  }
  async engineDetails(ndid: string, hid: string) {
    return (this.engines.find((e) => e.ndid === ndid && e.hId === hid)?.Details as Doc) ?? null;
  }
  async hasOta(ndid: string, hid: string) {
    return this.otas.some((o) => o.ndid === ndid && o.hId === hid);
  }
  async insertOta(doc: Doc) {
    this.otas.push(doc);
  }
  async hasLinks(ndid: string) {
    return this.linkRows.some((l) => l.ndid === ndid);
  }
  async insertLinks(doc: Row) {
    this.linkRows.push({ id: Math.max(...this.linkRows.map((l) => l.id ?? 0)) + 1, ...doc });
  }
  async links(ndid: string) {
    return this.linkRows.find((l) => l.ndid === ndid) ?? null;
  }
  async hasOtpRecord(ndid: string) {
    return this.otps.some((o) => o.ndid === ndid);
  }
  async insertOtpRecord(ndid: string, otp: string) {
    this.otps.push({ ndid, otp });
  }
  async subscriptionId(ndid: string) {
    return this.subscriptions.find((s) => s.ndid === ndid)?._id ?? null;
  }
  async activeAppIds() {
    return ["app-1", "app-2"];
  }
  async insertSubscription(doc: Doc) {
    const _id = `sub-${this.subscriptions.length + 1}`;
    this.subscriptions.push({ _id, ...doc });
    return _id;
  }
  async markOnboarded(ndid: string) {
    for (const u of this.users) if (u.ndid === ndid) u.onboarding = true;
  }
  async fillOwnerPhone(ndid: string, email: string, phone: string) {
    const owner = this.users.find((u) => u.ndid === ndid && u.emailId === email && u.isAdmin && !u.phone);
    if (!owner) return false;
    owner.phone = phone;
    return true;
  }
  async seedAlerts(ndid: string, hid: string, phone: string) {
    this.alerts.push({ ndid, hid, phone });
  }
  async recordOnboarding(doc: Doc) {
    this.onboarding.push(doc);
  }
}

const config: AccountsConfig = {
  ACCOUNTS_TRIAL_PLAN_ID: "69e91832366bc1fee9a0bc17",
  ACCOUNTS_TRIAL_DAYS: 14,
  ACCOUNTS_GOOGLE_MAPS_EMBED_KEY: "maps-key",
  ACCOUNTS_WEBSITE_DOMAIN: "eazotel.com",
  ACCOUNTS_ENGINE_URL: "https://engine.eazotel.com",
};
const logger = { info() {}, error() {}, warn() {} } as unknown as Logger;
const NOW = new Date("2026-12-16T10:00:00Z");

const user = (fields: Partial<UserRecord> = {}): UserRecord => ({
  id: "u1", ndid: "n1", email: "owner@hotel.test", displayName: null, userName: null, phone: null, role: "superadmin",
  isAdmin: true, isActive: true, googleId: null, scopes: [], locations: [], onboarding: false, createdAt: null, ...fields,
});
const ctx = (fields: Partial<UserRecord> = {}) => AuthContext.fromUser(user(fields), "legacy", null);

const form: NewAccountInput = {
  hotelName: "Hotel Radiance Courtyard", hotelEmail: "stay@radiance.test", hotelPhone: "+91 98765 43210",
  category: "hotel", city: "Jaipur", state: "Rajasthan", country: "India", pinCode: "302001", currency: "INR", logo: null,
};

const service = (store: AccountStore) => new AccountProvisioningService(store, config, logger, () => NOW);

describe("POST /api/v1/accounts: setting up an account", () => {
  it("writes every record in nexon's and gian's shapes, with the links", async () => {
    const store = new MemoryStore();
    const result = await service(store).create(ctx(), form);

    assert.equal(result.created, true);
    assert.deepEqual(result.steps, ["profile", "website", "engine", "ota", "links", "otp", "trial", "owner"]);
    assert.match(result.hid, /^\d{8}$/);
    assert.equal(result.domain, "hotelradiancecourtyard");
    assert.deepEqual(result.links, {
      website: "https://hotelradiancecourtyard.eazotel.com",
      engine: `https://engine.eazotel.com?id=n1&hid=${result.hid}`,
    });

    const profile = store.profiles[0]!;
    assert.equal(profile.hotelName, "Hotel Radiance Courtyard");
    assert.deepEqual(profile.plan, { name: "P1", activationDate: "26-12-16", expiryDate: "26-12-31" });
    assert.deepEqual((profile.hotels as Doc)[result.hid], { local: "Hotel Radiance Courtyard", city: "Jaipur", state: "Rajasthan", country: "India", pinCode: "302001" });
    assert.equal(profile.subscriptionId, "sub-1");
    assert.equal(profile.uId, "n1");

    const website = JSON.stringify(store.websites[0]);
    assert.ok(!/\{\{\w+\}\}/.test(website), "no placeholder left in the website");
    assert.equal(store.websites[0]!.Domain, "hotelradiancecourtyard");
    assert.ok(website.includes("maps/embed/v1/place?key=maps-key&q=Hotel%20Radiance%20Courtyard"));

    const engine = store.engines[0]!;
    assert.equal(engine.hId, result.hid);
    assert.equal((engine.Details as Doc).HotelName, "Hotel Radiance Courtyard");
    assert.equal(((engine.Details as Doc).Links as Doc).Facebook, "https://www.facebook.com/HotelRadianceCourtyard");
    assert.ok(!/\{\{\w+\}\}/.test(JSON.stringify(engine)));
    assert.ok(!/\{\{\w+\}\}/.test(JSON.stringify(store.otas[0])));

    assert.deepEqual(store.linkRows.at(-1), {
      id: 42, ndid: "n1", websiteLink: "https://hotelradiancecourtyard.eazotel.com",
      bookingEngineLink: `https://engine.eazotel.com?id=n1&hid=${result.hid}`, dashboardLink: "None",
    });
    assert.match(String(store.otps[0]!.otp), /^[A-Za-z0-9]{6}$/);

    const trial = store.subscriptions[0]!;
    assert.equal(trial.status, "ACTIVE");
    assert.equal((trial.endDate as Date).toISOString(), "2026-12-30T10:00:00.000Z");
    assert.equal((trial.apps as Doc[]).length, 2);
    assert.equal((trial.appAccess as Doc).booking_engine, true);

    assert.equal(store.users[0]!.onboarding, true);
    assert.equal(store.users[0]!.phone, "+919876543210");
    assert.deepEqual(store.alerts, [{ ndid: "n1", hid: result.hid, phone: "+919876543210" }]);
  });

  it("calling again makes nothing new: same property, one website, one trial", async () => {
    const store = new MemoryStore();
    const first = await service(store).create(ctx(), form);
    const again = await service(store).create(ctx(), form);
    assert.equal(again.created, false);
    assert.equal(again.hid, first.hid);
    assert.deepEqual(again.links, first.links);
    assert.equal(store.profiles.length + store.websites.length + store.engines.length + store.subscriptions.length, 4);
  });

  it("a retry after a failure finishes the set-up with the same location id", async () => {
    const store = new MemoryStore();
    store.failOn = "website";
    await assert.rejects(service(store).create(ctx(), form));
    assert.equal(store.profiles.length, 1);
    store.failOn = null;
    const retry = await service(store).create(ctx(), form);
    assert.equal(retry.created, true);
    assert.deepEqual(retry.steps, ["website", "engine", "ota", "links", "otp", "trial", "owner"]);
    assert.equal(retry.hid, Object.keys(store.profiles[0]!.hotels as Doc)[0]);
  });

  it("fills a profile left blank by an older sign-up, and links a trial gian already made", async () => {
    const store = new MemoryStore();
    store.profiles.push({ ndid: "n1", hotelName: null, hotels: { "11112222": {} }, domain: "" });
    store.subscriptions.push({ _id: "gian-trial", ndid: "n1" });
    const result = await service(store).create(ctx(), form);
    assert.equal(result.hid, "11112222");
    assert.equal(store.profiles.length, 1);
    assert.equal(store.profiles[0]!.hotelName, "Hotel Radiance Courtyard");
    assert.equal(store.profiles[0]!.subscriptionId, "gian-trial");
    assert.equal(store.subscriptions.length, 1);
  });

  it("picks another website name when the hotel's is taken, and only admins may set up", async () => {
    const store = new MemoryStore();
    store.websites.push({ ndid: "other", Domain: "hotelradiancecourtyard" });
    const result = await service(store).create(ctx(), form);
    assert.match(result.domain, /^hotelradiancecourtyard\d{8}$/);
    await assert.rejects(service(new MemoryStore()).create(ctx({ isAdmin: false }), form), { code: "ACCOUNT_ADMIN_ONLY" });
  });
});

describe("POST /api/v1/accounts: optional sign-up details", () => {
  it("puts the description on the profile and keeps every detail in the onboarding record", async () => {
    const store = new MemoryStore();
    const details = { description: "Lake-view rooms", starRating: "4", website: "https://old.test", address: "12 Lake Rd" };
    await service(store).create(ctx(), { ...form, ...details });
    assert.equal(store.profiles[0]!.hotelDescription, "Lake-view rooms");
    assert.deepEqual(store.onboarding[0]!.propertyDetails, { ...form, ...details });
  });
});

describe("POST /api/v1/properties: adding a location", () => {
  it("adds the location with the first one's website content and engine look, no gateway keys", async () => {
    const store = new MemoryStore();
    const account = await service(store).create(ctx(), form);
    (store.engines[0]!.Details as Doc).Gateway = { Type: "razorpay", API_KEY: "k", SECRET_KEY: "s" };
    const added = await new PropertiesService(store, config, logger).add(ctx(), { name: "Radiance Udaipur", city: "Udaipur", state: "Rajasthan", country: "India", pinCode: null });

    assert.notEqual(added.hid, account.hid);
    assert.deepEqual((store.profiles[0]!.hotels as Doc)[added.hid], { local: "Radiance Udaipur", city: "Udaipur", state: "Rajasthan", country: "India", pinCode: null });
    assert.ok((store.websites[0]!.hotels as Doc)[account.hid], "the first location has website content");
    const { Footer, Location, Engine, ...copied } = (store.websites[0]!.hotels as Doc)[added.hid] as Doc;
    const { Footer: firstFooter, Location: _l, Engine: firstEngine, ...original } = (store.websites[0]!.hotels as Doc)[account.hid] as Doc;
    assert.deepEqual(copied, original);
    // no phone or email was sent: the first location's stay, the place is its own
    assert.deepEqual(Footer, { ...(firstFooter as Doc), City: "Udaipur", Address: "Radiance Udaipur, Udaipur, Rajasthan, India" });
    assert.match(String(Location), /maps-key&q=Radiance%20Udaipur\+Udaipur\+Rajasthan\+India$/);
    assert.equal(Engine, `https://engine.eazotel.com?id=n1&hid=${added.hid}`);
    assert.equal(firstEngine, `https://engine.eazotel.com?id=n1&hid=${account.hid}`, "the first location is untouched");
    const engine = store.engines.find((e) => e.hId === added.hid)!;
    assert.equal((engine.Details as Doc).HotelName, "Radiance Udaipur");
    assert.deepEqual((engine.Details as Doc).Gateway, { Type: "", SECRET_KEY: "", API_KEY: "" });
  });

  it("keeps the sign-up details of the new location and shows them on its website and engine", async () => {
    const store = new MemoryStore();
    const account = await service(store).create(ctx(), form);
    const added = await new PropertiesService(store, config, logger).add(ctx(), {
      name: "Radiance Goa", city: "Panaji", state: null, country: "India", pinCode: "403001",
      phone: "+919800000001", email: "goa@radiance.test", category: "Resort", address: "1 Beach Road, Panaji",
    });
    assert.deepEqual((store.profiles[0]!.hotels as Doc)[added.hid], {
      local: "Radiance Goa", city: "Panaji", state: null, country: "India", pinCode: "403001",
      phone: "+919800000001", email: "goa@radiance.test", category: "Resort", address: "1 Beach Road, Panaji",
    });
    const own = { Phone: "+919800000001", WhatsApp: "+919800000001", Email: "goa@radiance.test", City: "Panaji", Address: "1 Beach Road, Panaji" };
    const site = (hid: string) => ((store.websites[0]!.hotels as Doc)[hid] as Doc).Footer as Doc;
    const engine = (hid: string) => ((store.engines.find((e) => e.hId === hid)!.Details as Doc).Footer) as Doc;
    for (const footer of [site(added.hid), engine(added.hid)]) assert.deepEqual({ ...footer, ...own }, footer);
    assert.equal(site(account.hid).Phone, form.hotelPhone, "the first location keeps its phone");
    assert.equal(engine(account.hid).Phone, form.hotelPhone);
  });

  it("needs a set-up account", async () => {
    await assert.rejects(
      new PropertiesService(new MemoryStore(), config, logger).add(ctx(), { name: "X", city: "a", state: "b", country: "c", pinCode: null }),
      { code: "ACCOUNT_NOT_SET_UP" },
    );
  });
});
