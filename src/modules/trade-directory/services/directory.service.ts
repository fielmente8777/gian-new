import { AccessNotFoundError, EmptyPartnerError, MergeNotAllowedError, PartnerNotFoundError, TooManySelectedError } from "../errors/trade-directory.errors.js";
import type { AccessDecision, AccessRepository } from "../repositories/access.repository.js";
import { BULK_MAX, type BulkAction, type PartnerRepository, type PoolQuery, type Selection } from "../repositories/partner.repository.js";
import {
  type AccessRecord,
  type AccessStatus,
  type ChangeMark,
  type Creator,
  type HideMark,
  type PartnerEdit,
  type PartnerFields,
  type Facets,
  type PartnerFilter,
  type PartnerInput,
  type PartnerPage,
  type PartnerRecord,
  type PartnerStatus,
  type RelatedPartner,
  type Pool,
  type Segment,
} from "../types/trade-directory.types.js";
import { PartnerImporter, type PartnerDraft } from "./partner-importer.js";
import { PartnerNormalizer } from "./partner-normalizer.js";

const FACET_CACHE_MS = 60_000;
/** own contacts handed to a WhatsApp campaign at once (gian accepts at most 10,000 imported numbers) */
const WHATSAPP_CONTACTS_MAX = 10_000;

export type AddResult = "inserted" | "merged" | "duplicate";

/** what a client may change on a contact of Eazotel's directory (numbers and emails are masked to it) */
export type ClientEditInput = Partial<Pick<PartnerFields, "company" | "person" | "designation" | "city" | "state" | "segment" | "niche">> & {
  /** numbers / emails to add; the saved ones are never removed by a client */
  addPhones?: string[];
  addEmails?: string[];
};

/**
 * Lists, search, one-by-one add / edit / remove, and access requests. Used by both the hotel
 * dashboard (always scoped to the signed-in client) and the admin console.
 */
export class DirectoryService {
  private readonly facetCache = new Map<string, { at: number; value: Facets }>();

  constructor(
    private readonly partners: PartnerRepository,
    private readonly access: AccessRepository,
    private readonly importer: PartnerImporter,
    private readonly autoApprove: boolean,
    private readonly now: () => Date = () => new Date(),
  ) {}

  list(pool: PoolQuery, filter: PartnerFilter, limit: number, after?: string): Promise<PartnerPage> {
    return this.partners.list(pool, filter, limit, after);
  }

  /** Counts for the filter chips; cached a minute per list (imports clear it). */
  async facets(pool: PoolQuery): Promise<Facets> {
    const key = JSON.stringify(pool);
    const hit = this.facetCache.get(key);
    if (hit && Date.now() - hit.at < FACET_CACHE_MS) return hit.value;
    const value = await this.partners.facets(pool);
    if (this.facetCache.size > 500) this.facetCache.clear();
    this.facetCache.set(key, { at: Date.now(), value });
    return value;
  }

  invalidate(): void {
    this.facetCache.clear();
  }

  async get(id: string, allowed: (p: PartnerRecord) => boolean): Promise<PartnerRecord> {
    const partner = await this.partners.get(id);
    if (!partner || !allowed(partner)) throw new PartnerNotFoundError();
    return partner;
  }

  /** Adds one contact, merging it into a saved one when it is the same partner (same rules as imports). */
  async add(pool: Pool, creator: Creator, input: PartnerInput, defaultSegment: Segment = "unsorted"): Promise<{ result: AddResult; partner: PartnerRecord }> {
    if (!PartnerNormalizer.clean(input, defaultSegment)) throw new EmptyPartnerError();
    const { counts, ids } = await this.importer.importBatch({
      pool,
      creator,
      importId: null,
      rows: [input],
      defaultSegment,
      now: this.now(),
    });
    this.invalidate();
    const result: AddResult = counts.inserted ? "inserted" : counts.merged ? "merged" : "duplicate";
    let partner = ids[0] ? await this.partners.get(ids[0]) : null;
    if (!partner) {
      // an exact duplicate writes nothing: find the saved one to show it
      const clean = PartnerNormalizer.clean(input, defaultSegment)!;
      const [match] = await this.partners.findMatches(pool, {
        phoneKeys: clean.phoneKeys,
        emailKeys: clean.emailKeys,
        agencyKeys: clean.agencyKey ? [clean.agencyKey] : [],
      });
      partner = match?.id ? await this.partners.get(match.id) : null;
    }
    if (!partner) throw new PartnerNotFoundError();
    return { result, partner };
  }

  /** The client's own contacts with a mobile number (max 10,000: gian's campaign limit). */
  whatsappContacts(ndid: string, segments?: Segment[]) {
    return this.partners.whatsappContacts(ndid, segments, WHATSAPP_CONTACTS_MAX);
  }

  /**
   * Replaces the details of one contact (no merging: staff and owners fix typos here). `by` is
   * kept with the fields that changed, so staff see who changed what.
   */
  async edit(id: string, allowed: (p: PartnerRecord) => boolean, input: PartnerInput, by?: Omit<ChangeMark, "at">): Promise<PartnerRecord> {
    const current = await this.get(id, allowed);
    const clean = PartnerNormalizer.clean(input, current.segment);
    if (!clean) throw new EmptyPartnerError();
    const draft: PartnerDraft = {
      ...PartnerImporter.draft(clean, current.inDirectory),
      id,
      status: current.status === "hidden" ? "hidden" : clean.reviewReasons.length ? "review" : current.status,
      reviewReasons: clean.reviewReasons.length ? clean.reviewReasons : current.reviewReasons.filter((r) => r === "shared_contact" || r === "client_edited"),
    };
    return this.save(current, draft, by);
  }

  /**
   * A client corrects a contact of Eazotel's directory. Its numbers and emails are masked to it,
   * so it can change the names, place and category, and add a number or email (never remove
   * one). The change is live for everyone at once, and the contact goes to staff review
   * ("client_edited") with who did it, so staff can approve or fix it.
   */
  async clientEdit(id: string, ndid: string, approved: boolean, input: ClientEditInput, by: Omit<ChangeMark, "at">): Promise<PartnerRecord> {
    const current = await this.get(id, (p) => p.scope === "shared" && approved && p.status !== "hidden" && !p.hiddenFor.includes(ndid));
    const merged: PartnerInput = {
      ...DirectoryService.fieldsOf(current),
      ...Object.fromEntries(Object.entries(input).filter(([k, v]) => v !== undefined && k !== "addPhones" && k !== "addEmails")),
      phones: [...current.phones, ...(input.addPhones ?? [])],
      emails: [...current.emails, ...(input.addEmails ?? [])],
    };
    const clean = PartnerNormalizer.clean(merged, current.segment);
    if (!clean) throw new EmptyPartnerError();
    const draft: PartnerDraft = { ...PartnerImporter.draft(clean, current.inDirectory), id };
    const changes = DirectoryService.changes(current, draft.fields);
    if (!Object.keys(changes).length) return current;
    draft.status = "review";
    draft.reviewReasons = [...new Set([...current.reviewReasons, ...clean.reviewReasons, "client_edited" as const])];
    return this.save(current, draft, by);
  }

  private async save(current: PartnerRecord, draft: PartnerDraft, by?: Omit<ChangeMark, "at">): Promise<PartnerRecord> {
    const now = this.now();
    const changes = DirectoryService.changes(current, draft.fields);
    const edit: PartnerEdit | undefined = by && Object.keys(changes).length ? { by: { ...by, at: now }, changes } : undefined;
    const saved = await this.partners.replace(current.id, draft, now, edit);
    if (!saved) throw new PartnerNotFoundError();
    this.invalidate();
    return saved;
  }

  private static readonly FIELD_KEYS: (keyof PartnerFields)[] = [
    "company", "person", "designation", "phones", "emails", "city", "state", "segment", "niche", "grade",
    "address", "website", "instagram", "leadSource", "notes", "ref",
  ];

  private static fieldsOf(p: PartnerRecord): PartnerInput {
    return Object.fromEntries(DirectoryService.FIELD_KEYS.map((k) => [k, p[k]])) as PartnerInput;
  }

  /** the fields that differ, before and after */
  static changes(before: PartnerFields, after: PartnerFields): Record<string, { from: unknown; to: unknown }> {
    const out: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of DirectoryService.FIELD_KEYS)
      if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) out[k] = { from: before[k] ?? null, to: after[k] ?? null };
    return out;
  }

  // ── a client hiding contacts for itself ─────────────────────────────────────

  /**
   * "Hide" (Eazotel's directory) or "delete" (own contacts) on the dashboard: only this client
   * stops seeing them; the rows stay, and staff see who did it. Staff delete for good.
   */
  async hideFor(ndid: string, ids: string[], mark: Omit<HideMark, "at">, onlyOwn = false): Promise<number> {
    const n = await this.partners.hideFor(ndid, ids, { ...mark, at: this.now() }, onlyOwn);
    this.invalidate();
    return n;
  }

  async unhideFor(ndid: string, ids: string[]): Promise<number> {
    const n = await this.partners.unhideFor(ndid, ids);
    this.invalidate();
    return n;
  }

  // ── staff bulk actions (console checkboxes) ────────────────────────────────

  /** How many rows a selection covers; refuses more than BULK_MAX so nothing huge runs by mistake. */
  async countSelection(pool: PoolQuery, selection: Selection): Promise<number> {
    const n = await this.partners.countSelection(pool, selection);
    if (n > BULK_MAX) throw new TooManySelectedError(n, BULK_MAX);
    return n;
  }

  async bulkUpdate(pool: PoolQuery, selection: Selection, action: BulkAction): Promise<number> {
    await this.countSelection(pool, selection);
    const n = await this.partners.bulkUpdate(pool, selection, action, this.now());
    this.invalidate();
    return n;
  }

  /** a page of a selection for export (≤ 1,000 a call, cursor-paged) */
  exportPage(pool: PoolQuery, selection: Selection, limit: number, after?: string): Promise<PartnerPage> {
    return this.partners.selectionPage(pool, selection, Math.min(limit, 1_000), after);
  }

  async deleteSelection(pool: PoolQuery, selection: Selection): Promise<number> {
    await this.countSelection(pool, selection);
    const n = await this.partners.deleteSelection(pool, selection);
    this.invalidate();
    return n;
  }

  /** A contact and the ones it shares a phone, email or name with, for the review screen. */
  async related(id: string, allowed: (p: PartnerRecord) => boolean): Promise<{ partner: PartnerRecord; related: RelatedPartner[] }> {
    const found = await this.partners.related(id);
    if (!found || !allowed(found.partner)) throw new PartnerNotFoundError();
    return { ...found, related: found.related.filter((r) => allowed(r.partner)) };
  }

  /**
   * Folds one contact into another of the same list: the kept one gets whatever it lacks (name,
   * person, city…) and the other's phones and emails (up to 6 each); nothing it has is
   * overwritten. The merged-in contact is deleted. Returns the kept contact.
   */
  async merge(sourceId: string, intoId: string, allowed: (p: PartnerRecord) => boolean): Promise<PartnerRecord> {
    if (sourceId === intoId) throw new MergeNotAllowedError("Pick another contact to merge into.");
    const [source, target] = await Promise.all([this.partners.draft(sourceId), this.partners.draft(intoId)]);
    if (!source || !target) throw new PartnerNotFoundError();
    if (source.pool.scope !== target.pool.scope || source.pool.ownerNdid !== target.pool.ownerNdid)
      throw new MergeNotAllowedError("Only contacts in the same list can be merged.");
    await this.get(sourceId, allowed);
    await this.get(intoId, allowed);

    const clean = PartnerNormalizer.clean(source.draft.fields, target.draft.fields.segment);
    const kept = target.draft;
    if (clean) {
      // the merged-in one's "shared contact" was this very clash: it doesn't carry over
      clean.reviewReasons = clean.reviewReasons.filter((r) => r !== "shared_contact");
      PartnerImporter.merge(kept, clean, source.inDirectory);
    }
    const saved = await this.partners.replace(intoId, kept, this.now());
    if (!saved) throw new PartnerNotFoundError();
    await this.partners.delete(sourceId);
    this.invalidate();
    return saved;
  }

  async setStatus(id: string, status: PartnerStatus): Promise<PartnerRecord> {
    const saved = await this.partners.setStatus(id, status, this.now());
    if (!saved) throw new PartnerNotFoundError();
    this.invalidate();
    return saved;
  }

  async remove(id: string, allowed: (p: PartnerRecord) => boolean): Promise<PartnerRecord> {
    const current = await this.get(id, allowed);
    await this.partners.delete(id);
    this.invalidate();
    return current;
  }

  async removeMany(pool: PoolQuery, ids: string[]): Promise<number> {
    const n = await this.partners.deleteMany(pool, ids);
    this.invalidate();
    return n;
  }

  // ── access to the shared directory ─────────────────────────────────────────

  accessOf(ndid: string): Promise<AccessRecord> {
    return this.access.get(ndid);
  }

  requestAccess(ndid: string, by: string, hotelName: string | null, note: string | null): Promise<AccessRecord> {
    return this.access.request({ ndid, by, hotelName, note, approve: this.autoApprove }, this.now());
  }

  decideAccess(ndid: string, status: AccessDecision, by: string, hotelName: string | null, segments?: Segment[] | null, staffNote?: string | null) {
    return this.access.decide(ndid, status, by, hotelName, this.now(), segments, staffNote);
  }

  decideAccessMany(ndids: string[], status: AccessDecision, by: string) {
    return this.access.decideMany(ndids, status, by, this.now());
  }

  async setAccessSegments(ndid: string, segments: Segment[] | null) {
    const result = await this.access.setSegments(ndid, segments);
    if (!result) throw new AccessNotFoundError();
    this.invalidate();
    return result;
  }

  /**
   * What a client may see of Eazotel's directory: null when it has no approved access, else the
   * categories it is limited to (undefined = every category).
   */
  async sharedLimit(ndid: string): Promise<{ segments: Segment[] | undefined } | null> {
    const a = await this.access.get(ndid);
    if (a.status !== "approved") return null;
    return { segments: a.segments ?? undefined };
  }

  /** true when a shared contact is in the categories the client may use */
  static inLimit(p: PartnerRecord, limit: { segments: Segment[] | undefined }): boolean {
    return !limit.segments || limit.segments.includes(p.segment);
  }

  listAccess(status: AccessStatus | undefined, limit: number): Promise<AccessRecord[]> {
    return this.access.list(status, limit);
  }

  pendingAccess(): Promise<number> {
    return this.access.pendingCount();
  }
}
