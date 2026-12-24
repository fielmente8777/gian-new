export interface GoogleListing {
  title: string;
  address: string;
  /** the website on the listing, without utm_* tracking; "" when none */
  website: string;
  /** Google's types, primary first ("Villa", "Resort hotel", ...) */
  types: string[];
}

interface SerpPlace {
  title?: string;
  address?: string;
  website?: string;
  type?: string | string[];
  types?: string[];
}

/**
 * A property's Google Maps listing, through SerpApi (the same service gian's onboarding finder
 * uses; each search costs one of the plan's searches). Used by the logo backfill only.
 */
export class GoogleListingSearch {
  constructor(
    private readonly apiKey: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  /** the listings for these words, best first (an exact hit comes back alone) */
  async search(query: string): Promise<GoogleListing[]> {
    const url = new URL("https://serpapi.com/search");
    for (const [k, v] of Object.entries({ engine: "google_maps", type: "search", q: query, hl: "en", api_key: this.apiKey })) {
      url.searchParams.set(k, v);
    }
    const response = await this.fetcher(url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(`SerpApi answered ${response.status}`);
    const data = (await response.json()) as { local_results?: SerpPlace[]; place_results?: SerpPlace; error?: string };
    if (data.error) throw new Error(`SerpApi: ${data.error}`);
    const places = data.local_results ?? (data.place_results ? [data.place_results] : []);
    return places.slice(0, 5).map((p) => ({
      title: p.title ?? "",
      address: p.address ?? "",
      website: GoogleListingSearch.cleanWebsite(p.website ?? ""),
      types: [p.type, p.types].flat().filter((t): t is string => typeof t === "string" && t.length > 0),
    }));
  }

  /**
   * The listing that is this hotel: most of the words of our name appear in Google's title
   * (or the other way round, for a short Google title), and it is in the same city when we
   * know it. Generic words (hotel, resort, the, ...) don't count. No sure match: null.
   */
  static pick(listings: GoogleListing[], hotelName: string, city: string | null): GoogleListing | null {
    const ours = GoogleListingSearch.words(hotelName);
    if (ours.length === 0) return null;
    for (const listing of listings) {
      const theirs = GoogleListingSearch.words(listing.title);
      if (theirs.length === 0) continue;
      const shared = ours.filter((w) => theirs.includes(w)).length;
      // one telling word ("Umaid Palace"): the other words must be there too, so it isn't "Umaid Villa"
      const nameMatches =
        ours.length === 1
          ? shared === 1 && GoogleListingSearch.words(hotelName, false).every((w) => GoogleListingSearch.words(listing.title, false).includes(w))
          : shared / ours.length >= 0.6 || shared / theirs.length >= 0.8;
      const cityMatches = !city || listing.address.toLowerCase().includes(city.trim().toLowerCase());
      if (nameMatches && cityMatches) return listing;
    }
    return null;
  }

  /** the telling words of a name; with `dropCommon` false only "the", "hotel", "and" ... are left out */
  static words(name: string, dropCommon = true): string[] {
    const tiny = new Set(["hotel", "hotels", "the", "and", "by", "of", "in", "at", "a", "an", "&", "-"]);
    const generic = new Set([
      "hotel", "hotels", "resort", "resorts", "the", "and", "by", "of", "in", "at", "a", "an", "inn", "stay", "stays",
      "villa", "villas", "homestay", "home", "guest", "house", "hostel", "luxury", "boutique", "suites", "suite", "spa", "&", "-",
      "grand", "palace", "royal", "plaza", "international", "residency", "retreat", "cottage", "cottages", "camp", "apartments",
    ]);
    return name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((w) => w.length > 1 && !tiny.has(w) && (!dropCommon || !generic.has(w)));
  }

  /** Maps listings append utm_* tracking to the hotel's website link */
  static cleanWebsite(url: string): string {
    try {
      const u = new URL(url);
      [...u.searchParams.keys()].filter((k) => /^utm[_-]/i.test(k)).forEach((k) => u.searchParams.delete(k));
      return u.toString();
    } catch {
      return "";
    }
  }
}

/**
 * Google's place type → gian-new's business category code (business_categories defaults), with
 * the rules of gian's onboarding finder: most specific first, and Google's primary type wins
 * (a "Hotel" also tagged "Resort hotel" stays a hotel). Nothing that fits: null.
 */
export class GoogleTypeCategory {
  private static readonly RULES: [RegExp, string][] = [
    [/boutique/i, "boutique_stay"],
    [/resort/i, "resort"],
    [/home ?stay/i, "homestay"],
    [/villa/i, "villa"],
    [/hostel/i, "hostel"],
    [/guest ?house|bed & breakfast|b&b|lodge|\binn\b/i, "guest_house"],
    [/hotel|motel/i, "hotel"],
    [/travel agen|tour operator|tour agency/i, "travel_company"],
  ];

  static codeOf(types: string[]): string | null {
    for (const type of types) {
      const rule = GoogleTypeCategory.RULES.find(([re]) => re.test(type));
      if (rule) return rule[1];
    }
    return null;
  }
}
