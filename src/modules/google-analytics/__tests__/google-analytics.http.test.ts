import assert from "node:assert/strict";
import { DevLogMailer } from "../../../integrations/mail/mailer.js";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";

import { pino } from "pino";

import { App } from "../../../app.js";
import { GoogleApiError } from "../../../integrations/google-analytics/google-api.error.js";
import type { GoogleReports, ReportRow, ReportSpec } from "../../../integrations/google-analytics/google-reports.client.js";
import { EventBus } from "../../../shared/events/event-bus.js";
import { AuthModule } from "../../auth/index.js";
import { FakeGoogle, InMemoryCredentials, InMemoryRefreshTokens, InMemoryUsers, testConfig } from "../../auth/__tests__/fakes.js";
import { ServiceTokenMiddleware } from "../../auth/index.js";
import { LegacyTokenService } from "../../auth/services/legacy-token.service.js";

const SERVICE_SECRET = "s".repeat(40);
import { GoogleAnalyticsModule } from "../google-analytics.module.js";
import { eventKind } from "../services/analytics-reports.js";
import { ReportCache } from "../services/report-cache.js";
import { SearchConsoleService } from "../services/search-console.service.js";
import type {
  AnalyticsConnection,
  ConnectionStore,
  ConnectSessionStore,
  ConnectStart,
  GoogleAccountStore,
  PropertyKey,
  SearchSite,
  SearchSiteStore,
} from "../types/google-analytics.types.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (res: Response): Promise<any> => res.json();
const AGENCY = "agency@eazotel.test";
const id = ({ ndid, hid }: PropertyKey) => `${ndid}/${hid}`;

class FakeConnections implements ConnectionStore {
  rows = new Map<string, AnalyticsConnection>();
  async find(key: PropertyKey) {
    return this.rows.get(id(key)) ?? null;
  }
  async save(key: PropertyKey, connection: AnalyticsConnection) {
    this.rows.set(id(key), connection);
  }
  async remove(key: PropertyKey) {
    this.rows.delete(id(key));
  }
}
class FakeAccounts implements GoogleAccountStore {
  tokens = new Map<string, string>();
  async refreshToken(email: string) {
    return this.tokens.get(email) ?? null;
  }
  async save(email: string, token: string) {
    this.tokens.set(email, token);
  }
}
class FakeSites implements SearchSiteStore {
  rows = new Map<string, SearchSite>();
  async find(propertyId: string) {
    return this.rows.get(propertyId) ?? null;
  }
  async save(propertyId: string, _hid: string, site: SearchSite) {
    this.rows.set(propertyId, site);
  }
}
class FakeSessions implements ConnectSessionStore {
  started = new Map<string, ConnectStart>();
  done = new Map<string, string>();
  async start(session: ConnectStart) {
    const state = `state-${this.started.size + 1}`;
    this.started.set(state, session);
    return state;
  }
  async take(state: string) {
    const session = this.started.get(state) ?? null;
    this.started.delete(state);
    return session;
  }
  async signedIn(session: ConnectStart, email: string) {
    this.done.set(`${id(session)}/${session.userId}`, email);
  }
  async signedInEmail(key: PropertyKey, userId: string) {
    return this.done.get(`${id(key)}/${userId}`) ?? null;
  }
}
class FakeReports implements GoogleReports {
  calls: { propertyId: string; specs: ReportSpec[] }[] = [];
  searched: { site: string; startDate: string }[] = [];
  error: Error | null = null;
  async reports(_token: string, propertyId: string, _range: unknown, specs: ReportSpec[]): Promise<ReportRow[][]> {
    this.calls.push({ propertyId, specs });
    if (this.error) throw this.error;
    return specs.map((spec) => {
      const dimension = spec.dimensions[0] ?? "";
      const value = { date: "20261210", hostName: "www.lake.test", deviceCategory: "mobile" }[dimension] ?? dimension;
      return [{ dimensions: spec.dimensions.map((_, i) => (i === 0 ? value : "x")), metrics: spec.metrics.map((_, i) => i + 1) }];
    });
  }
  async properties() {
    return [{ propertyId: "100", name: "Lake site", account: "Lake" }];
  }
  async searchSites() {
    return ["sc-domain:lake.test", "https://www.rival.test/"];
  }
  async searchQueries(_token: string, site: string, range: { startDate: string }) {
    this.searched.push({ site, startDate: range.startDate });
    return [{ keyword: "lake hotel", clicks: 5, impressions: 50, ctr: 0.1, position: 2 }];
  }
}

describe("/api/v1/google (Google Analytics and Search Console)", () => {
  const config = testConfig();
  const logger = pino({ level: "silent" });
  const users = new InMemoryUsers();
  const legacy = new LegacyTokenService(config.auth);
  const auth = new AuthModule({
    config: config.auth,
    logger,
    events: new EventBus(logger),
    users,
    mailer: new DevLogMailer(logger),
    overrides: { credentials: new InMemoryCredentials(), refreshTokens: new InMemoryRefreshTokens(), google: new FakeGoogle() },
  });
  users.add({ email: "owner@lake.test", ndid: "lake" });
  users.add({ email: "owner@rival.test", ndid: "rival" });
  // can open 11111111, but has no Analytics access
  users.add({ email: "desk@lake.test", ndid: "lake", isAdmin: false, locations: [{ hid: "11111111", scopes: ["frontDesk"] }] });

  let connections: FakeConnections;
  let sites: FakeSites;
  let sessions: FakeSessions;
  let reports: FakeReports;
  let accounts: FakeAccounts;
  let server: ReturnType<App["express"]["listen"]>;
  let base = "";

  const listen = async (configured: boolean) => {
    const google = new GoogleAnalyticsModule({
      config: { GOOGLE_ANALYTICS_DASHBOARD_URL: "https://dashboard.example" } as never,
      logger,
      auth: auth.authenticate,
      service: new ServiceTokenMiddleware(SERVICE_SECRET),
      publicUrl: "http://api.test",
      corsOrigins: config.app.CORS_ORIGINS,
      hotel: async (ndid) =>
        ({ lake: { hids: ["11111111"], domain: "lake.test" }, rival: { hids: ["22222222"], domain: "rival.test" } })[ndid] ?? null,
      overrides: {
        connections,
        accounts,
        sites,
        sessions,
        kit: configured
          ? {
              oauth: {
                consentUrl: (state) => `https://accounts.google.test/?state=${state}`,
                exchange: async (code) => {
                  if (code !== "good") throw new Error("bad code");
                  return { refreshToken: "refresh", googleAccountId: "1", email: "gm</script>@lake.test" };
                },
                accessToken: async (token) => `access-${token}`,
                revoke: async () => true,
              },
              api: reports,
            }
          : null,
      },
    });
    server = new App({ config: config.app, logger, modules: [auth, google] }).express.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/google`;
  };
  const stop = () => new Promise((resolve) => server.close(resolve));

  const call = async (method: string, path: string, email: string | null = "owner@lake.test", body?: unknown, headers = {}) =>
    fetch(`${base}${path}`, {
      method,
      headers: {
        ...(email ? { authorization: `Bearer ${await legacy.sign(email)}` } : {}),
        ...(body ? { "content-type": "application/json" } : {}),
        connection: "close",
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const code = async (res: Response) => [res.status, (await json(res)).error?.code];

  before(() => {
    connections = new FakeConnections();
  });
  beforeEach(async () => {
    if (server?.listening) await stop();
    connections = new FakeConnections();
    connections.rows.set("lake/11111111", { email: AGENCY, propertyId: "100" });
    connections.rows.set("rival/22222222", { email: AGENCY, propertyId: "200" });
    accounts = new FakeAccounts();
    accounts.tokens.set(AGENCY, "agency-refresh");
    sites = new FakeSites();
    sessions = new FakeSessions();
    reports = new FakeReports();
    await listen(true);
  });
  after(stop);

  it("gian reads a property's numbers with the shared secret, only inside the account it names", async () => {
    const internal = (path: string, headers: Record<string, string>) =>
      fetch(`${base.replace("/api/v1/google", "/api/v1/internal/google")}${path}`, { headers: { connection: "close", ...headers } });
    const good = { "x-internal-token": SERVICE_SECRET, "x-account-ndid": "lake" };
    const res = await internal("/analytics/overview?hid=11111111&startDate=2026-12-01&endDate=2026-12-10", good);
    assert.equal(res.status, 200);
    assert.equal((await json(res)).data.activePropertyId, "100");
    assert.equal((await internal("/analytics/geo?hid=11111111", good)).status, 200);
    // wrong secret, no account, or a hid of another account
    assert.equal((await internal("/analytics/overview?hid=11111111", { ...good, "x-internal-token": "nope" })).status, 401);
    assert.equal((await internal("/analytics/overview?hid=11111111", { "x-internal-token": SERVICE_SECRET })).status, 401);
    assert.equal((await internal("/analytics/overview?hid=22222222", good)).status, 403);
    // a user's login does not open these
    assert.equal((await internal("/analytics/overview?hid=11111111", { authorization: `Bearer ${await legacy.sign("owner@lake.test")}` })).status, 401);
  });

  it("a signed-in person sees their own property's numbers", async () => {
    const res = await call("GET", "/analytics/overview?hid=11111111&startDate=2026-12-01&endDate=2026-12-10");
    assert.equal(res.status, 200);
    const { data } = await json(res);
    assert.equal(data.email, AGENCY);
    assert.equal(data.activePropertyId, "100");
    // the address Analytics saw most, short (no www.), for the card's title
    assert.equal(data.website, "lake.test");
    assert.deepEqual(data.chartData, [
      { date: "2026-12-10", users: 1, newUsers: 2, sessions: 3, pageViews: 4, eventCount: 5, avgSessionDuration: 6, bounceRate: 7 },
    ]);
    assert.equal((await call("GET", "/analytics/overview?hid=11111111", "desk@lake.test")).status, 200);
  });

  it("never another hotel's: no sign-in, or a hid that isn't yours", async () => {
    for (const path of ["/analytics/connection", "/analytics/overview", "/analytics/geo", "/search-console", "/search-console/queries"]) {
      assert.equal((await call("GET", `${path}?hid=11111111`, null)).status, 401, path);
      assert.deepEqual(await code(await call("GET", `${path}?hid=22222222`)), [403, "PROPERTY_ACCESS_DENIED"], path);
    }
    assert.equal(reports.calls.length, 0);
  });

  it("every report answers in one call to Google, kept for the next person who asks", async () => {
    for (const name of ["traffic-sources", "pages", "conversions", "devices", "geo"]) {
      reports.calls = [];
      const path = `/analytics/${name}?hid=11111111`;
      const [a, b] = await Promise.all([call("GET", path), call("GET", path)]);
      assert.equal(a.status, 200, name);
      assert.equal(b.status, 200, name);
      await call("GET", path, "desk@lake.test");
      assert.equal(reports.calls.length, 1, name);
    }
    const { data } = await json(await call("GET", "/analytics/devices?hid=11111111"));
    assert.deepEqual(data.devices, [{ name: "Mobile", value: 1, sessions: 2 }]);
  });

  it("not connected, an expired Google sign-in and a missing setup each have their own answer, never 401", async () => {
    connections.rows.delete("lake/11111111");
    assert.deepEqual(await code(await call("GET", "/analytics/overview?hid=11111111")), [404, "GOOGLE_NOT_CONNECTED"]);
    connections.rows.set("lake/11111111", { email: AGENCY, propertyId: "100" });
    reports.error = new GoogleApiError("SIGN_IN_EXPIRED", "invalid_grant");
    assert.deepEqual(await code(await call("GET", "/analytics/overview?hid=11111111")), [409, "GOOGLE_SIGN_IN_EXPIRED"]);
    // a failure isn't kept
    reports.error = null;
    assert.equal((await call("GET", "/analytics/overview?hid=11111111")).status, 200);
    await stop();
    await listen(false);
    assert.deepEqual(await code(await call("GET", "/analytics/pages?hid=11111111")), [503, "GOOGLE_NOT_CONFIGURED"]);
  });

  it("refuses dates and properties that aren't", async () => {
    assert.deepEqual(await code(await call("GET", "/analytics/overview?hid=11111111&startDate=soon")), [400, "VALIDATION_FAILED"]);
    assert.equal((await call("GET", "/analytics/overview?hid=11111111&startDate=&endDate=")).status, 200);
    const body = { hid: "11111111", propertyId: "../1" };
    assert.deepEqual(await code(await call("PUT", "/analytics/connection", "owner@lake.test", body)), [400, "VALIDATION_FAILED"]);
  });

  it("connect: sign in, pick a property; only whoever signed in may list them", async () => {
    const properties = "/analytics/properties?hid=11111111";
    // connected through the agency login: its list of every client stays closed
    assert.deepEqual(await code(await call("GET", properties)), [403, "GOOGLE_SIGN_IN_NEEDED"]);

    const { data } = await json(await call("POST", "/analytics/connect", "owner@lake.test", { hid: "11111111" }, { origin: "http://dashboard.test" }));
    assert.equal(data.url, "https://accounts.google.test/?state=state-1");
    const page = await fetch(`${base}/oauth/callback?code=good&state=state-1`);
    const html = await page.text();
    assert.equal(page.headers.get("cross-origin-opener-policy"), "unsafe-none");
    assert.match(html, /GOOGLE_OAUTH_SUCCESS/);
    assert.match(html, /"http:\/\/dashboard\.test"/);
    // a hostile value can't end the script early
    assert.equal(html.match(/<\/script>/g)?.length, 1);
    const nonce = /nonce="([^"]+)"/.exec(html)?.[1];
    assert.ok(nonce && page.headers.get("content-security-policy")?.includes(`'nonce-${nonce}'`));

    assert.deepEqual((await json(await call("GET", properties))).data.properties, [{ propertyId: "100", name: "Lake site", account: "Lake" }]);
    assert.deepEqual(await code(await call("GET", properties, "desk@lake.test")), [403, "PERMISSION_DENIED"]);
    const choose = (propertyId: string) => call("PUT", "/analytics/connection", "owner@lake.test", { hid: "11111111", propertyId });
    assert.deepEqual(await code(await choose("200")), [422, "UNKNOWN_ANALYTICS_PROPERTY"]);
    assert.equal((await choose("100")).status, 200);
    assert.equal(connections.rows.get("lake/11111111")?.email, "gm</script>@lake.test");
  });

  it("the callback can't be reused or made up, and reports only to a dashboard we know", async () => {
    await call("POST", "/analytics/connect", "owner@lake.test", { hid: "11111111" }, { origin: "https://evil.test" });
    const first = await (await fetch(`${base}/oauth/callback?error=access_denied&state=state-1`)).text();
    assert.match(first, /"cancelled"/);
    assert.match(first, /"https:\/\/dashboard\.example"/);
    assert.match(await (await fetch(`${base}/oauth/callback?code=good&state=state-1`)).text(), /"expired"/);
    assert.match(await (await fetch(`${base}/oauth/callback?code=good&state=made-up`)).text(), /"expired"/);
    assert.equal(accounts.tokens.size, 1);
  });

  it("disconnecting removes this property's link only", async () => {
    assert.deepEqual(await code(await call("DELETE", "/analytics/connection?hid=11111111", "desk@lake.test")), [403, "PERMISSION_DENIED"]);
    assert.equal((await call("DELETE", "/analytics/connection?hid=11111111")).status, 204);
    assert.equal((await json(await call("GET", "/analytics/connection?hid=11111111"))).data.connected, false);
    assert.equal(connections.rows.size, 1);
    assert.equal(accounts.tokens.size, 1);
  });

  it("Search Console: found by itself, read with real dates", async () => {
    assert.equal((await json(await call("GET", "/search-console?hid=11111111"))).data.configured, false);
    const res = await call("GET", "/search-console/queries?hid=11111111&startDate=2026-12-01&endDate=2026-12-10");
    assert.deepEqual((await json(res)).data, {
      siteUrl: "sc-domain:lake.test",
      queries: [{ keyword: "lake hotel", clicks: 5, impressions: 50, ctr: 0.1, position: 2 }],
    });
    assert.deepEqual(reports.searched, [{ site: "sc-domain:lake.test", startDate: "2026-12-01" }]);
    const settings = (await json(await call("GET", "/search-console?hid=11111111"))).data;
    assert.deepEqual(settings, { configured: true, siteUrl: "sc-domain:lake.test", type: "domain", domain: "lake.test" });
  });

  it("Search Console: only the hotel's own website, even when the Google login can read others", async () => {
    const save = (domain: string) => call("PUT", "/search-console", "owner@lake.test", { hid: "11111111", domain });
    assert.deepEqual(await code(await save("rival.test")), [422, "SEARCH_CONSOLE_SITE_NOT_YOURS"]);
    const refused = await json(await save("rival.test"));
    assert.match(refused.error.message, /Enter lake\.test/);
    assert.equal(sites.rows.size, 0);
    // a pasted page link is the same site
    assert.equal((await save("https://www.lake.test/rooms?utm=x")).status, 200);
    assert.equal((await save("https://www.lake.test/")).status, 200);
    assert.equal(sites.rows.get("100")?.siteUrl, "sc-domain:lake.test");
  });
});

describe("Google Analytics helpers", () => {
  it("sorts website events into guest actions, with nexon's odd names", () => {
    assert.equal(eventKind("WhatsApp-Click"), "whatsapp");
    assert.equal(eventKind("just_links"), "call");
    assert.equal(eventKind("Enquiry submitted"), "form");
    assert.equal(eventKind("page_view"), null);
  });

  it("turns words into India's dates for Search Console", () => {
    // 11 Dec, 1 am in India; still the 10th in UTC
    const now = new Date("2026-12-10T19:30:00Z");
    assert.equal(SearchConsoleService.day("today", now), "2026-12-11");
    assert.equal(SearchConsoleService.day("yesterday", now), "2026-12-10");
    assert.equal(SearchConsoleService.day("30daysAgo", now), "2026-11-11");
    assert.equal(SearchConsoleService.day("2026-01-05", now), "2026-01-05");
  });

  it("runs at most 8 calls to Google at a time, and all of them", async () => {
    const cache = new ReportCache();
    let running = 0;
    let most = 0;
    const load = async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 2));
      running--;
      return 1;
    };
    const all = await Promise.all(Array.from({ length: 40 }, (_, i) => cache.get([String(i)], load)));
    assert.equal(all.length, 40);
    assert.equal(most, 8);
  });
});
