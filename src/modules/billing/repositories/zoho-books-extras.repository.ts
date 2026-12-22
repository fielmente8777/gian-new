import mongoose from "mongoose";

import type {
  ZohoBooksCreditNote,
  ZohoBooksExpense,
  ZohoBooksExtraSection,
  ZohoBooksExtrasState,
  ZohoBooksExtrasStore,
  ZohoBooksRecurring,
  ZohoCreditNoteQuery,
  ZohoExpenseQuery,
  ZohoRecurringQuery,
} from "../types/zoho-books-extras.types.js";

const STATE_ID = "books_extras";
const SECTIONS: ZohoBooksExtraSection[] = ["credit_notes", "recurring", "expenses"];

type Filter = Record<string, unknown>;
type Row = { lastModifiedTime: string; seenRun: string; syncedAt: Date };

/** One copied Zoho list: its collection, its id field and what "changed" means for it. */
interface Collection<T extends Row> {
  name: string;
  key: keyof T & string;
  /** the fields compared to tell whether a row changed */
  sign: (keyof T & string)[];
}

const CREDIT_NOTES: Collection<ZohoBooksCreditNote> = {
  name: "zoho_books_credit_notes",
  key: "creditNoteId",
  sign: ["lastModifiedTime", "status", "balancePaise", "totalPaise"],
};
const RECURRING: Collection<ZohoBooksRecurring> = {
  name: "zoho_books_recurring",
  key: "recurringId",
  sign: ["lastModifiedTime", "status", "nextInvoiceDate", "totalPaise"],
};
const EXPENSES: Collection<ZohoBooksExpense> = {
  name: "zoho_books_expenses",
  key: "expenseId",
  sign: ["lastModifiedTime", "status", "totalPaise", "date", "accountName"],
};

/**
 * zoho_books_credit_notes, zoho_books_recurring and zoho_books_expenses (the console's copy of
 * those Zoho lists) and when each was last read, in zoho_connection `_id: "books_extras"`.
 * All owned by billing.
 */
export class ZohoBooksExtrasRepository implements ZohoBooksExtrasStore {
  /** untyped on purpose: the helpers below serve all three collections */
  private rows<T extends Row>(c: Collection<T>) {
    return mongoose.connection.collection(c.name);
  }
  private get settings() {
    return mongoose.connection.collection<{ _id: string } & Record<string, unknown>>("zoho_connection");
  }
  private collectionOf(section: ZohoBooksExtraSection): Collection<Row> {
    const map = { credit_notes: CREDIT_NOTES, recurring: RECURRING, expenses: EXPENSES } as const;
    return map[section] as unknown as Collection<Row>;
  }

  async ensureIndexes(): Promise<void> {
    for (const c of [CREDIT_NOTES, RECURRING, EXPENSES] as Collection<Row>[]) {
      await this.rows(c).createIndex({ [c.key]: 1 }, { unique: true });
      await this.rows(c).createIndex({ seenRun: 1 });
    }
    await this.rows(CREDIT_NOTES).createIndex({ customerId: 1, date: -1 });
    await this.rows(CREDIT_NOTES).createIndex({ date: -1 });
    await this.rows(RECURRING).createIndex({ customerId: 1 });
    await this.rows(RECURRING).createIndex({ status: 1, nextInvoiceDate: 1 });
    await this.rows(EXPENSES).createIndex({ date: -1 });
    await this.rows(EXPENSES).createIndex({ accountName: 1, date: -1 });
  }

  async state(): Promise<ZohoBooksExtrasState> {
    const doc = (await this.settings.findOne({ _id: STATE_ID })) as { sections?: Partial<ZohoBooksExtrasState["sections"]> } | null;
    const sections = {} as ZohoBooksExtrasState["sections"];
    for (const s of SECTIONS) {
      const saved = doc?.sections?.[s];
      sections[s] = { lastReadAt: saved?.lastReadAt ?? null, lastError: saved?.lastError ?? null, rows: saved?.rows ?? 0 };
    }
    return { sections };
  }

  async sectionRead(section: ZohoBooksExtraSection, error: string | null, now: Date): Promise<void> {
    const rows = await this.rows(this.collectionOf(section)).estimatedDocumentCount();
    await this.settings.updateOne(
      { _id: STATE_ID },
      {
        $set: {
          [`sections.${section}.lastError`]: error,
          [`sections.${section}.rows`]: rows,
          ...(error ? {} : { [`sections.${section}.lastReadAt`]: now }),
        },
      },
      { upsert: true },
    );
  }

  saveCreditNotes(rows: ZohoBooksCreditNote[]): Promise<number> {
    return this.save(CREDIT_NOTES, rows);
  }
  saveRecurring(rows: ZohoBooksRecurring[]): Promise<number> {
    return this.save(RECURRING, rows);
  }
  saveExpenses(rows: ZohoBooksExpense[]): Promise<number> {
    return this.save(EXPENSES, rows);
  }

  async removeNotSeen(section: ZohoBooksExtraSection, run: string): Promise<number> {
    return (await this.rows(this.collectionOf(section)).deleteMany({ seenRun: { $ne: run } })).deletedCount;
  }

  creditNote(creditNoteId: string): Promise<ZohoBooksCreditNote | null> {
    return this.one(CREDIT_NOTES, creditNoteId);
  }
  recurring(recurringId: string): Promise<ZohoBooksRecurring | null> {
    return this.one(RECURRING, recurringId);
  }
  expense(expenseId: string): Promise<ZohoBooksExpense | null> {
    return this.one(EXPENSES, expenseId);
  }

  async removeExpense(expenseId: string): Promise<void> {
    await this.rows(EXPENSES).deleteOne({ expenseId });
  }

  listCreditNotes(q: ZohoCreditNoteQuery) {
    const and = this.customers(q.customerIds, q.customerId);
    if (q.status !== "all") and.push({ status: q.status });
    if (q.from) and.push({ date: { $gte: q.from } });
    if (q.to) and.push({ date: { $lte: q.to } });
    this.search(and, q.search, ["number", "customerName", "referenceNumber"]);
    return this.page(CREDIT_NOTES, and, { date: -1, creditNoteId: -1 }, q);
  }

  listRecurring(q: ZohoRecurringQuery) {
    const and = this.customers(q.customerIds, q.customerId);
    if (q.status !== "all") and.push({ status: q.status });
    this.search(and, q.search, ["name", "customerName"]);
    // what bills next comes first; stopped and expired ones (no next date) at the end
    return this.page(RECURRING, and, { status: 1, nextInvoiceDate: 1, recurringId: 1 }, q);
  }

  listExpenses(q: ZohoExpenseQuery) {
    const and: Filter[] = [];
    if (q.category) and.push({ accountName: q.category });
    if (q.from) and.push({ date: { $gte: q.from } });
    if (q.to) and.push({ date: { $lte: q.to } });
    this.search(and, q.search, ["description", "accountName", "referenceNumber", "vendorName", "customerName"]);
    return this.page(EXPENSES, and, { date: -1, expenseId: -1 }, q);
  }

  async allCreditNotes(customerIds: string[] | null, cap: number): Promise<ZohoBooksCreditNote[]> {
    return this.all(CREDIT_NOTES, customerIds ? { customerId: { $in: customerIds } } : {}, cap);
  }

  async allRecurring(customerIds: string[] | null, cap: number): Promise<ZohoBooksRecurring[]> {
    return this.all(RECURRING, customerIds ? { customerId: { $in: customerIds } } : {}, cap);
  }

  async expensesBetween(from: string, to: string, cap: number): Promise<ZohoBooksExpense[]> {
    return this.all(EXPENSES, { date: { $gte: from, $lte: to } }, cap);
  }

  async expenseCategories(): Promise<string[]> {
    return ((await this.rows(EXPENSES).distinct("accountName")) as string[]).filter(Boolean).sort();
  }

  // ─── shared ──────────────────────────────────────────────────────────────────────────

  private async save<T extends Row>(c: Collection<T>, rows: T[]): Promise<number> {
    if (!rows.length) return 0;
    const sign = (r: Partial<T>) => c.sign.map((f) => String(r[f])).join("|");
    const projection = Object.fromEntries([c.key, ...c.sign].map((f) => [f, 1]));
    const known = new Map(
      (
        await this.rows(c)
          .find({ [c.key]: { $in: rows.map((r) => r[c.key]) } } as Filter, { projection })
          .toArray()
      ).map((d) => [String((d as unknown as T)[c.key]), sign(d as unknown as Partial<T>)]),
    );
    await this.rows(c).bulkWrite(
      rows.map((row) => ({
        updateOne: { filter: { [c.key]: row[c.key] } as Filter, update: { $set: row as Filter }, upsert: true },
      })),
      { ordered: false },
    );
    return rows.filter((r) => known.get(String(r[c.key])) !== sign(r)).length;
  }

  private async one<T extends Row>(c: Collection<T>, id: string): Promise<T | null> {
    const doc = await this.rows(c).findOne({ [c.key]: id } as Filter);
    return doc ? (ZohoBooksExtrasRepository.strip(doc) as T) : null;
  }

  private async all<T extends Row>(c: Collection<T>, filter: Filter, cap: number): Promise<T[]> {
    const docs = await this.rows(c).find(filter).sort({ date: -1 }).limit(cap).toArray();
    return docs.map((d) => ZohoBooksExtrasRepository.strip(d) as T);
  }

  private async page<T extends Row>(
    c: Collection<T>,
    and: Filter[],
    sort: Record<string, 1 | -1>,
    q: { page: number; pageSize: number },
  ): Promise<{ items: T[]; total: number }> {
    const filter = and.length ? { $and: and } : {};
    const [items, total] = await Promise.all([
      this.rows(c)
        .find(filter)
        .sort(sort)
        .skip((q.page - 1) * q.pageSize)
        .limit(q.pageSize)
        .toArray(),
      this.rows(c).countDocuments(filter),
    ]);
    return { items: items.map((d) => ZohoBooksExtrasRepository.strip(d) as T), total };
  }

  private customers(customerIds: string[] | null, customerId: string | null): Filter[] {
    const and: Filter[] = [];
    if (customerIds) and.push({ customerId: { $in: customerIds } });
    if (customerId) and.push({ customerId });
    return and;
  }

  private search(and: Filter[], text: string | null, fields: string[]): void {
    if (!text) return;
    const re = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    and.push({ $or: fields.map((f) => ({ [f]: re })) });
  }

  private static strip<T extends { _id?: unknown }>(doc: T): Omit<T, "_id"> {
    const { _id, ...rest } = doc;
    return rest;
  }
}
