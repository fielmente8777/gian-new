import type { HotelStore } from "../repositories/hotel.repository.js";
import type { ListingStore } from "../repositories/engine-listing.repository.js";
import type { ListingChoice, ListingMode, ListingRow } from "../types/engine-listing.types.js";

const CACHE_MS = 60_000;

export interface EngineListingDeps {
  store: ListingStore;
  hotels: Pick<HotelStore, "directory">;
  /** accounts whose holder logs in with an Eazotel / Fielmente address (Eazotel's own test accounts) */
  testAccounts: () => Promise<string[]>;
  now: () => Date;
  cacheMs?: number;
}

/** Decides who is listed: one place for the search and for the console. */
class ListingRule {
  private readonly choices: Map<string, ListingChoice>;

  constructor(
    choices: ListingChoice[],
    private readonly test: Set<string>,
  ) {
    this.choices = new Map(choices.map((c) => [ListingRule.key(c.ndid, c.hid), c]));
  }

  static key(ndid: string, hid: string): string {
    return `${ndid}|${hid}`;
  }

  choice(ndid: string, hid: string): ListingChoice | undefined {
    return this.choices.get(ListingRule.key(ndid, hid));
  }

  isTest(ndid: string): boolean {
    return this.test.has(ndid);
  }

  listed(ndid: string, hid: string): boolean {
    const mode = this.choice(ndid, hid)?.mode;
    if (mode) return mode === "show";
    return !this.isTest(ndid);
  }
}

/**
 * Which hotels the Eazotel-wide search (engine home page) offers. Eazotel's own test and support
 * accounts are left out by default, so guests never meet a "Test Multi" or "sumitTest"; staff
 * can show or hide any property from the admin console. Only the search changes: a property's
 * own link keeps working, so the team can still test on it. Read at most once a minute.
 */
export class EngineListingService {
  private cache: { at: number; rule: ListingRule } | null = null;

  constructor(private readonly deps: EngineListingDeps) {}

  /** For the search: true when guests may find this property. */
  async rule(): Promise<(ndid: string, hid: string) => boolean> {
    const rule = await this.current();
    return (ndid, hid) => rule.listed(ndid, hid);
  }

  /** Every property with an engine, newest first, with what guests get and why. */
  async overview(): Promise<ListingRow[]> {
    const [rule, properties] = await Promise.all([this.current(true), this.deps.hotels.directory()]);
    return properties.map((p) => {
      const choice = rule.choice(p.ndid, p.hid);
      return {
        ...p,
        testAccount: rule.isTest(p.ndid),
        mode: choice?.mode ?? "auto",
        listed: p.bookable && rule.listed(p.ndid, p.hid),
        updatedAt: choice?.updatedAt ?? null,
        updatedBy: choice?.updatedBy ?? null,
      };
    });
  }

  /** The mode before the change (for the activity log). */
  async setMode(ndid: string, hid: string, mode: ListingMode, by: string): Promise<{ before: ListingMode }> {
    const before = (await this.current(true)).choice(ndid, hid)?.mode ?? "auto";
    await this.deps.store.set(ndid, hid, mode, by, this.deps.now());
    this.cache = null;
    return { before };
  }

  private async current(fresh = false): Promise<ListingRule> {
    const maxAge = this.deps.cacheMs ?? CACHE_MS;
    if (!fresh && this.cache && Date.now() - this.cache.at < maxAge) return this.cache.rule;
    const [choices, test] = await Promise.all([this.deps.store.all(), this.deps.testAccounts().catch(() => [] as string[])]);
    const rule = new ListingRule(choices, new Set(test));
    this.cache = { at: Date.now(), rule };
    return rule;
  }
}

/** For tests and local runs without a database. */
export class MemoryListingStore implements ListingStore {
  rows: ListingChoice[] = [];

  async all(): Promise<ListingChoice[]> {
    return [...this.rows];
  }

  async set(ndid: string, hid: string, mode: ListingMode, by: string, at: Date): Promise<void> {
    this.rows = this.rows.filter((r) => r.ndid !== ndid || r.hid !== hid);
    if (mode !== "auto") this.rows.push({ ndid, hid, mode, updatedAt: at, updatedBy: by });
  }
}
