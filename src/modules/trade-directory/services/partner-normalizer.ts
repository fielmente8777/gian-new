import { CategoryMatcher } from "./category-matcher.js";
import { IndiaPlaces } from "./india-places.js";
import {
  BUILT_IN_CATEGORIES,
  UNSORTED,
  type PartnerFields,
  type PartnerInput,
  type ReviewReason,
  type Segment,
} from "../types/trade-directory.types.js";

export interface ParsedPhone {
  /** the key duplicates are matched on: 10 digits for Indian numbers, all digits otherwise */
  key: string;
  /** how it is shown and dialled */
  display: string;
  /** an Indian mobile (6-9 then 9 digits): can get WhatsApp and AI calls */
  mobile: boolean;
}

/** A row after cleaning, with the keys duplicates are matched on. */
export interface CleanPartner {
  fields: PartnerFields;
  phoneKeys: string[];
  emailKeys: string[];
  /** company + city, for "same agency, another phone" */
  agencyKey: string | null;
  personKey: string | null;
  /** company alone, to tell "same phone, different agency" apart */
  nameKey: string | null;
  mobile: boolean;
  reviewReasons: ReviewReason[];
}

const MAX_CONTACTS = 6;
const EMAIL_RE = /[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,24}/gi;
// endings seen in the real sheets that are typing mistakes (".comer", ".coms", ".oin")
const BAD_EMAIL_END = /\.(comer|coms|comq|comzz|comma|comm|con|cm|oin|co\.inn|comtourtravel|i)$/i;
// legal and filler words dropped before comparing agency names
const NAME_NOISE =
  /\b(pvt|private|ltd|limited|llp|opc|inc|co|company|the|and|india|tours?|travels?|tourism|holidays?|n)\b/g;

/**
 * Turns whatever a sheet or a person typed into clean fields and the keys used to find
 * duplicates. Pure (no database), so it is fast and fully tested.
 */
export class PartnerNormalizer {
  /** Every phone in a cell: "98100 12345 / 011-2345 6789", "+91-98100-12345, 9810054321". */
  static phones(values: readonly (string | null | undefined)[]): ParsedPhone[] {
    const out = new Map<string, ParsedPhone>();
    for (const value of values) {
      if (!value) continue;
      for (const piece of String(value).split(/[,;/|\n]|\bor\b|&/i)) {
        let digits = piece.replace(/\D/g, "");
        // two 10-digit mobiles written with only a space between them
        const parts = digits.length === 20 ? [digits.slice(0, 10), digits.slice(10)] : [digits];
        for (digits of parts) {
          const phone = PartnerNormalizer.phone(digits);
          if (phone && !out.has(phone.key)) out.set(phone.key, phone);
        }
      }
    }
    // mobiles first: they reach WhatsApp
    return [...out.values()].sort((a, b) => Number(b.mobile) - Number(a.mobile));
  }

  static phone(raw: string): ParsedPhone | null {
    let d = raw.replace(/\D/g, "");
    if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
    else if (d.length === 13 && d.startsWith("091")) d = d.slice(3);
    else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
    if (d.length === 10) {
      const mobile = /^[6-9]/.test(d);
      if (/^(\d)\1{9}$/.test(d)) return null; // 0000000000, 9999999999
      return { key: d, display: `+91 ${d.slice(0, 5)} ${d.slice(5)}`, mobile };
    }
    // foreign numbers (with country code) and short local landlines are kept, never WhatsApp
    if (d.length >= 8 && d.length <= 15) return { key: d, display: d.length > 10 ? `+${d}` : d, mobile: false };
    return null;
  }

  /** Every email in a cell, lower case, without duplicates. */
  static emails(values: readonly (string | null | undefined)[]): string[] {
    const out = new Set<string>();
    for (const value of values) {
      if (!value) continue;
      for (const match of String(value).match(EMAIL_RE) ?? []) out.add(match.toLowerCase().replace(/^[.'-]+/, ""));
    }
    return [...out];
  }

  static emailLooksWrong(email: string): boolean {
    return BAD_EMAIL_END.test(email) || /\.\./.test(email);
  }

  /** "M/s. Sarva Tours & Travels Pvt. Ltd." → "sarva" ; null when nothing meaningful is left */
  static nameKey(name: string | null | undefined): string | null {
    if (!name) return null;
    const key = name
      .toLowerCase()
      .replace(/\bm\/s\.?/g, " ")
      .replace(/[^a-z0-9 ]+/g, " ")
      .replace(NAME_NOISE, " ")
      .replace(/\s+/g, " ")
      .trim();
    return key.length >= 2 ? key : null;
  }

  static personKey(person: string | null | undefined): string | null {
    if (!person) return null;
    const key = person
      .toLowerCase()
      .replace(/\b(mr|mrs|ms|miss|dr|shri|smt)\b\.?/g, " ")
      .replace(/[^a-z ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return key.length >= 2 ? key : null;
  }

  static segment(value: string | null | undefined, fallback: Segment): Segment {
    return PartnerNormalizer.segmentOf(value) ?? fallback;
  }

  /** The category a "segment / category / type" cell names; null when it names none. */
  static segmentOf(value: string | null | undefined): Segment | null {
    return PartnerNormalizer.categories.segmentOf(value);
  }

  /**
   * The categories the rules below use: the built-in list until CategoryCatalog has read the
   * database (staff- and AI-made categories included), then refreshed by it every minute.
   */
  private static categories = new CategoryMatcher(BUILT_IN_CATEGORIES);

  static useCategories(matcher: CategoryMatcher): void {
    PartnerNormalizer.categories = matcher;
  }

  static knows(key: string): boolean {
    return PartnerNormalizer.categories.has(key);
  }

  /**
   * The category of a whole import, from its sheet tab or file name ("Naad data.xlsx › Wedding
   * Planner" → wedding_planner). The tab is tried first: one file often holds several kinds.
   */
  static segmentHint(fileName: string | null | undefined): Segment {
    if (!fileName) return UNSORTED;
    const parts = fileName.split("›").map((p) =>
      p
        .replace(/\.(xlsx|xls|csv)$/i, "")
        .replace(/[_-]+/g, " ")
        .replace(/\bagents?\b/gi, " ")
        .trim(),
    ); // "agent" alone says nothing ("Yoga Agents")
    for (const part of parts.reverse()) {
      // "Travel agents & Wedding Planner.xlsx" names two kinds: no hint from it
      const found = PartnerNormalizer.categories.allIn(part);
      if (found.size === 1) return [...found][0]!;
      if (found.size > 1) break;
    }
    return UNSORTED;
  }

  /** A guess from the company name, niche or job title ("NK Wedding Planners", "Yoga Retreats"). */
  static segmentFromName(...values: (string | null | undefined)[]): Segment | null {
    return PartnerNormalizer.categories.fromName(...values);
  }

  /**
   * Picks a row's category, most sure first:
   *   1. the row's own segment / category column
   *   2. the import's hint (chosen in the dialog, or the sheet tab / file name)
   *   3. words in the company name, niche or job title
   *   4. "unsorted": staff or the client set it later
   */
  static pickSegment(input: PartnerInput, hint: Segment): Segment {
    return (
      PartnerNormalizer.segmentOf(input.segment) ??
      (hint !== UNSORTED ? hint : null) ??
      PartnerNormalizer.segmentFromName(input.company, input.niche, input.designation) ??
      UNSORTED
    );
  }

  /** Trimmed text, null when empty or a placeholder ("-", "NA", "*"). */
  static text(value: unknown, max = 300): string | null {
    if (value === null || value === undefined) return null;
    const s = String(value).replace(/\s+/g, " ").trim();
    if (!s || /^[\W_]+$/.test(s) || /^(na|n\/a|nil|none|null|undefined|-)$/i.test(s)) return null;
    return s.slice(0, max);
  }

  /** "delhi ncr" → "Delhi Ncr"; keeps short all-caps words like "NCR" */
  static place(value: unknown): string | null {
    const s = PartnerNormalizer.text(value, 80);
    if (!s) return null;
    return s
      .split(" ")
      .map((w) => (w.length <= 3 && w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()))
      .join(" ");
  }

  /** Cleans one input row. null when it holds no name and no way to reach anyone. */
  static clean(input: PartnerInput, defaultSegment: Segment): CleanPartner | null {
    const t = PartnerNormalizer.text;
    const phones = PartnerNormalizer.phones(input.phones ?? []).slice(0, MAX_CONTACTS);
    const emails = PartnerNormalizer.emails(input.emails ?? []).slice(0, MAX_CONTACTS);

    let website = t(input.website, 200);
    let instagram = t(input.instagram, 120);
    if (website && !instagram && /instagram\.com|^@/i.test(website)) {
      instagram = website;
      website = null;
    }

    // a sheet with only a PIN code or only a city still gets its city and state
    const fromPin = IndiaPlaces.fromPincode(input.pincode);
    const city = PartnerNormalizer.place(input.city) ?? fromPin.city;
    const state = PartnerNormalizer.place(input.state) ?? fromPin.state ?? IndiaPlaces.stateOfCity(city);
    const pin = IndiaPlaces.pincode(input.pincode);
    let address = t(input.address, 400) ?? t(input.locality, 400);
    if (pin && !(address ?? "").includes(pin)) address = address ? `${address} - ${pin}` : pin;

    const fields: PartnerFields = {
      company: t(input.company, 160),
      person: t(input.person, 160),
      designation: t(input.designation, 120),
      phones: phones.map((p) => p.display),
      emails,
      city,
      state,
      segment: PartnerNormalizer.pickSegment(input, defaultSegment),
      niche: t(input.niche, 120),
      grade: t(input.grade, 20),
      address,
      website,
      instagram,
      leadSource: t(input.leadSource, 160),
      notes: t(input.notes, 1000),
      ref: t(input.ref, 40),
    };

    const hasName = Boolean(fields.company || fields.person);
    const hasReach = phones.length > 0 || emails.length > 0 || Boolean(website || instagram);
    if (!hasReach && !hasName) return null;
    if (!hasReach && !fields.company) return null;

    const nameKey = PartnerNormalizer.nameKey(fields.company);
    const cityKey = (fields.city ?? "").toLowerCase();
    const reviewReasons: ReviewReason[] = [];
    if (emails.some(PartnerNormalizer.emailLooksWrong)) reviewReasons.push("email_looks_wrong");

    return {
      fields,
      phoneKeys: phones.map((p) => p.key),
      emailKeys: emails,
      agencyKey: nameKey ? `${nameKey}|${cityKey}` : null,
      personKey: PartnerNormalizer.personKey(fields.person),
      nameKey,
      mobile: phones.some((p) => p.mobile),
      reviewReasons,
    };
  }

  /** Lower-case words for the search box (company, person, city, state, ref). */
  static tokens(fields: PartnerFields): string[] {
    const words = [fields.company, fields.person, fields.city, fields.state, fields.ref]
      .filter(Boolean)
      .join(" ")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 2);
    return [...new Set(words)].slice(0, 40);
  }
}
