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

type Row = { seenRun: string };

/** The copy of credit notes, recurring invoices and expenses, in memory, with the repository's rules. */
export class InMemoryZohoBooksExtrasStore implements ZohoBooksExtrasStore {
  readonly creditNoteRows = new Map<string, ZohoBooksCreditNote>();
  readonly recurringRows = new Map<string, ZohoBooksRecurring>();
  readonly expenseRows = new Map<string, ZohoBooksExpense>();
  readonly sectionState: ZohoBooksExtrasState = {
    sections: {
      credit_notes: { lastReadAt: null, lastError: null, rows: 0 },
      recurring: { lastReadAt: null, lastError: null, rows: 0 },
      expenses: { lastReadAt: null, lastError: null, rows: 0 },
    },
  };

  private map(section: ZohoBooksExtraSection): Map<string, Row> {
    return { credit_notes: this.creditNoteRows, recurring: this.recurringRows, expenses: this.expenseRows }[section];
  }

  async state() {
    return structuredClone(this.sectionState);
  }
  async sectionRead(section: ZohoBooksExtraSection, error: string | null, now: Date) {
    const s = this.sectionState.sections[section];
    s.lastError = error;
    s.rows = this.map(section).size;
    if (!error) s.lastReadAt = now;
  }

  private save<T>(map: Map<string, T>, rows: T[], key: (r: T) => string): number {
    let changed = 0;
    for (const row of rows) {
      const known = map.get(key(row));
      const { seenRun: _a, syncedAt: _b, ...now } = row as T & { seenRun: string; syncedAt: Date };
      const before = known ? (({ seenRun: _c, syncedAt: _d, ...rest }) => rest)(known as T & { seenRun: string; syncedAt: Date }) : null;
      if (JSON.stringify(before) !== JSON.stringify(now)) changed += 1;
      map.set(key(row), { ...row });
    }
    return changed;
  }
  async saveCreditNotes(rows: ZohoBooksCreditNote[]) {
    return this.save(this.creditNoteRows, rows, (r) => r.creditNoteId);
  }
  async saveRecurring(rows: ZohoBooksRecurring[]) {
    return this.save(this.recurringRows, rows, (r) => r.recurringId);
  }
  async saveExpenses(rows: ZohoBooksExpense[]) {
    return this.save(this.expenseRows, rows, (r) => r.expenseId);
  }
  async removeNotSeen(section: ZohoBooksExtraSection, run: string) {
    const map = this.map(section);
    let removed = 0;
    for (const [id, row] of map) if (row.seenRun !== run) map.delete(id), (removed += 1);
    return removed;
  }

  async creditNote(id: string) {
    return this.creditNoteRows.get(id) ?? null;
  }
  async recurring(id: string) {
    return this.recurringRows.get(id) ?? null;
  }
  async expense(id: string) {
    return this.expenseRows.get(id) ?? null;
  }
  async removeExpense(id: string) {
    this.expenseRows.delete(id);
  }

  private paged<T>(rows: T[], q: { page: number; pageSize: number }) {
    return { items: rows.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), total: rows.length };
  }
  private matches(text: string | null, ...fields: string[]) {
    return !text || fields.some((f) => f.toLowerCase().includes(text.toLowerCase()));
  }

  async listCreditNotes(q: ZohoCreditNoteQuery) {
    const rows = [...this.creditNoteRows.values()]
      .filter((c) => !q.customerIds || q.customerIds.includes(c.customerId))
      .filter((c) => !q.customerId || c.customerId === q.customerId)
      .filter((c) => q.status === "all" || c.status === q.status)
      .filter((c) => (!q.from || c.date >= q.from) && (!q.to || c.date <= q.to))
      .filter((c) => this.matches(q.search, c.number, c.customerName, c.referenceNumber))
      .sort((a, b) => b.date.localeCompare(a.date));
    return this.paged(rows, q);
  }
  async listRecurring(q: ZohoRecurringQuery) {
    const rows = [...this.recurringRows.values()]
      .filter((r) => !q.customerIds || q.customerIds.includes(r.customerId))
      .filter((r) => !q.customerId || r.customerId === q.customerId)
      .filter((r) => q.status === "all" || r.status === q.status)
      .filter((r) => this.matches(q.search, r.name, r.customerName));
    return this.paged(rows, q);
  }
  async listExpenses(q: ZohoExpenseQuery) {
    const rows = [...this.expenseRows.values()]
      .filter((e) => !q.category || e.accountName === q.category)
      .filter((e) => (!q.from || e.date >= q.from) && (!q.to || e.date <= q.to))
      .filter((e) => this.matches(q.search, e.description, e.accountName, e.referenceNumber))
      .sort((a, b) => b.date.localeCompare(a.date));
    return this.paged(rows, q);
  }

  async allCreditNotes(customerIds: string[] | null, cap: number) {
    return [...this.creditNoteRows.values()].filter((c) => !customerIds || customerIds.includes(c.customerId)).slice(0, cap);
  }
  async allRecurring(customerIds: string[] | null, cap: number) {
    return [...this.recurringRows.values()].filter((r) => !customerIds || customerIds.includes(r.customerId)).slice(0, cap);
  }
  async expensesBetween(from: string, to: string, cap: number) {
    return [...this.expenseRows.values()].filter((e) => e.date >= from && e.date <= to).slice(0, cap);
  }
  async expenseCategories() {
    return [...new Set([...this.expenseRows.values()].map((e) => e.accountName))].filter(Boolean).sort();
  }
}
