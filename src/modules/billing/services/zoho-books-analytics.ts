import type { ZohoBooksInvoice, ZohoBooksPayment } from "../types/zoho-books.types.js";

const CLOSED = new Set(["draft", "void"]);
const DAY_MS = 86_400_000;
const TOP_CUSTOMERS = 10;
const MONTHS_SHOWN = 12;

export type AgingBucket = "current" | "1-30" | "31-60" | "61-90" | "90+";
const BUCKETS: AgingBucket[] = ["current", "1-30", "31-60", "61-90", "90+"];

/** The dashboard's figures. Paise everywhere; dates YYYY-MM-DD, months YYYY-MM. */
export interface ZohoBooksOverview {
  range: { from: string; to: string };
  totals: {
    /** sent invoices dated in the range (drafts and void left out) */
    invoicedPaise: number;
    invoiceCount: number;
    /** payments received in the range */
    collectedPaise: number;
    paymentCount: number;
    /** GST inside the invoiced amount, worked out at the billing GST rate (Zoho's list has no tax split) */
    gstEstimatePaise: number;
    gstPercent: number;
    writtenOffPaise: number;
    /** collected ÷ invoiced in the range, 0–100 (can pass 100 when old invoices are paid) */
    collectionRatePercent: number;
    /** today, whatever the range */
    outstandingPaise: number;
    openCount: number;
    overduePaise: number;
    overdueCount: number;
    /** average of the last three whole months */
    avgMonthlyCollectedPaise: number;
    /** received but not yet put against an invoice */
    unusedPaise: number;
  };
  monthly: { month: string; invoicedPaise: number; collectedPaise: number }[];
  aging: { bucket: AgingBucket; paise: number; count: number }[];
  topCustomers: {
    customerId: string;
    name: string;
    invoicedPaise: number;
    paidPaise: number;
    outstandingPaise: number;
    invoiceCount: number;
  }[];
  paymentModes: { mode: string; paise: number; count: number }[];
  statusCounts: Record<string, number>;
  /** true when the copy had more rows than were read (figures then cover the newest only) */
  truncated: boolean;
}

/**
 * Works the Zoho dashboard's figures out of the local copy. Pure: no database, no clock, so the
 * numbers can be tested exactly.
 */
export class ZohoBooksAnalytics {
  static overview(input: {
    invoices: ZohoBooksInvoice[];
    payments: ZohoBooksPayment[];
    from: string;
    to: string;
    today: string;
    gstPercent: number;
    truncated: boolean;
  }): ZohoBooksOverview {
    const { invoices, payments, from, to, today, gstPercent } = input;
    const inRange = (date: string) => date >= from && date <= to;
    const sent = invoices.filter((i) => !CLOSED.has(i.status));
    const ranged = sent.filter((i) => inRange(i.date));
    const rangedPayments = payments.filter((p) => inRange(p.date));
    const open = sent.filter((i) => i.balancePaise > 0);
    const overdue = open.filter((i) => ZohoBooksAnalytics.isOverdue(i, today));

    const invoicedPaise = ZohoBooksAnalytics.sum(ranged, (i) => i.totalPaise);
    const collectedPaise = ZohoBooksAnalytics.sum(rangedPayments, (p) => p.amountPaise);

    return {
      range: { from, to },
      totals: {
        invoicedPaise,
        invoiceCount: ranged.length,
        collectedPaise,
        paymentCount: rangedPayments.length,
        gstEstimatePaise: Math.round(invoicedPaise - (invoicedPaise * 100) / (100 + gstPercent)),
        gstPercent,
        writtenOffPaise: ZohoBooksAnalytics.sum(ranged, (i) => i.writeOffPaise),
        collectionRatePercent: invoicedPaise > 0 ? Math.round((collectedPaise / invoicedPaise) * 1000) / 10 : 0,
        outstandingPaise: ZohoBooksAnalytics.sum(open, (i) => i.balancePaise),
        openCount: open.length,
        overduePaise: ZohoBooksAnalytics.sum(overdue, (i) => i.balancePaise),
        overdueCount: overdue.length,
        avgMonthlyCollectedPaise: ZohoBooksAnalytics.avgLastMonths(payments, today, 3),
        unusedPaise: ZohoBooksAnalytics.sum(payments, (p) => p.unusedPaise),
      },
      monthly: ZohoBooksAnalytics.monthly(sent, payments, to),
      aging: ZohoBooksAnalytics.aging(open, today),
      topCustomers: ZohoBooksAnalytics.topCustomers(ranged, open),
      paymentModes: ZohoBooksAnalytics.modes(rangedPayments),
      statusCounts: ZohoBooksAnalytics.statusCounts(
        invoices.filter((i) => inRange(i.date)),
        today,
      ),
      truncated: input.truncated,
    };
  }

  /** What the console shows as the status: Zoho's, with "overdue" worked out from today. */
  static displayStatus(invoice: Pick<ZohoBooksInvoice, "status" | "balancePaise" | "totalPaise" | "dueDate">, today: string): string {
    if (CLOSED.has(invoice.status) || invoice.status === "paid") return invoice.status;
    if (invoice.balancePaise <= 0) return "paid";
    if (ZohoBooksAnalytics.isOverdue(invoice, today)) return "overdue";
    if (invoice.balancePaise < invoice.totalPaise) return "partially_paid";
    return invoice.status === "overdue" ? "sent" : invoice.status || "sent";
  }

  static isOverdue(invoice: Pick<ZohoBooksInvoice, "status" | "balancePaise" | "dueDate">, today: string): boolean {
    return !CLOSED.has(invoice.status) && invoice.balancePaise > 0 && invoice.dueDate !== "" && invoice.dueDate < today;
  }

  /** Whole days between two YYYY-MM-DD dates (b − a). */
  static daysBetween(a: string, b: string): number {
    return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
  }

  /** "2026-12" → "2026-11" */
  static previousMonth(month: string): string {
    const [y, m] = month.split("-").map(Number) as [number, number];
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  }

  private static monthly(sent: ZohoBooksInvoice[], payments: ZohoBooksPayment[], to: string) {
    const months: string[] = [];
    let month = to.slice(0, 7);
    for (let i = 0; i < MONTHS_SHOWN; i += 1) {
      months.unshift(month);
      month = ZohoBooksAnalytics.previousMonth(month);
    }
    const rows = new Map(months.map((m) => [m, { month: m, invoicedPaise: 0, collectedPaise: 0 }]));
    for (const i of sent) {
      const row = rows.get(i.date.slice(0, 7));
      if (row) row.invoicedPaise += i.totalPaise;
    }
    for (const p of payments) {
      const row = rows.get(p.date.slice(0, 7));
      if (row) row.collectedPaise += p.amountPaise;
    }
    return [...rows.values()];
  }

  private static aging(open: ZohoBooksInvoice[], today: string) {
    const rows = new Map(BUCKETS.map((b) => [b, { bucket: b, paise: 0, count: 0 }]));
    for (const i of open) {
      const late = i.dueDate ? ZohoBooksAnalytics.daysBetween(i.dueDate, today) : 0;
      const bucket: AgingBucket = late <= 0 ? "current" : late <= 30 ? "1-30" : late <= 60 ? "31-60" : late <= 90 ? "61-90" : "90+";
      const row = rows.get(bucket)!;
      row.paise += i.balancePaise;
      row.count += 1;
    }
    return [...rows.values()];
  }

  private static topCustomers(ranged: ZohoBooksInvoice[], open: ZohoBooksInvoice[]) {
    const byCustomer = new Map<string, ZohoBooksOverview["topCustomers"][number]>();
    const row = (i: ZohoBooksInvoice) => {
      const key = i.customerId || i.customerName;
      let r = byCustomer.get(key);
      if (!r) {
        r = { customerId: i.customerId, name: i.customerName, invoicedPaise: 0, paidPaise: 0, outstandingPaise: 0, invoiceCount: 0 };
        byCustomer.set(key, r);
      }
      return r;
    };
    for (const i of ranged) {
      const r = row(i);
      r.invoicedPaise += i.totalPaise;
      r.paidPaise += Math.max(0, i.totalPaise - i.balancePaise - i.writeOffPaise);
      r.invoiceCount += 1;
    }
    for (const i of open) row(i).outstandingPaise += i.balancePaise;
    return [...byCustomer.values()]
      .filter((r) => r.invoicedPaise > 0 || r.outstandingPaise > 0)
      .sort((a, b) => b.invoicedPaise - a.invoicedPaise || b.outstandingPaise - a.outstandingPaise)
      .slice(0, TOP_CUSTOMERS);
  }

  private static modes(payments: ZohoBooksPayment[]) {
    const rows = new Map<string, { mode: string; paise: number; count: number }>();
    for (const p of payments) {
      const mode = p.mode || "other";
      const r = rows.get(mode) ?? { mode, paise: 0, count: 0 };
      r.paise += p.amountPaise;
      r.count += 1;
      rows.set(mode, r);
    }
    return [...rows.values()].sort((a, b) => b.paise - a.paise);
  }

  private static statusCounts(invoices: ZohoBooksInvoice[], today: string): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const i of invoices) {
      const s = ZohoBooksAnalytics.displayStatus(i, today);
      counts[s] = (counts[s] ?? 0) + 1;
    }
    return counts;
  }

  private static avgLastMonths(payments: ZohoBooksPayment[], today: string, months: number): number {
    const wanted = new Set<string>();
    let month = ZohoBooksAnalytics.previousMonth(today.slice(0, 7));
    for (let i = 0; i < months; i += 1) {
      wanted.add(month);
      month = ZohoBooksAnalytics.previousMonth(month);
    }
    const total = ZohoBooksAnalytics.sum(
      payments.filter((p) => wanted.has(p.date.slice(0, 7))),
      (p) => p.amountPaise,
    );
    return Math.round(total / months);
  }

  private static sum<T>(rows: T[], pick: (row: T) => number): number {
    let total = 0;
    for (const row of rows) total += pick(row);
    return total;
  }
}
