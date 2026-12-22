import mongoose from "mongoose";

import type {
  ZohoBooksInvoice,
  ZohoBooksInvoiceQuery,
  ZohoBooksMirrorState,
  ZohoBooksPayment,
  ZohoBooksPaymentQuery,
  ZohoBooksRunKind,
  ZohoBooksStore,
} from "../types/zoho-books.types.js";

const STATE_ID = "books_mirror";
const CLOSED = ["draft", "void"];

type Filter = Record<string, unknown>;

/**
 * zoho_books_invoices and zoho_books_payments (the console's copy of Zoho Books), and the
 * refresh state in zoho_connection `_id: "books_mirror"`. All owned by billing.
 */
export class ZohoBooksRepository implements ZohoBooksStore {
  private get invoiceRows() {
    return mongoose.connection.collection<ZohoBooksInvoice>("zoho_books_invoices");
  }
  private get paymentRows() {
    return mongoose.connection.collection<ZohoBooksPayment>("zoho_books_payments");
  }
  private get settings() {
    return mongoose.connection.collection<{ _id: string } & Record<string, unknown>>("zoho_connection");
  }

  async ensureIndexes(): Promise<void> {
    await this.invoiceRows.createIndex({ invoiceId: 1 }, { unique: true });
    await this.invoiceRows.createIndex({ date: -1 });
    await this.invoiceRows.createIndex({ customerId: 1, date: -1 });
    await this.invoiceRows.createIndex({ seenRun: 1 });
    await this.paymentRows.createIndex({ paymentId: 1 }, { unique: true });
    await this.paymentRows.createIndex({ date: -1 });
    await this.paymentRows.createIndex({ customerId: 1, date: -1 });
    await this.paymentRows.createIndex({ seenRun: 1 });
  }

  async mirrorState(): Promise<ZohoBooksMirrorState> {
    const doc = (await this.settings.findOne({ _id: STATE_ID })) as Partial<ZohoBooksMirrorState> | null;
    return {
      lastRecentAt: doc?.lastRecentAt ?? null,
      lastFullAt: doc?.lastFullAt ?? null,
      lastError: doc?.lastError ?? null,
      lastErrorAt: doc?.lastErrorAt ?? null,
      running: doc?.running ?? null,
      invoices: doc?.invoices ?? 0,
      payments: doc?.payments ?? 0,
    };
  }

  async claimRun(holder: string, kind: ZohoBooksRunKind, now: Date, staleBefore: Date): Promise<boolean> {
    await this.settings.updateOne({ _id: STATE_ID }, { $setOnInsert: { running: null } }, { upsert: true });
    const claimed = await this.settings.findOneAndUpdate(
      { _id: STATE_ID, $or: [{ running: null }, { "running.heartbeatAt": { $lt: staleBefore } }] },
      { $set: { running: { holder, kind, startedAt: now, heartbeatAt: now } } },
      { returnDocument: "after" },
    );
    return claimed !== null;
  }

  async heartbeat(holder: string, now: Date): Promise<void> {
    await this.settings.updateOne({ _id: STATE_ID, "running.holder": holder }, { $set: { "running.heartbeatAt": now } });
  }

  async finishRun(holder: string, kind: ZohoBooksRunKind, error: string | null, now: Date): Promise<void> {
    const counts = await this.countRows();
    await this.settings.updateOne(
      { _id: STATE_ID, "running.holder": holder },
      {
        $set: {
          running: null,
          invoices: counts.invoices,
          payments: counts.payments,
          ...(error
            ? { lastError: error, lastErrorAt: now }
            : { lastError: null, lastErrorAt: null, lastRecentAt: now, ...(kind === "full" ? { lastFullAt: now } : {}) }),
        },
      },
    );
  }

  async saveInvoices(rows: Omit<ZohoBooksInvoice, "remindedAt">[]): Promise<number> {
    if (!rows.length) return 0;
    const known = new Map(
      (
        await this.invoiceRows
          .find({ invoiceId: { $in: rows.map((r) => r.invoiceId) } }, { projection: { invoiceId: 1, lastModifiedTime: 1, status: 1, balancePaise: 1 } })
          .toArray()
      ).map((d) => [d.invoiceId, `${d.lastModifiedTime}|${d.status}|${d.balancePaise}`]),
    );
    await this.invoiceRows.bulkWrite(
      rows.map((row) => ({
        updateOne: {
          filter: { invoiceId: row.invoiceId },
          update: { $set: row, $setOnInsert: { remindedAt: null } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    return rows.filter((r) => known.get(r.invoiceId) !== `${r.lastModifiedTime}|${r.status}|${r.balancePaise}`).length;
  }

  async savePayments(rows: ZohoBooksPayment[]): Promise<number> {
    if (!rows.length) return 0;
    const sign = (p: Pick<ZohoBooksPayment, "lastModifiedTime" | "amountPaise" | "unusedPaise" | "date">) =>
      `${p.lastModifiedTime}|${p.amountPaise}|${p.unusedPaise}|${p.date}`;
    const known = new Map(
      (
        await this.paymentRows
          .find(
            { paymentId: { $in: rows.map((r) => r.paymentId) } },
            { projection: { paymentId: 1, lastModifiedTime: 1, amountPaise: 1, unusedPaise: 1, date: 1 } },
          )
          .toArray()
      ).map((d) => [d.paymentId, sign(d)]),
    );
    await this.paymentRows.bulkWrite(
      rows.map((row) => ({ updateOne: { filter: { paymentId: row.paymentId }, update: { $set: row }, upsert: true } })),
      { ordered: false },
    );
    return rows.filter((r) => known.get(r.paymentId) !== sign(r)).length;
  }

  async removeNotSeen(run: string): Promise<{ invoices: number; payments: number }> {
    const [invoices, payments] = await Promise.all([
      this.invoiceRows.deleteMany({ seenRun: { $ne: run } }),
      this.paymentRows.deleteMany({ seenRun: { $ne: run } }),
    ]);
    return { invoices: invoices.deletedCount, payments: payments.deletedCount };
  }

  async countRows(): Promise<{ invoices: number; payments: number }> {
    const [invoices, payments] = await Promise.all([
      this.invoiceRows.estimatedDocumentCount(),
      this.paymentRows.estimatedDocumentCount(),
    ]);
    return { invoices, payments };
  }

  async invoice(invoiceId: string): Promise<ZohoBooksInvoice | null> {
    const doc = await this.invoiceRows.findOne({ invoiceId });
    return doc ? ZohoBooksRepository.strip(doc) : null;
  }

  async claimReminder(invoiceId: string, now: Date, since: Date): Promise<boolean> {
    const doc = await this.invoiceRows.findOneAndUpdate(
      { invoiceId, $or: [{ remindedAt: null }, { remindedAt: { $lt: since } }] },
      { $set: { remindedAt: now } },
    );
    return doc !== null;
  }

  async releaseReminder(invoiceId: string): Promise<void> {
    await this.invoiceRows.updateOne({ invoiceId }, { $set: { remindedAt: null } });
  }

  async listInvoices(q: ZohoBooksInvoiceQuery): Promise<{ items: ZohoBooksInvoice[]; total: number }> {
    const and: Filter[] = [];
    if (q.customerIds) and.push({ customerId: { $in: q.customerIds } });
    if (q.customerId) and.push({ customerId: q.customerId });
    if (q.from) and.push({ date: { $gte: q.from } });
    if (q.to) and.push({ date: { $lte: q.to } });
    if (q.search) {
      const re = new RegExp(ZohoBooksRepository.escape(q.search), "i");
      and.push({ $or: [{ number: re }, { customerName: re }, { referenceNumber: re }] });
    }
    const open = { balancePaise: { $gt: 0 }, status: { $nin: CLOSED } };
    switch (q.status) {
      case "unpaid":
        and.push(open);
        break;
      case "overdue":
        and.push(open, { dueDate: { $ne: "", $lt: q.today } });
        break;
      case "partially_paid":
        and.push(open, { $expr: { $lt: ["$balancePaise", "$totalPaise"] } });
        break;
      case "paid":
      case "draft":
      case "void":
        and.push({ status: q.status });
        break;
      case "all":
        break;
    }
    const filter = and.length ? { $and: and } : {};
    const field = { date: "date", due_date: "dueDate", total: "totalPaise", balance: "balancePaise", customer: "customerName" }[q.sort];
    const dir = q.order === "asc" ? 1 : -1;
    const [items, total] = await Promise.all([
      this.invoiceRows
        .find(filter)
        .sort({ [field]: dir, invoiceId: dir })
        .skip((q.page - 1) * q.pageSize)
        .limit(q.pageSize)
        .toArray(),
      this.invoiceRows.countDocuments(filter),
    ]);
    return { items: items.map(ZohoBooksRepository.strip), total };
  }

  async listPayments(q: ZohoBooksPaymentQuery): Promise<{ items: ZohoBooksPayment[]; total: number }> {
    const and: Filter[] = [];
    if (q.customerIds) and.push({ customerId: { $in: q.customerIds } });
    if (q.customerId) and.push({ customerId: q.customerId });
    if (q.mode) and.push({ mode: q.mode });
    if (q.from) and.push({ date: { $gte: q.from } });
    if (q.to) and.push({ date: { $lte: q.to } });
    if (q.search) {
      const re = new RegExp(ZohoBooksRepository.escape(q.search), "i");
      and.push({ $or: [{ number: re }, { customerName: re }, { referenceNumber: re }, { invoiceNumbers: re }] });
    }
    const filter = and.length ? { $and: and } : {};
    const [items, total] = await Promise.all([
      this.paymentRows
        .find(filter)
        .sort({ date: -1, paymentId: -1 })
        .skip((q.page - 1) * q.pageSize)
        .limit(q.pageSize)
        .toArray(),
      this.paymentRows.countDocuments(filter),
    ]);
    return { items: items.map(ZohoBooksRepository.strip), total };
  }

  async allInvoices(customerIds: string[] | null, cap: number): Promise<ZohoBooksInvoice[]> {
    return (
      await this.invoiceRows
        .find(customerIds ? { customerId: { $in: customerIds } } : {})
        .sort({ date: -1 })
        .limit(cap)
        .toArray()
    ).map(ZohoBooksRepository.strip);
  }

  async allPayments(customerIds: string[] | null, cap: number): Promise<ZohoBooksPayment[]> {
    return (
      await this.paymentRows
        .find(customerIds ? { customerId: { $in: customerIds } } : {})
        .sort({ date: -1 })
        .limit(cap)
        .toArray()
    ).map(ZohoBooksRepository.strip);
  }

  async paymentModes(): Promise<string[]> {
    return ((await this.paymentRows.distinct("mode")) as string[]).filter(Boolean).sort();
  }

  private static escape(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  private static strip<T extends { _id?: unknown }>(doc: T): Omit<T, "_id"> {
    const { _id, ...rest } = doc;
    return rest;
  }
}
