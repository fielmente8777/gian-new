import { GoogleApiError } from "../../../integrations/google-analytics/google-api.error.js";
import type { DateRange, SearchRow } from "../../../integrations/google-analytics/google-reports.client.js";
import type { AuthContext } from "../../auth/index.js";
import {
  GoogleNotConnectedError,
  SearchConsoleNotSetUpError,
  SiteNotFoundError,
  SiteNotYoursError,
} from "../errors/google-analytics.errors.js";
import type {
  AnalyticsConnection,
  ConnectionStore,
  PropertyKey,
  SearchSite,
  SearchSiteStore,
  SiteType,
} from "../types/google-analytics.types.js";
import type { GoogleAccess } from "./google-access.js";
import type { PropertyAccess } from "./property-access.js";
import type { ReportCache } from "./report-cache.js";

const TOP_QUERIES = 10;
const DAY_MS = 86_400_000;
const INDIA_MS = 5.5 * 60 * 60_000;

export interface SearchConsoleView {
  configured: boolean;
  siteUrl: string | null;
  type: SiteType | null;
  domain: string | null;
}

/** The Google searches that bring guests to the property's website. */
export class SearchConsoleService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly access: PropertyAccess,
    private readonly connections: ConnectionStore,
    private readonly sites: SearchSiteStore,
    private readonly cache: ReportCache,
  ) {}

  /** The website linked to the property. */
  async settings(ctx: AuthContext, hid: string): Promise<SearchConsoleView> {
    const { connection } = await this.connected(ctx, hid);
    return SearchConsoleService.view(await this.sites.find(connection.propertyId));
  }

  /**
   * Links a website. It must be the hotel's own: the one its Analytics property measures or the
   * one on its profile. Most hotels share Eazotel's Google login, which can read every client's
   * site, so any other domain would show another hotel's searches.
   */
  async save(ctx: AuthContext, hid: string, domain: string, type: SiteType): Promise<SearchConsoleView> {
    const key = await this.access.write(ctx, hid);
    const { connection } = await this.connected(ctx, hid);
    const wanted = SearchConsoleService.bare(domain);
    // profile "domains" are mostly bare names ("makland"); only a real host counts
    const own = [...new Set([...(await this.measuredHosts(connection)), await this.profileDomain(key)])].filter((host) =>
      host.includes("."),
    );
    // the measured site itself, or a part of it ("blog.hotel.com" when Analytics measures hotel.com)
    if (!own.some((host) => wanted === host || wanted.endsWith(`.${host}`))) throw new SiteNotYoursError(wanted, own);
    const found = SearchConsoleService.match(await this.googleSites(connection), wanted, type);
    if (!found) throw new SiteNotFoundError(wanted, connection.email);
    const site = { ...found, email: connection.email };
    await this.sites.save(connection.propertyId, hid, site, { autoDetected: false });
    return SearchConsoleService.view(site);
  }

  /** The top searches; the website is found by itself the first time, when it can be. */
  async queries(ctx: AuthContext, hid: string, range: DateRange): Promise<{ siteUrl: string; queries: SearchRow[] }> {
    const { key, connection } = await this.connected(ctx, hid);
    return this.top(key, connection, range);
  }

  /** The same for a connection the caller has already checked. */
  async top(key: PropertyKey, connection: AnalyticsConnection, range: DateRange): Promise<{ siteUrl: string; queries: SearchRow[] }> {
    const site = (await this.sites.find(connection.propertyId)) ?? (await this.detect(key, connection));
    if (!site) throw new SearchConsoleNotSetUpError();
    const email = site.email ?? connection.email;
    const dates = {
      startDate: SearchConsoleService.day(range.startDate),
      endDate: SearchConsoleService.day(range.endDate),
    };
    const queries = await this.cache.get(["search", email, site.siteUrl, dates.startDate, dates.endDate], () =>
      this.google.use(email, (api, token) => api.searchQueries(token, site.siteUrl, dates, TOP_QUERIES)),
    );
    return { siteUrl: site.siteUrl, queries };
  }

  private async connected(
    ctx: AuthContext,
    hid: string,
  ): Promise<{ key: PropertyKey; connection: AnalyticsConnection }> {
    const key = await this.access.read(ctx, hid);
    const connection = await this.connections.find(key);
    if (!connection) throw new GoogleNotConnectedError();
    return { key, connection };
  }

  /** Finds the Search Console site of the website the Analytics property measures, and remembers it. */
  private async detect({ hid }: PropertyKey, connection: AnalyticsConnection): Promise<SearchSite | null> {
    // only the busiest address, as nexon did: the others are often test sites
    const [host] = await this.measuredHosts(connection);
    if (!host) return null;
    const found = SearchConsoleService.match(await this.googleSites(connection), host, "domain");
    if (!found) return null;
    const site = { ...found, email: connection.email };
    await this.sites.save(connection.propertyId, hid, site, { autoDetected: true });
    return site;
  }

  /**
   * The website this Analytics property is about, for a title ("villaantilla.com"): the Search
   * Console site linked to it, else the address Analytics saw most (cached report). Null when
   * neither is known or Google does not answer; never throws.
   */
  async website(connection: AnalyticsConnection): Promise<string | null> {
    try {
      const site = await this.sites.find(connection.propertyId);
      if (site?.domain) return SearchConsoleService.bare(site.domain);
      const [host] = await this.measuredHosts(connection);
      return host ?? null;
    } catch {
      return null;
    }
  }

  private async profileDomain({ ndid }: PropertyKey): Promise<string> {
    return SearchConsoleService.bare((await this.access.domain(ndid)) ?? "");
  }

  /** The website addresses Analytics saw on this property in the last 90 days, busiest first. */
  private async measuredHosts({ email, propertyId }: AnalyticsConnection): Promise<string[]> {
    const rows = await this.cache.get(["hosts", email, propertyId], () =>
      this.google.use(email, (api, token) =>
        api.reports(token, propertyId, { startDate: "90daysAgo", endDate: "today" }, [
          { dimensions: ["hostName"], metrics: ["screenPageViews"], limit: 10 },
        ]),
      ),
    );
    return (rows[0] ?? [])
      .map((row) => SearchConsoleService.bare(row.dimensions[0] ?? ""))
      .filter((host) => host.includes("."));
  }

  private async googleSites({ email }: AnalyticsConnection): Promise<string[]> {
    try {
      return await this.google.use(email, (api, token) => api.searchSites(token));
    } catch (err) {
      // the person signed in without allowing Search Console
      if (err instanceof GoogleApiError && err.problem === "NO_ACCESS") return [];
      throw err;
    }
  }

  /** Of Google's sites, the one of this domain, the wanted kind first. */
  private static match(list: string[], domain: string, type: SiteType): Omit<SearchSite, "email"> | null {
    const kind = (url: string): SiteType => (url.startsWith("sc-domain:") ? "domain" : "url_prefix");
    const same = list.filter((url) => SearchConsoleService.bare(url) === domain);
    const siteUrl = same.find((url) => kind(url) === type) ?? same[0];
    return siteUrl ? { siteUrl, type: kind(siteUrl), domain } : null;
  }

  /** "sc-domain:hotel.com", "https://www.hotel.com/" and "hotel.com" are the same site. */
  static bare(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/^sc-domain:/, "")
      .replace(/^[a-z]+:\/\//, "")
      // a pasted link: drop the page, query and port ("hotel.com/rooms?x=1" -> "hotel.com")
      .replace(/[/?#:].*$/, "")
      .replace(/^www\./, "")
      .replace(/\.+$/, "");
  }

  /** Search Console only takes real dates; "today" is today in India. */
  static day(value: string, now = new Date()): string {
    const daysAgo = value === "today" ? 0 : value === "yesterday" ? 1 : Number(/^(\d+)daysAgo$/.exec(value)?.[1]);
    if (Number.isNaN(daysAgo)) return value;
    return new Date(now.getTime() + INDIA_MS - daysAgo * DAY_MS).toISOString().slice(0, 10);
  }

  private static view(site: SearchSite | null): SearchConsoleView {
    return {
      configured: site !== null,
      siteUrl: site?.siteUrl ?? null,
      type: site?.type ?? null,
      domain: site?.domain ?? null,
    };
  }
}
