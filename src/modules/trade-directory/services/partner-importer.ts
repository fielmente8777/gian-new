import {
  emptyCounts,
  type Creator,
  type ImportCounts,
  type PartnerFields,
  type PartnerInput,
  type PartnerStatus,
  type Pool,
  type ReviewReason,
  type Segment,
} from "../types/trade-directory.types.js";
import { PartnerNormalizer, type CleanPartner } from "./partner-normalizer.js";

const MAX_CONTACTS = 6;
/** rows per database round trip; the dashboard sends 200 at a time */
export const IMPORT_BATCH = 500;

/** A partner as the importer works on it: saved (id) or new (id null). */
export interface PartnerDraft {
  id: string | null;
  fields: PartnerFields;
  phoneKeys: string[];
  emailKeys: string[];
  agencyKey: string | null;
  personKey: string | null;
  nameKey: string | null;
  mobile: boolean;
  status: PartnerStatus;
  reviewReasons: ReviewReason[];
  inDirectory: boolean;
  /** set by the importer when something must be written */
  changed: boolean;
}

export interface MatchKeys {
  phoneKeys: string[];
  emailKeys: string[];
  agencyKeys: string[];
}

/** What the importer needs from the database (PartnerRepository, or a fake in tests). */
export interface ImportStore {
  /** partners in `pool` sharing any phone, email or agency key */
  findMatches(pool: Pool, keys: MatchKeys): Promise<PartnerDraft[]>;
  /** which of these phones / emails exist in `pool` (the shared directory, for private imports) */
  existingKeys(pool: Pool, keys: Pick<MatchKeys, "phoneKeys" | "emailKeys">): Promise<Set<string>>;
  /** inserts the new drafts and updates the changed ones, in one bulk write */
  save(pool: Pool, creator: Creator, importId: string | null, drafts: PartnerDraft[], now: Date): Promise<string[]>;
}

/**
 * The duplicate rules, in order (see README "Duplicates"):
 *   1. same email          → same partner
 *   2. same phone          → same partner
 *   3. same agency name in the same city, and the same person (or one side has no person)
 *                          → same agency: the new phone / email is added to it
 *   - a phone or email that already belongs to an agency with a DIFFERENT name is kept as a new
 *     partner marked "review: shared_contact", never merged (one number can't decide which
 *     agency is right)
 *   - merging only fills what is missing and adds contacts (up to 6 phones and 6 emails); it
 *     never overwrites a value that is already there
 * Runs one batch with one read and one bulk write, so 10,000 rows take seconds.
 */
export class PartnerImporter {
  constructor(private readonly store: ImportStore) {}

  async importBatch(input: {
    pool: Pool;
    creator: Creator;
    importId: string | null;
    rows: readonly PartnerInput[];
    defaultSegment: Segment;
    now: Date;
  }): Promise<{ counts: ImportCounts; ids: string[] }> {
    const counts = emptyCounts();
    counts.rows = input.rows.length;
    const cleaned: CleanPartner[] = [];
    for (const row of input.rows) {
      const clean = PartnerNormalizer.clean(row, input.defaultSegment);
      if (clean) cleaned.push(clean);
      else counts.empty++;
    }
    if (!cleaned.length) return { counts, ids: [] };

    const keys: MatchKeys = {
      phoneKeys: [...new Set(cleaned.flatMap((c) => c.phoneKeys))],
      emailKeys: [...new Set(cleaned.flatMap((c) => c.emailKeys))],
      agencyKeys: [...new Set(cleaned.map((c) => c.agencyKey).filter((k): k is string => k !== null))],
    };
    const [existing, inDirectory] = await Promise.all([
      this.store.findMatches(input.pool, keys),
      input.pool.scope === "private"
        ? this.store.existingKeys({ scope: "shared", ownerNdid: null }, keys)
        : Promise.resolve(new Set<string>()),
    ]);

    const index = new DraftIndex(existing);
    for (const clean of cleaned) {
      const inDir = clean.phoneKeys.some((k) => inDirectory.has(k)) || clean.emailKeys.some((k) => inDirectory.has(k));
      if (inDir) counts.inDirectory++;

      const target = index.match(clean);
      if (target === "conflict" || target === null) {
        const draft = PartnerImporter.draft(clean, inDir);
        if (target === "conflict") {
          draft.status = "review";
          PartnerImporter.addReason(draft, "shared_contact");
        }
        if (draft.status === "review") counts.review++;
        index.add(draft);
        counts.inserted++;
        if (draft.fields.segment === "unsorted") counts.unsorted++;
        continue;
      }
      if (PartnerImporter.merge(target, clean, inDir)) {
        index.add(target);
        counts.merged++;
      } else counts.duplicates++;
    }

    const toSave = index.drafts().filter((d) => d.id === null || d.changed);
    const ids = toSave.length ? await this.store.save(input.pool, input.creator, input.importId, toSave, input.now) : [];
    return { counts, ids };
  }

  static draft(clean: CleanPartner, inDirectory: boolean): PartnerDraft {
    return {
      id: null,
      // copies: the importer adds to these arrays when later rows merge in
      fields: { ...clean.fields, phones: [...clean.fields.phones], emails: [...clean.fields.emails] },
      phoneKeys: [...clean.phoneKeys],
      emailKeys: [...clean.emailKeys],
      agencyKey: clean.agencyKey,
      personKey: clean.personKey,
      nameKey: clean.nameKey,
      mobile: clean.mobile,
      status: clean.reviewReasons.length ? "review" : "active",
      reviewReasons: [...clean.reviewReasons],
      inDirectory,
      changed: true,
    };
  }

  private static addReason(d: PartnerDraft, reason: ReviewReason): void {
    if (!d.reviewReasons.includes(reason)) d.reviewReasons.push(reason);
  }

  /** Fills what the saved partner lacks; true when anything changed. */
  static merge(target: PartnerDraft, clean: CleanPartner, inDirectory: boolean): boolean {
    let changed = false;
    const f = target.fields;
    const scalars = [
      "company",
      "person",
      "designation",
      "city",
      "state",
      "niche",
      "grade",
      "address",
      "website",
      "instagram",
      "leadSource",
      "notes",
      "ref",
    ] as const;
    for (const key of scalars) {
      const value = clean.fields[key];
      if (value && !f[key]) {
        f[key] = value;
        changed = true;
      }
    }
    // a partner the first sheet couldn't place takes the category a later sheet knows
    if (f.segment === "unsorted" && clean.fields.segment !== "unsorted") {
      f.segment = clean.fields.segment;
      changed = true;
    }
    clean.phoneKeys.forEach((key, i) => {
      if (target.phoneKeys.includes(key) || target.phoneKeys.length >= MAX_CONTACTS) return;
      target.phoneKeys.push(key);
      f.phones.push(clean.fields.phones[i]!);
      changed = true;
    });
    for (const email of clean.emailKeys) {
      if (target.emailKeys.includes(email) || target.emailKeys.length >= MAX_CONTACTS) continue;
      target.emailKeys.push(email);
      f.emails.push(email);
      changed = true;
    }
    if (clean.mobile && !target.mobile) target.mobile = changed = true;
    if (inDirectory && !target.inDirectory) target.inDirectory = changed = true;
    for (const reason of clean.reviewReasons)
      if (!target.reviewReasons.includes(reason)) {
        target.reviewReasons.push(reason);
        if (target.status === "active") target.status = "review";
        changed = true;
      }
    target.nameKey ??= clean.nameKey;
    target.agencyKey ??= clean.agencyKey;
    target.personKey ??= clean.personKey;
    if (changed) target.changed = true;
    return changed;
  }
}

/** Lookup of the batch's drafts by phone, email and agency, kept up to date as rows are added. */
class DraftIndex {
  private readonly byPhone = new Map<string, PartnerDraft[]>();
  private readonly byEmail = new Map<string, PartnerDraft[]>();
  private readonly byAgency = new Map<string, PartnerDraft[]>();
  private readonly all = new Set<PartnerDraft>();

  constructor(drafts: PartnerDraft[]) {
    for (const d of drafts) this.add(d);
  }

  add(d: PartnerDraft): void {
    this.all.add(d);
    for (const k of d.phoneKeys) DraftIndex.push(this.byPhone, k, d);
    for (const k of d.emailKeys) DraftIndex.push(this.byEmail, k, d);
    if (d.agencyKey) DraftIndex.push(this.byAgency, d.agencyKey, d);
  }

  drafts(): PartnerDraft[] {
    return [...this.all];
  }

  /** the partner this row belongs to, null for a new one, "conflict" for a contact owned by another agency */
  match(clean: CleanPartner): PartnerDraft | "conflict" | null {
    const byContact = new Set<PartnerDraft>();
    for (const k of clean.emailKeys) for (const d of this.byEmail.get(k) ?? []) byContact.add(d);
    for (const k of clean.phoneKeys) for (const d of this.byPhone.get(k) ?? []) byContact.add(d);
    if (byContact.size) {
      const candidates = [...byContact];
      // the same agency (or one side has no company name) → merge into it
      const same = candidates.find((d) => !clean.nameKey || !d.nameKey || d.nameKey === clean.nameKey);
      if (same) return same;
      // another name but the same contact person: one owner's other outlet / brand (a restaurant
      // group, an agency with two trade names). Its own contact, nothing to review.
      if (clean.personKey && candidates.some((d) => d.personKey === clean.personKey)) return null;
      return "conflict";
    }
    if (!clean.agencyKey) return null;
    const cityKnown = !clean.agencyKey.endsWith("|");
    // a row with only a name (no phone, no email) can only ever match on that name
    const nameOnly = !clean.phoneKeys.length && !clean.emailKeys.length;
    const agency = (this.byAgency.get(clean.agencyKey) ?? []).find((d) => {
      if (d.personKey && clean.personKey) return d.personKey === clean.personKey;
      // without a city, "Royal Holidays" is too common a name to merge two different numbers on
      return cityKnown || nameOnly;
    });
    return agency ?? null;
  }

  private static push(map: Map<string, PartnerDraft[]>, key: string, d: PartnerDraft): void {
    const list = map.get(key);
    if (!list) map.set(key, [d]);
    else if (!list.includes(d)) list.push(d);
  }
}
