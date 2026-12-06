import mongoose, { Types } from "mongoose";

import { ObjectIds } from "../../../shared/database/object-id.js";
import type { ImportStore, MatchKeys, PartnerDraft } from "../services/partner-importer.js";
import { PartnerNormalizer } from "../services/partner-normalizer.js";
import {
  type ChangeMark,
  type Channel,
  type Creator,
  type HideMark,
  type PartnerEdit,
  type RemovedEmail,
  type Facets,
  type PartnerFields,
  type PartnerFilter,
  type PartnerPage,
  type PartnerRecord,
  type PartnerScope,
  type PartnerStatus,
  type RelatedPartner,
  type Pool,
  type ReviewReason,
  type Segment,
} from "../types/trade-directory.types.js";

interface PartnerDoc extends PartnerFields {
  _id: Types.ObjectId;
  scope: PartnerScope;
  ownerNdid: string | null;
  createdBy: Creator;
  status: PartnerStatus;
  reviewReasons: ReviewReason[];
  phoneKeys: string[];
  emailKeys: string[];
  agencyKey: string | null;
  personKey: string | null;
  nameKey: string | null;
  tokens: string[];
  stateKey: string | null;
  cityKey: string | null;
  mobile: boolean;
  reach: { email: boolean; whatsapp: boolean; phone: boolean };
  inDirectory: boolean;
  optOut: { email: boolean; whatsapp: boolean; call: boolean };
  contactCount: number;
  lastContactedAt: Date | null;
  /** outreach messages in the current 7-day window, from every hotel (weekly cap) */
  window?: { start: Date; count: number };
  sources: { importId: string | null; by: Creator["kind"]; ndid: string | null; at: Date }[];
  /** clients that hid / deleted it for themselves (the row stays for everyone else) */
  hiddenFor?: string[];
  hiddenBy?: HideMark[];
  updatedBy?: ChangeMark | null;
  edits?: PartnerEdit[];
  /** written by gian (TradeBadEmails) */
  removedEmails?: RemovedEmail[];
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Which rows a list covers: the shared directory, one client's own contacts, or (staff only)
 * every client's own contacts (`ownerNdid: undefined` with scope private).
 */
export interface PoolQuery {
  scope: PartnerScope | "any";
  ownerNdid?: string | null;
  /** a client's "both" view: Eazotel's shared list OR this client's own contacts (scope "any") */
  clientNdid?: string;
  /** clients never see hidden rows */
  includeHidden: boolean;
  /** a client's lists: leave out what this client hid or deleted for itself */
  viewerNdid?: string;
  /** a client's "Hidden by me" list: only what this client hid */
  onlyHiddenBy?: string;
  /**
   * a client whose access staff limited to some categories (e.g. only travel agents): Eazotel's
   * shared rows outside these never show. Unset = every category. The client's own contacts are
   * never limited.
   */
  sharedSegments?: Segment[];
}

/** a bulk change staff make from the console (checkboxes) */
export type BulkAction = "approve" | "hide" | "show" | "restore";

/** most rows one bulk action may cover */
export const BULK_MAX = 60_000;
const HIDE_MARKS_KEPT = 50;
const EDITS_KEPT = 30;

export interface Recipient {
  id: string;
  company: string | null;
  person: string | null;
  phones: string[];
  emails: string[];
  mobile: boolean;
  optOut: PartnerDoc["optOut"];
}

/** picked ids, or everyone matching a filter */
export interface Selection {
  ids?: string[];
  filter?: PartnerFilter;
}

const FIND_MATCH_LIMIT = 5_000;
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
type Filter = mongoose.mongo.Filter<PartnerDoc>;

/** `trade_partners`: every directory and client contact, one collection. See README. */
export class PartnerRepository implements ImportStore {
  private get collection() {
    return mongoose.connection.collection<PartnerDoc>("trade_partners");
  }

  async ensureIndexes(): Promise<void> {
    const pool = { scope: 1, ownerNdid: 1 } as const;
    await Promise.all([
      this.collection.createIndex({ ...pool, phoneKeys: 1 }),
      this.collection.createIndex({ ...pool, emailKeys: 1 }),
      this.collection.createIndex({ ...pool, agencyKey: 1 }),
      this.collection.createIndex({ ...pool, status: 1, _id: 1 }),
      this.collection.createIndex({ ...pool, segment: 1, _id: 1 }),
      this.collection.createIndex({ ...pool, stateKey: 1, cityKey: 1, _id: 1 }),
      this.collection.createIndex({ ...pool, tokens: 1 }),
      // staff filter "hidden / deleted by a client"
      this.collection.createIndex({ "hiddenFor.0": 1 }, { sparse: true }),
    ]);
  }

  // ── import ────────────────────────────────────────────────────────────────

  async findMatches(pool: Pool, keys: MatchKeys): Promise<PartnerDraft[]> {
    const or: Filter[] = [];
    if (keys.phoneKeys.length) or.push({ phoneKeys: { $in: keys.phoneKeys } });
    if (keys.emailKeys.length) or.push({ emailKeys: { $in: keys.emailKeys } });
    if (keys.agencyKeys.length) or.push({ agencyKey: { $in: keys.agencyKeys } });
    if (!or.length) return [];
    const docs = await this.collection
      .find({ scope: pool.scope, ownerNdid: pool.ownerNdid, $or: or })
      .limit(FIND_MATCH_LIMIT)
      .toArray();
    return docs.map(PartnerRepository.toDraft);
  }

  /** A saved partner as the importer works on it, with its list. */
  async draft(id: string): Promise<{ draft: PartnerDraft; pool: Pool; inDirectory: boolean } | null> {
    const _id = ObjectIds.parse(id);
    const doc = _id ? await this.collection.findOne({ _id }) : null;
    if (!doc) return null;
    return { draft: PartnerRepository.toDraft(doc), pool: { scope: doc.scope, ownerNdid: doc.ownerNdid ?? null }, inDirectory: Boolean(doc.inDirectory) };
  }

  /**
   * The contacts in the same list as `id` that share one of its phones or emails, or its agency
   * name: what staff compare when a contact is marked for review. At most 20, the closest first.
   */
  async related(id: string): Promise<{ partner: PartnerRecord; related: RelatedPartner[] } | null> {
    const _id = ObjectIds.parse(id);
    const doc = _id ? await this.collection.findOne({ _id }) : null;
    if (!doc) return null;
    const phoneKeys = doc.phoneKeys ?? [];
    const emailKeys = doc.emailKeys ?? [];
    const or: Filter[] = [];
    if (phoneKeys.length) or.push({ phoneKeys: { $in: phoneKeys } });
    if (emailKeys.length) or.push({ emailKeys: { $in: emailKeys } });
    if (doc.nameKey) or.push({ nameKey: doc.nameKey });
    if (!or.length) return { partner: PartnerRepository.record(doc), related: [] };
    const docs = await this.collection
      .find({ scope: doc.scope, ownerNdid: doc.ownerNdid ?? null, _id: { $ne: doc._id }, $or: or })
      .limit(40)
      .toArray();
    const related = docs
      .map((d) => {
        const sharedPhones = (d.phoneKeys ?? []).flatMap((k, i) => (phoneKeys.includes(k) ? [d.phones?.[i] ?? k] : []));
        const sharedEmails = (d.emailKeys ?? []).filter((e) => emailKeys.includes(e));
        return { partner: PartnerRepository.record(d), sharedPhones, sharedEmails, sameName: Boolean(doc.nameKey && d.nameKey === doc.nameKey) };
      })
      .sort((a, b) => b.sharedPhones.length + b.sharedEmails.length - (a.sharedPhones.length + a.sharedEmails.length))
      .slice(0, 20);
    return { partner: PartnerRepository.record(doc), related };
  }

  private static toDraft(d: PartnerDoc): PartnerDraft {
    return {
      id: d._id.toHexString(),
      fields: PartnerRepository.fields(d),
      phoneKeys: [...(d.phoneKeys ?? [])],
      emailKeys: [...(d.emailKeys ?? [])],
      agencyKey: d.agencyKey ?? null,
      personKey: d.personKey ?? null,
      nameKey: d.nameKey ?? null,
      mobile: Boolean(d.mobile),
      status: d.status,
      reviewReasons: [...(d.reviewReasons ?? [])],
      inDirectory: Boolean(d.inDirectory),
      changed: false,
    };
  }

  async existingKeys(pool: Pool, keys: Pick<MatchKeys, "phoneKeys" | "emailKeys">): Promise<Set<string>> {
    const or: Filter[] = [];
    if (keys.phoneKeys.length) or.push({ phoneKeys: { $in: keys.phoneKeys } });
    if (keys.emailKeys.length) or.push({ emailKeys: { $in: keys.emailKeys } });
    if (!or.length) return new Set();
    const wanted = new Set([...keys.phoneKeys, ...keys.emailKeys]);
    const found = new Set<string>();
    const cursor = this.collection
      .find({ scope: pool.scope, ownerNdid: pool.ownerNdid, $or: or }, { projection: { phoneKeys: 1, emailKeys: 1 } })
      .limit(FIND_MATCH_LIMIT);
    for await (const d of cursor)
      for (const k of [...(d.phoneKeys ?? []), ...(d.emailKeys ?? [])]) if (wanted.has(k)) found.add(k);
    return found;
  }

  async save(pool: Pool, creator: Creator, importId: string | null, drafts: PartnerDraft[], now: Date): Promise<string[]> {
    const source = { importId, by: creator.kind, ndid: creator.ndid, at: now };
    const ids: string[] = [];
    const ops: mongoose.mongo.AnyBulkWriteOperation<PartnerDoc>[] = drafts.map((d) => {
      const derived = PartnerRepository.derived(d);
      if (d.id === null) {
        const _id = new Types.ObjectId();
        d.id = _id.toHexString();
        ids.push(d.id);
        return {
          insertOne: {
            document: {
              _id,
              scope: pool.scope,
              ownerNdid: pool.ownerNdid,
              createdBy: creator,
              ...d.fields,
              ...derived,
              optOut: { email: false, whatsapp: false, call: false },
              contactCount: 0,
              lastContactedAt: null,
              sources: [source],
              createdAt: now,
              updatedAt: now,
            },
          },
        };
      }
      ids.push(d.id);
      return {
        updateOne: {
          filter: { _id: new Types.ObjectId(d.id), scope: pool.scope, ownerNdid: pool.ownerNdid },
          update: {
            $set: { ...d.fields, ...derived, updatedAt: now },
            $push: { sources: { $each: [source], $slice: -20 } },
            // a client importing or adding a contact it deleted earlier wants it back
            ...(pool.scope === "private" && pool.ownerNdid
              ? { $pull: { hiddenFor: pool.ownerNdid, hiddenBy: { ndid: pool.ownerNdid } } }
              : {}),
          },
        },
      };
    });
    if (ops.length) await this.collection.bulkWrite(ops, { ordered: false });
    return ids;
  }

  private static derived(d: PartnerDraft) {
    return {
      status: d.status,
      reviewReasons: d.reviewReasons,
      phoneKeys: d.phoneKeys,
      emailKeys: d.emailKeys,
      agencyKey: d.agencyKey,
      personKey: d.personKey,
      nameKey: d.nameKey,
      tokens: PartnerNormalizer.tokens(d.fields),
      stateKey: d.fields.state?.toLowerCase() ?? null,
      cityKey: d.fields.city?.toLowerCase() ?? null,
      mobile: d.mobile,
      reach: { email: d.emailKeys.length > 0, whatsapp: d.mobile, phone: d.phoneKeys.length > 0 },
      inDirectory: d.inDirectory,
    };
  }

  // ── lists ─────────────────────────────────────────────────────────────────

  /** Cursor pages in insertion order (_id), so page 300 is as fast as page 1. */
  async list(pool: PoolQuery, filter: PartnerFilter, limit: number, after?: string): Promise<PartnerPage> {
    return this.pageOf(PartnerRepository.query(pool, filter), limit, after);
  }

  /** A page of a staff selection (picked ids or a filter), for export. */
  selectionPage(pool: PoolQuery, selection: Selection, limit: number, after?: string): Promise<PartnerPage> {
    return this.pageOf(PartnerRepository.selectionQuery(pool, selection), limit, after);
  }

  private async pageOf(query: Filter, limit: number, after?: string): Promise<PartnerPage> {
    const afterId = after ? ObjectIds.parse(after) : null;
    const pageQuery: Filter = afterId ? { ...query, _id: { $gt: afterId } } : query;
    const [docs, total] = await Promise.all([
      this.collection.find(pageQuery).sort({ _id: 1 }).limit(limit + 1).toArray(),
      afterId ? Promise.resolve(null) : this.collection.countDocuments(query),
    ]);
    const more = docs.length > limit;
    const items = docs.slice(0, limit).map(PartnerRepository.record);
    return { items, nextCursor: more ? items[items.length - 1]!.id : null, total };
  }

  async facets(pool: PoolQuery): Promise<Facets> {
    const [result] = await this.collection
      .aggregate<{
        total: { n: number }[];
        segments: { _id: Segment; n: number }[];
        states: { _id: string; n: number }[];
        cities: { _id: { city: string; state: string | null }; n: number }[];
        reach: { email: number; whatsapp: number; phone: number }[];
      }>([
        { $match: PartnerRepository.query(pool, {}) },
        {
          $facet: {
            total: [{ $count: "n" }],
            segments: [{ $group: { _id: "$segment", n: { $sum: 1 } } }],
            states: [
              { $match: { state: { $ne: null } } },
              { $group: { _id: "$state", n: { $sum: 1 } } },
              { $sort: { n: -1 } },
              { $limit: 80 },
            ],
            cities: [
              { $match: { city: { $ne: null } } },
              { $group: { _id: { city: "$city", state: "$state" }, n: { $sum: 1 } } },
              { $sort: { n: -1 } },
              { $limit: 400 },
            ],
            reach: [
              {
                $group: {
                  _id: null,
                  email: { $sum: { $cond: ["$reach.email", 1, 0] } },
                  whatsapp: { $sum: { $cond: ["$reach.whatsapp", 1, 0] } },
                  phone: { $sum: { $cond: ["$reach.phone", 1, 0] } },
                },
              },
            ],
          },
        },
      ])
      .toArray();
    const counts = new Map(result?.segments.map((s) => [s._id, s.n]));
    return {
      total: result?.total[0]?.n ?? 0,
      // every category that has contacts (the screens add labels and icons from the categories list)
      segments: [...counts.entries()].filter(([s]) => Boolean(s)).map(([segment, count]) => ({ segment, count })).sort((a, b) => b.count - a.count),
      states: (result?.states ?? []).map((s) => ({ state: s._id, count: s.n })),
      cities: (result?.cities ?? []).map((c) => ({ city: c._id.city, state: c._id.state ?? null, count: c.n })),
      reach: {
        email: result?.reach[0]?.email ?? 0,
        whatsapp: result?.reach[0]?.whatsapp ?? 0,
        phone: result?.reach[0]?.phone ?? 0,
      },
    };
  }

  async get(id: string): Promise<PartnerRecord | null> {
    const _id = ObjectIds.parse(id);
    const doc = _id ? await this.collection.findOne({ _id }) : null;
    return doc ? PartnerRepository.record(doc) : null;
  }

  /** Saves new details; `edit` (who, what changed) is kept for staff when given. */
  async replace(id: string, draft: PartnerDraft, now: Date, edit?: PartnerEdit): Promise<PartnerRecord | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const doc = await this.collection.findOneAndUpdate(
      { _id },
      {
        $set: { ...draft.fields, ...PartnerRepository.derived(draft), updatedAt: now, ...(edit ? { updatedBy: edit.by } : {}) },
        ...(edit ? { $push: { edits: { $each: [edit], $slice: -EDITS_KEPT } } } : {}),
      },
      { returnDocument: "after" },
    );
    return doc ? PartnerRepository.record(doc) : null;
  }

  /**
   * A client hides contacts for itself only: Eazotel's directory rows it may see, or its own
   * contacts ("delete" on the dashboard). Nothing is removed; staff see who did it.
   */
  async hideFor(clientNdid: string, ids: string[], mark: HideMark, onlyOwn = false): Promise<number> {
    const _ids = PartnerRepository.objectIds(ids);
    if (!_ids.length) return 0;
    const own: Filter = { scope: "private", ownerNdid: clientNdid };
    const res = await this.collection.updateMany(
      {
        _id: { $in: _ids },
        $or: onlyOwn ? [own] : [{ scope: "shared", ownerNdid: null, status: { $ne: "hidden" } }, own],
        hiddenFor: { $ne: clientNdid },
      },
      { $addToSet: { hiddenFor: clientNdid }, $push: { hiddenBy: { $each: [mark], $slice: -HIDE_MARKS_KEPT } } },
    );
    return res.modifiedCount;
  }

  /** A client shows again contacts of Eazotel's directory it hid. */
  async unhideFor(clientNdid: string, ids: string[]): Promise<number> {
    const _ids = PartnerRepository.objectIds(ids);
    if (!_ids.length) return 0;
    const res = await this.collection.updateMany(
      { _id: { $in: _ids }, scope: "shared", hiddenFor: clientNdid },
      { $pull: { hiddenFor: clientNdid, hiddenBy: { ndid: clientNdid } } },
    );
    return res.modifiedCount;
  }

  /** How many rows a staff selection covers (picked ids, or everything matching a filter). */
  countSelection(pool: PoolQuery, selection: Selection): Promise<number> {
    return this.collection.countDocuments(PartnerRepository.selectionQuery(pool, selection));
  }

  /** Staff bulk change: approve, mark for review, hide / show, restore what clients hid. */
  async bulkUpdate(pool: PoolQuery, selection: Selection, action: BulkAction, now: Date): Promise<number> {
    const query = PartnerRepository.selectionQuery(pool, selection);
    let update: mongoose.mongo.UpdateFilter<PartnerDoc>;
    switch (action) {
      case "approve":
        // only contacts under review: approving never shows a hidden one again
        query.status = "review";
        update = { $set: { status: "active", reviewReasons: [], updatedAt: now } };
        break;
      case "hide":
        update = { $set: { status: "hidden", updatedAt: now } };
        break;
      case "show":
        // only hidden ones go back to listed; a contact under review stays under review
        query.status = "hidden";
        update = { $set: { status: "active", updatedAt: now } };
        break;
      case "restore":
        query["hiddenFor.0"] = { $exists: true };
        update = { $set: { hiddenFor: [], hiddenBy: [], updatedAt: now } };
        break;
    }
    const res = await this.collection.updateMany(query, update);
    return res.modifiedCount;
  }

  /** Staff: deletes a selection for good. */
  async deleteSelection(pool: PoolQuery, selection: Selection): Promise<number> {
    const res = await this.collection.deleteMany(PartnerRepository.selectionQuery(pool, selection));
    return res.deletedCount;
  }

  private static selectionQuery(pool: PoolQuery, selection: Selection): Filter {
    const query = PartnerRepository.query(pool, selection.filter ?? {});
    if (selection.ids) query._id = { $in: PartnerRepository.objectIds(selection.ids) };
    return query;
  }

  private static objectIds(ids: string[]): Types.ObjectId[] {
    return ids.map(ObjectIds.parse).filter((i): i is Types.ObjectId => i !== null);
  }

  async setStatus(id: string, status: PartnerStatus, now: Date): Promise<PartnerRecord | null> {
    const _id = ObjectIds.parse(id);
    if (!_id) return null;
    const set: Partial<PartnerDoc> = { status, updatedAt: now };
    if (status === "active") set.reviewReasons = [];
    const doc = await this.collection.findOneAndUpdate({ _id }, { $set: set }, { returnDocument: "after" });
    return doc ? PartnerRepository.record(doc) : null;
  }

  async delete(id: string): Promise<boolean> {
    const _id = ObjectIds.parse(id);
    if (!_id) return false;
    return (await this.collection.deleteOne({ _id })).deletedCount === 1;
  }

  async deleteMany(pool: PoolQuery, ids: string[]): Promise<number> {
    const _ids = ids.map(ObjectIds.parse).filter((i): i is Types.ObjectId => i !== null);
    if (!_ids.length) return 0;
    const res = await this.collection.deleteMany({ ...PartnerRepository.poolFilter(pool), _id: { $in: _ids } });
    return res.deletedCount;
  }

  // ── outreach ──────────────────────────────────────────────────────────────

  /** The partner ids in `pool` matching `filter`, or picked from `ids`, up to `limit`. */
  async resolveIds(pool: PoolQuery, selection: { ids?: string[]; filter?: PartnerFilter }, limit: number): Promise<string[]> {
    const query = PartnerRepository.query(pool, selection.filter ?? {});
    if (selection.ids) {
      const _ids = selection.ids.map(ObjectIds.parse).filter((i): i is Types.ObjectId => i !== null);
      query._id = { $in: _ids };
    }
    const docs = await this.collection.find(query, { projection: { _id: 1 } }).sort({ _id: 1 }).limit(limit).toArray();
    return docs.map((d) => d._id.toHexString());
  }

  /**
   * The client's OWN contacts that WhatsApp can reach (an Indian mobile, not opted out, not
   * hidden), as name + E.164 number, for the hotel's own WhatsApp campaign. Never Eazotel's
   * shared list: those numbers stay on the server. At most `limit`, in a cursor (no big array
   * of documents in memory).
   */
  async whatsappContacts(ownerNdid: string, segments: Segment[] | undefined, limit: number): Promise<{ name: string; phone: string }[]> {
    const q: Filter = {
      scope: "private",
      ownerNdid,
      mobile: true,
      status: { $ne: "hidden" },
      hiddenFor: { $ne: ownerNdid },
      "optOut.whatsapp": { $ne: true },
    };
    if (segments?.length) q.segment = { $in: segments };
    const out: { name: string; phone: string }[] = [];
    const seen = new Set<string>();
    const cursor = this.collection
      .find(q, { projection: { company: 1, person: 1, phones: 1 } })
      .sort({ _id: 1 })
      .limit(limit * 2);
    for await (const d of cursor) {
      // phones are stored mobiles first, as "+91 98100 12345"
      const digits = (d.phones ?? [])[0]?.replace(/\D/g, "") ?? "";
      if (!/^91[6-9]\d{9}$/.test(digits) || seen.has(digits)) continue;
      seen.add(digits);
      out.push({ name: (d.person ?? d.company ?? "").slice(0, 100), phone: `+${digits}` });
      if (out.length >= limit) break;
    }
    return out;
  }

  async recipients(ids: string[]): Promise<Recipient[]> {
    const _ids = ids.map(ObjectIds.parse).filter((i): i is Types.ObjectId => i !== null);
    const docs = await this.collection
      .find(
        { _id: { $in: _ids } },
        { projection: { company: 1, person: 1, phones: 1, emails: 1, mobile: 1, optOut: 1 } },
      )
      .toArray();
    return docs.map((d) => ({
      id: d._id.toHexString(),
      company: d.company ?? null,
      person: d.person ?? null,
      phones: d.phones ?? [],
      emails: d.emails ?? [],
      mobile: Boolean(d.mobile),
      optOut: d.optOut ?? { email: false, whatsapp: false, call: false },
    }));
  }

  /**
   * Takes one slot of the partner's weekly allowance, atomically: false when they already got
   * `cap` messages in the last 7 days (from any hotel) or opted out of this channel.
   */
  async takeContactSlot(id: string, channel: Channel, cap: number, now: Date): Promise<boolean> {
    const _id = ObjectIds.parse(id);
    if (!_id) return false;
    const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const fresh = { $or: [{ $eq: [{ $ifNull: ["$window.start", null] }, null] }, { $lt: ["$window.start", weekAgo] }] };
    const res = await this.collection.updateOne(
      {
        _id,
        [`optOut.${channel}`]: { $ne: true },
        $or: [{ window: { $exists: false } }, { "window.start": { $lt: weekAgo } }, { "window.count": { $lt: cap } }],
      },
      [
        {
          $set: {
            window: {
              start: { $cond: [fresh, now, "$window.start"] },
              count: { $cond: [fresh, 1, { $add: ["$window.count", 1] }] },
            },
            contactCount: { $add: [{ $ifNull: ["$contactCount", 0] }, 1] },
            lastContactedAt: now,
          },
        },
      ],
    );
    return res.modifiedCount === 1;
  }

  async optOut(id: string, channel: Channel, now: Date): Promise<boolean> {
    const _id = ObjectIds.parse(id);
    if (!_id) return false;
    const res = await this.collection.updateOne({ _id }, { $set: { [`optOut.${channel}`]: true, updatedAt: now } });
    return res.matchedCount === 1;
  }

  // ── helpers ───────────────────────────────────────────────────────────────

  private static poolFilter(pool: PoolQuery): Filter {
    const q: Filter = {};
    const limit = pool.sharedSegments ? { segment: { $in: pool.sharedSegments } } : {};
    if (pool.clientNdid)
      q.$or = [
        { scope: "shared", ownerNdid: null, ...limit },
        { scope: "private", ownerNdid: pool.clientNdid },
      ];
    else {
      if (pool.scope !== "any") q.scope = pool.scope;
      if (pool.ownerNdid !== undefined) q.ownerNdid = pool.ownerNdid;
      // in $and so a category filter on top (q.segment) narrows it instead of replacing it
      if (pool.sharedSegments && pool.scope === "shared") q.$and = [limit];
    }
    if (!pool.includeHidden) q.status = { $ne: "hidden" };
    if (pool.onlyHiddenBy) q.hiddenFor = pool.onlyHiddenBy;
    else if (pool.viewerNdid) q.hiddenFor = { $ne: pool.viewerNdid };
    return q;
  }

  static query(pool: PoolQuery, f: PartnerFilter): Filter {
    const q = PartnerRepository.poolFilter(pool);
    if (f.status) q.status = f.status;
    if (f.segments?.length) q.segment = { $in: f.segments };
    else if (f.segment) q.segment = f.segment;
    if (f.state) q.stateKey = f.state.toLowerCase();
    if (f.city) q.cityKey = f.city.toLowerCase();
    if (f.reach) q[`reach.${f.reach}`] = true;
    if (f.createdBy) q["createdBy.kind"] = f.createdBy;
    if (f.clientAction === "edited") q["updatedBy.kind"] = "client";
    else if (f.clientAction === "hidden") q["hiddenFor.0"] = { $exists: true };
    const words = (f.search ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 1)
      .slice(0, 5);
    const digits = (f.search ?? "").replace(/\D/g, "");
    if (digits.length >= 6 && digits.length === (f.search ?? "").replace(/[\s+-]/g, "").length)
      q.phoneKeys = { $regex: `^${escapeRegex(digits.slice(-10))}` };
    else if (f.search?.includes("@")) q.emailKeys = f.search.trim().toLowerCase();
    else if (words.length) q.tokens = { $all: words.map((w) => new RegExp(`^${escapeRegex(w)}`)) };
    return q;
  }

  static fields(d: PartnerDoc): PartnerFields {
    return {
      company: d.company ?? null,
      person: d.person ?? null,
      designation: d.designation ?? null,
      phones: [...(d.phones ?? [])],
      emails: [...(d.emails ?? [])],
      city: d.city ?? null,
      state: d.state ?? null,
      segment: d.segment ?? "unsorted",
      niche: d.niche ?? null,
      grade: d.grade ?? null,
      address: d.address ?? null,
      website: d.website ?? null,
      instagram: d.instagram ?? null,
      leadSource: d.leadSource ?? null,
      notes: d.notes ?? null,
      ref: d.ref ?? null,
    };
  }

  static record(d: PartnerDoc): PartnerRecord {
    return {
      id: d._id.toHexString(),
      ...PartnerRepository.fields(d),
      scope: d.scope,
      ownerNdid: d.ownerNdid ?? null,
      createdBy: d.createdBy,
      status: d.status ?? "active",
      reviewReasons: d.reviewReasons ?? [],
      reach: d.reach ?? { email: false, whatsapp: false, phone: false },
      optOut: d.optOut ?? { email: false, whatsapp: false, call: false },
      inDirectory: Boolean(d.inDirectory),
      contactCount: d.contactCount ?? 0,
      lastContactedAt: d.lastContactedAt ?? null,
      hiddenFor: d.hiddenFor ?? [],
      hiddenBy: d.hiddenBy ?? [],
      updatedBy: d.updatedBy ?? null,
      edits: d.edits ?? [],
      removedEmails: d.removedEmails ?? [],
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
  }
}
