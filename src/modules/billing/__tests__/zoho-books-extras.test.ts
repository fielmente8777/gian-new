import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { ZohoBooksExtrasAnalytics } from "../services/zoho-books-extras-analytics.js";
import { ZohoBooksExtrasService } from "../services/zoho-books-extras.service.js";
import { ZohoBooksService } from "../services/zoho-books.service.js";
import type { ZohoBooksExpense, ZohoBooksRecurring } from "../types/zoho-books-extras.types.js";
import type { ZohoBooksPayment } from "../types/zoho-books.types.js";
import { InMemoryZohoBooksExtrasStore } from "./zoho-books-extras-fakes.js";
import { connectedZoho, FakeZohoLedger, InMemoryZohoBooksStore } from "./zoho-books-fakes.js";

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };
// 2026-12-22 12:00 in India
const NOW = new Date("2026-12-22T06:30:00Z");

const rejects = (promise: Promise<unknown>, code: string) =>
  assert.rejects(promise, (err: { code?: string }) => {
    assert.equal(err.code, code);
    return true;
  });

describe("Zoho credit notes, recurring invoices and expenses", () => {
  let store: InMemoryZohoBooksStore;
  let extrasStore: InMemoryZohoBooksExtrasStore;
  let zoho: FakeZohoLedger;
  let books: ZohoBooksService;
  let extras: ZohoBooksExtrasService;
  let renewed: string[];

  beforeEach(() => {
    store = new InMemoryZohoBooksStore();
    extrasStore = new InMemoryZohoBooksExtrasStore();
    zoho = new FakeZohoLedger();
    renewed = [];
    books = new ZohoBooksService(
      store,
      connectedZoho,
      zoho,
      async (id) => renewed.push(id),
      async () => 18,
      silent as never,
      () => NOW,
      async () => undefined,
    );
    extras = new ZohoBooksExtrasService(extrasStore, books, store, connectedZoho, zoho, silent as never, () => NOW);
    for (const section of extras.sections()) books.addSection(section);
    zoho.addInvoice({ invoiceId: "i1" }); // ₹1,180 due, cust-1
    zoho.addInvoice({ invoiceId: "other", customerId: "cust-2" });
    for (const id of ["c1", "c2", "c3"]) zoho.addCreditNote({ creditNoteId: id });
    zoho.addRecurring({ recurringId: "r1" });
    zoho.addRecurring({ recurringId: "r2", status: "stopped" });
    zoho.addExpense({ expenseId: "e1" });
  });

  describe("the copy", () => {
    it("the refresh copies all three lists with invoices, and a full one drops what was deleted", async () => {
      await books.run("full");
      assert.equal(extrasStore.creditNoteRows.size, 3);
      assert.equal(extrasStore.recurringRows.size, 2);
      assert.equal(extrasStore.expenseRows.size, 1);
      assert.equal(extrasStore.creditNoteRows.get("c1")?.balancePaise, 50_000, "rupees become paise");
      zoho.creditNotes.delete("c2");
      await books.run("full");
      assert.equal(extrasStore.creditNoteRows.has("c2"), false);
      const state = await extras.state();
      assert.equal(state.sections.expenses.lastReadAt?.getTime(), NOW.getTime());
      assert.equal(state.sections.credit_notes.rows, 2);
    });

    it("a list Zoho refuses is noted on it, and the rest still read", async () => {
      zoho.failingLists.add("recurringPage");
      await books.run("full");
      const state = await extras.state();
      assert.match(state.sections.recurring.lastError ?? "", /not enabled/);
      assert.equal(state.sections.recurring.lastReadAt, null);
      assert.equal(extrasStore.expenseRows.size, 1, "expenses read after the failing list");
      assert.equal((await books.status()).lastError, null, "invoices and payments are fine");
    });

    it("Zoho's call limit in a list stops the whole run", async () => {
      zoho.rateLimitAfter = 3; // invoices, payments, credit notes… then the limit
      await books.run("full");
      assert.match((await books.status()).lastError ?? "", /call limit/);
    });
  });

  describe("credit notes", () => {
    beforeEach(async () => {
      await books.run("full");
    });

    it("a new credit note can pay an invoice at once, as much as both allow, and renews a paid plan", async () => {
      const out = await extras.createCreditNote({
        customerId: "cust-1",
        date: "2026-12-20",
        referenceNumber: "Room downgrade",
        lines: [{ description: "Downgrade refund", amountPaise: 200_000 }],
        taxId: null,
        notes: "",
        applyToInvoiceId: "i1",
      });
      assert.equal(out.applyError, null);
      assert.equal(out.applied?.amountPaise, 118_000, "only what was due");
      assert.equal(out.applied?.invoice?.status, "paid");
      assert.equal(out.creditNote.balancePaise, 82_000, "₹2,000 − ₹1,180 left");
      assert.deepEqual(renewed, ["i1"]);
    });

    it("refuses credit on another customer's invoice, or more than is left or due", async () => {
      await rejects(extras.applyCreditNote("c1", "other", 10_000), "ZOHO_ACTION_NOT_ALLOWED");
      await rejects(extras.applyCreditNote("c1", "i1", 60_000), "ZOHO_ACTION_NOT_ALLOWED");
      zoho.addCreditNote({ creditNoteId: "big", total: 5000, balance: 5000 });
      await rejects(extras.applyCreditNote("big", "i1", 200_000), "ZOHO_ACTION_NOT_ALLOWED");
      const ok = await extras.applyCreditNote("c1", "i1", 50_000);
      assert.equal(ok.creditNote.status, "closed");
      assert.equal(ok.invoice?.balancePaise, 68_000);
    });

    it("refunds come from a bank or cash account and never exceed the credit left", async () => {
      const refund = { date: "2026-12-21", mode: "banktransfer" as const, referenceNumber: "UTR1", description: "" };
      await rejects(
        extras.refundCreditNote("c1", { ...refund, amountPaise: 10_000, fromAccountId: "acc-rent" }),
        "ZOHO_ACTION_NOT_ALLOWED",
      );
      await rejects(
        extras.refundCreditNote("c1", { ...refund, amountPaise: 60_000, fromAccountId: "acc-bank" }),
        "ZOHO_ACTION_NOT_ALLOWED",
      );
      await rejects(
        extras.refundCreditNote("c1", { ...refund, amountPaise: 10_000, fromAccountId: "acc-bank", date: "2026-12-25" }),
        "ZOHO_ACTION_NOT_ALLOWED",
      );
      const out = await extras.refundCreditNote("c1", { ...refund, amountPaise: 20_000, fromAccountId: "acc-bank" });
      assert.equal(out.creditNote.balancePaise, 30_000);
      assert.equal(zoho.refunds[0]?.amount, 200, "rupees to Zoho");
    });

    it("voids only a credit note none of which was used", async () => {
      await extras.applyCreditNote("c1", "i1", 10_000);
      await rejects(extras.voidCreditNote("c1"), "ZOHO_ACTION_NOT_ALLOWED");
      assert.equal((await extras.voidCreditNote("c2")).creditNote.status, "void");
    });

    it("sums open credit", async () => {
      await extras.applyCreditNote("c1", "i1", 50_000);
      const summary = await extras.creditNoteSummary(null);
      assert.equal(summary.openCount, 2);
      assert.equal(summary.openBalancePaise, 100_000);
      assert.equal(summary.issuedCount, 3);
    });
  });

  describe("recurring invoices", () => {
    beforeEach(async () => {
      await books.run("full");
    });

    it("stops an active one and resumes a stopped one, reading Zoho first", async () => {
      assert.equal((await extras.stopRecurring("r1")).status, "stopped");
      await rejects(extras.stopRecurring("r1"), "ZOHO_ACTION_NOT_ALLOWED");
      assert.equal((await extras.resumeRecurring("r2")).status, "active");
      await rejects(extras.resumeRecurring("r2"), "ZOHO_ACTION_NOT_ALLOWED");
    });

    it("refuses a profile deleted in Zoho", async () => {
      zoho.recurringProfiles.delete("r1");
      await rejects(extras.stopRecurring("r1"), "ZOHO_ACTION_NOT_ALLOWED");
    });
  });

  describe("expenses", () => {
    beforeEach(async () => {
      await books.run("full");
    });

    const expense = {
      accountId: "acc-rent",
      paidThroughAccountId: "acc-bank",
      date: "2026-12-20",
      amountPaise: 150_000,
      taxId: null,
      isInclusiveTax: true,
      referenceNumber: "",
      description: "Office rent",
    };

    it("adds one to Zoho and the copy, from the chart of accounts only", async () => {
      const made = await extras.createExpense(expense);
      assert.equal(made.totalPaise, 150_000);
      assert.equal(made.accountName, "Rent");
      assert.equal(zoho.createdExpenses[0]?.amount, 1500);
      await rejects(extras.createExpense({ ...expense, accountId: "acc-sales" }), "ZOHO_ACTION_NOT_ALLOWED");
      await rejects(extras.createExpense({ ...expense, paidThroughAccountId: "acc-rent" }), "ZOHO_ACTION_NOT_ALLOWED");
      await rejects(extras.createExpense({ ...expense, date: "2026-12-23" }), "ZOHO_ACTION_NOT_ALLOWED");
      await rejects(extras.createExpense({ ...expense, taxId: "no-such-tax" }), "ZOHO_ACTION_NOT_ALLOWED");
    });

    it("reads the chart of accounts once for ten minutes", async () => {
      await extras.expenseAccounts();
      await extras.expenseAccounts();
      assert.equal(zoho.calls.filter((c) => c === "accounts").length, 1);
      const accounts = await extras.expenseAccounts();
      assert.deepEqual(accounts.paidThrough.map((a) => a.accountId).sort(), ["acc-bank", "acc-cash"]);
    });

    it("deletes one, but not one already billed to a customer", async () => {
      await extras.deleteExpense("e1");
      assert.equal(extrasStore.expenseRows.has("e1"), false);
      assert.equal(zoho.expenses.has("e1"), false);
      zoho.addExpense({ expenseId: "billed", status: "invoiced" });
      await rejects(extras.deleteExpense("billed"), "ZOHO_ACTION_NOT_ALLOWED");
    });
  });
});

describe("credit note, recurring and expense figures", () => {
  const recurringRow = (p: Partial<ZohoBooksRecurring>): ZohoBooksRecurring => ({
    recurringId: "r",
    name: "",
    status: "active",
    customerId: "c",
    customerName: "",
    frequency: "months",
    repeatEvery: 1,
    startDate: "",
    endDate: "",
    nextInvoiceDate: "2027-01-05",
    lastSentDate: "",
    totalPaise: 120_000,
    currency: "INR",
    lastModifiedTime: "",
    seenRun: "",
    syncedAt: NOW,
    ...p,
  });

  it("recurring: what they bill in an average month, and what goes out in 30 days", () => {
    const s = ZohoBooksExtrasAnalytics.recurring(
      [
        recurringRow({ recurringId: "monthly" }),
        recurringRow({ recurringId: "quarterly", repeatEvery: 3, nextInvoiceDate: "2027-03-01" }),
        recurringRow({ recurringId: "yearly", frequency: "years", nextInvoiceDate: "2027-01-10" }),
        recurringRow({ recurringId: "stopped", status: "stopped" }),
      ],
      "2026-12-22",
    );
    assert.equal(s.active, 3);
    assert.equal(s.stopped, 1);
    assert.equal(s.monthlyPaise, 120_000 + 40_000 + 10_000);
    assert.deepEqual(s.next30Days, { count: 2, paise: 240_000 });
    assert.deepEqual(
      s.upcoming.map((r) => r.recurringId),
      ["monthly", "yearly", "quarterly"],
    );
  });

  it("expenses: by category with an Other row, against money received, month by month", () => {
    const exp = (date: string, accountName: string, totalPaise: number) => ({ date, accountName, totalPaise }) as ZohoBooksExpense;
    const pay = (date: string, amountPaise: number) => ({ date, amountPaise }) as ZohoBooksPayment;
    const names = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
    const s = ZohoBooksExtrasAnalytics.expenses({
      expenses: [...names.map((n, i) => exp("2026-12-05", n, (10 - i) * 1000)), exp("2026-11-30", "A", 99_000)],
      payments: [pay("2026-12-10", 100_000), pay("2026-11-10", 5_000)],
      from: "2026-12-01",
      to: "2026-12-31",
      truncated: false,
    });
    assert.equal(s.totalPaise, 55_000);
    assert.equal(s.count, 10);
    assert.equal(s.collectedPaise, 100_000);
    assert.equal(s.netPaise, 45_000);
    assert.equal(s.byCategory.length, 9);
    assert.deepEqual(s.byCategory.at(-1), { name: "Other", paise: 3_000, count: 2 });
    assert.equal(s.monthly.length, 12);
    assert.deepEqual(s.monthly.at(-1), { month: "2026-12", expensesPaise: 55_000, collectedPaise: 100_000 });
    assert.deepEqual(s.monthly.at(-2), { month: "2026-11", expensesPaise: 99_000, collectedPaise: 5_000 });
    assert.equal(s.monthly[0]?.month, "2026-01");
  });
});
