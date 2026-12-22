import type { ZohoBooksPayment } from "../types/zoho-books.types.js";
import type { ZohoBooksCreditNote, ZohoBooksExpense, ZohoBooksRecurring } from "../types/zoho-books-extras.types.js";

export interface CreditNoteSummary {
  /** credit notes with credit left to use or refund */
  openCount: number;
  openBalancePaise: number;
  /** every credit note except void and draft */
  issuedCount: number;
  issuedPaise: number;
  draftCount: number;
  voidCount: number;
}

export interface RecurringSummary {
  active: number;
  stopped: number;
  expired: number;
  /** what the active profiles bill in an average month */
  monthlyPaise: number;
  /** active profiles whose next invoice is due in the next 30 days */
  next30Days: { count: number; paise: number };
  /** the next invoices to go out, soonest first */
  upcoming: ZohoBooksRecurring[];
}

export interface ExpenseSummary {
  totalPaise: number;
  count: number;
  /** money received from customers over the same dates */
  collectedPaise: number;
  /** collected − expenses */
  netPaise: number;
  /** biggest first; past the top 8, the rest are one "Other" row */
  byCategory: { name: string; paise: number; count: number }[];
  /** the 12 months ending with `to`'s month, oldest first */
  monthly: { month: string; expensesPaise: number; collectedPaise: number }[];
  truncated: boolean;
}

const TOP_CATEGORIES = 8;

/** How many of a profile's invoices go out in an average month. */
const PER_MONTH: Record<string, number> = { days: 365 / 12, weeks: 52 / 12, months: 1, years: 1 / 12 };

/** Figures for the console's credit note, recurring invoice and expense pages. Pure. */
export class ZohoBooksExtrasAnalytics {
  static creditNotes(notes: ZohoBooksCreditNote[]): CreditNoteSummary {
    const out: CreditNoteSummary = {
      openCount: 0,
      openBalancePaise: 0,
      issuedCount: 0,
      issuedPaise: 0,
      draftCount: 0,
      voidCount: 0,
    };
    for (const n of notes) {
      if (n.status === "void") out.voidCount += 1;
      else if (n.status === "draft") out.draftCount += 1;
      else {
        out.issuedCount += 1;
        out.issuedPaise += n.totalPaise;
        if (n.balancePaise > 0) {
          out.openCount += 1;
          out.openBalancePaise += n.balancePaise;
        }
      }
    }
    return out;
  }

  static recurring(profiles: ZohoBooksRecurring[], today: string): RecurringSummary {
    const in30 = ZohoBooksExtrasAnalytics.addDays(today, 30);
    const active = profiles.filter((p) => p.status === "active");
    const due = active.filter((p) => p.nextInvoiceDate && p.nextInvoiceDate >= today && p.nextInvoiceDate <= in30);
    return {
      active: active.length,
      stopped: profiles.filter((p) => p.status === "stopped").length,
      expired: profiles.filter((p) => p.status === "expired").length,
      monthlyPaise: Math.round(
        active.reduce((sum, p) => sum + (p.totalPaise * (PER_MONTH[p.frequency] ?? 1)) / Math.max(1, p.repeatEvery), 0),
      ),
      next30Days: { count: due.length, paise: due.reduce((sum, p) => sum + p.totalPaise, 0) },
      upcoming: active
        .filter((p) => p.nextInvoiceDate >= today)
        .sort((a, b) => a.nextInvoiceDate.localeCompare(b.nextInvoiceDate))
        .slice(0, 5),
    };
  }

  static expenses(input: {
    expenses: ZohoBooksExpense[];
    payments: ZohoBooksPayment[];
    from: string;
    to: string;
    truncated: boolean;
  }): ExpenseSummary {
    const inRange = (date: string) => date >= input.from && date <= input.to;
    const spent = input.expenses.filter((e) => inRange(e.date));
    const totalPaise = spent.reduce((sum, e) => sum + e.totalPaise, 0);
    const collectedPaise = input.payments.filter((p) => inRange(p.date)).reduce((sum, p) => sum + p.amountPaise, 0);

    const categories = new Map<string, { paise: number; count: number }>();
    for (const e of spent) {
      const name = e.accountName || "Uncategorised";
      const row = categories.get(name) ?? { paise: 0, count: 0 };
      row.paise += e.totalPaise;
      row.count += 1;
      categories.set(name, row);
    }
    const sorted = [...categories].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.paise - a.paise);
    const rest = sorted.slice(TOP_CATEGORIES);
    const byCategory = rest.length
      ? [
          ...sorted.slice(0, TOP_CATEGORIES),
          {
            name: "Other",
            paise: rest.reduce((s, c) => s + c.paise, 0),
            count: rest.reduce((s, c) => s + c.count, 0),
          },
        ]
      : sorted;

    const months = ZohoBooksExtrasAnalytics.lastMonths(input.to.slice(0, 7), 12);
    const monthly = months.map((month) => ({
      month,
      expensesPaise: input.expenses.filter((e) => e.date.startsWith(month)).reduce((s, e) => s + e.totalPaise, 0),
      collectedPaise: input.payments.filter((p) => p.date.startsWith(month)).reduce((s, p) => s + p.amountPaise, 0),
    }));

    return {
      totalPaise,
      count: spent.length,
      collectedPaise,
      netPaise: collectedPaise - totalPaise,
      byCategory,
      monthly,
      truncated: input.truncated,
    };
  }

  /** "2026-12" and the 11 months before it, oldest first */
  static lastMonths(last: string, count: number): string[] {
    const [y, m] = last.split("-").map(Number) as [number, number];
    return Array.from({ length: count }, (_, i) => {
      const d = new Date(Date.UTC(y, m - 1 - (count - 1 - i), 1));
      return d.toISOString().slice(0, 7);
    });
  }

  private static addDays(day: string, days: number): string {
    const d = new Date(`${day}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
}
