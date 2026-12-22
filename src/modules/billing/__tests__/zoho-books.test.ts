import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";

import { ZohoBooksAnalytics } from "../services/zoho-books-analytics.js";
import { ZohoBooksService } from "../services/zoho-books.service.js";
import type { ZohoBooksInvoice, ZohoBooksPayment } from "../types/zoho-books.types.js";
import { connectedZoho, FakeZohoLedger, InMemoryZohoBooksStore } from "./zoho-books-fakes.js";

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };
// 2026-12-22 12:00 in India
const NOW = new Date("2026-12-22T06:30:00Z");

const invoice = (p: Partial<ZohoBooksInvoice> & { invoiceId: string }): ZohoBooksInvoice => ({
  number: p.invoiceId,
  status: "sent",
  customerId: "c1",
  customerName: "Green Castle",
  referenceNumber: "",
  date: "2026-12-01",
  dueDate: "2026-12-15",
  totalPaise: 118_000,
  balancePaise: 118_000,
  writeOffPaise: 0,
  currency: "INR",
  invoiceUrl: null,
  lastPaymentDate: null,
  remindersSent: 0,
  lastReminderSentDate: null,
  lastModifiedTime: "",
  seenRun: "r",
  syncedAt: NOW,
  remindedAt: null,
  ...p,
});
const payment = (p: Partial<ZohoBooksPayment> & { paymentId: string }): ZohoBooksPayment => ({
  number: p.paymentId,
  customerId: "c1",
  customerName: "Green Castle",
  mode: "banktransfer",
  date: "2026-12-05",
  amountPaise: 118_000,
  unusedPaise: 0,
  referenceNumber: "",
  invoiceNumbers: "",
  lastModifiedTime: "",
  seenRun: "r",
  syncedAt: NOW,
  ...p,
});

describe("Zoho Books dashboard figures", () => {
  it("adds up invoiced, collected, outstanding and overdue, leaving drafts and void out", () => {
    const o = ZohoBooksAnalytics.overview({
      invoices: [
        invoice({ invoiceId: "a", balancePaise: 0, status: "paid" }),
        invoice({ invoiceId: "b", dueDate: "2026-12-30" }), // open, not due yet
        invoice({ invoiceId: "c", dueDate: "2026-11-01", date: "2026-10-15" }), // overdue 51 days, dated before the range
        invoice({ invoiceId: "d", status: "draft" }),
        invoice({ invoiceId: "e", status: "void", balancePaise: 0 }),
      ],
      payments: [payment({ paymentId: "p1" }), payment({ paymentId: "p2", date: "2026-11-20", amountPaise: 50_000 })],
      from: "2026-12-01",
      to: "2026-12-31",
      today: "2026-12-22",
      gstPercent: 18,
      truncated: false,
    });
    assert.equal(o.totals.invoicedPaise, 236_000, "a and b: in range and sent");
    assert.equal(o.totals.invoiceCount, 2);
    assert.equal(o.totals.collectedPaise, 118_000, "only December's payment");
    assert.equal(o.totals.gstEstimatePaise, 36_000, "18% GST inside ₹2,360");
    assert.equal(o.totals.outstandingPaise, 236_000, "b and c, whatever the range");
    assert.equal(o.totals.overduePaise, 118_000);
    assert.equal(o.totals.overdueCount, 1);
    assert.equal(o.totals.collectionRatePercent, 50);
    assert.deepEqual(
      o.aging.map((a) => [a.bucket, a.paise]),
      [
        ["current", 118_000],
        ["1-30", 0],
        ["31-60", 118_000],
        ["61-90", 0],
        ["90+", 0],
      ],
    );
    assert.equal(o.monthly.length, 12);
    assert.deepEqual(o.monthly.at(-1), { month: "2026-12", invoicedPaise: 236_000, collectedPaise: 118_000 });
    assert.equal(o.monthly.at(-2)?.collectedPaise, 50_000);
    assert.equal(o.monthly[0]?.month, "2026-01");
    assert.equal(o.topCustomers[0]?.paidPaise, 118_000);
    assert.deepEqual(o.statusCounts, { paid: 1, sent: 1, draft: 1, void: 1 });
  });

  it("works out overdue and partly paid from today, not Zoho's last word", () => {
    const today = "2026-12-22";
    assert.equal(ZohoBooksAnalytics.displayStatus(invoice({ invoiceId: "x", status: "sent", dueDate: "2026-12-01" }), today), "overdue");
    assert.equal(
      ZohoBooksAnalytics.displayStatus(invoice({ invoiceId: "x", status: "overdue", dueDate: "2027-01-01" }), today),
      "sent",
      "due date moved later in Zoho",
    );
    assert.equal(
      ZohoBooksAnalytics.displayStatus(invoice({ invoiceId: "x", dueDate: "2027-01-01", balancePaise: 10_000 }), today),
      "partially_paid",
    );
    assert.equal(ZohoBooksAnalytics.displayStatus(invoice({ invoiceId: "x", status: "void", dueDate: "2026-01-01" }), today), "void");
  });

  it("averages the last three whole months of collections", () => {
    const o = ZohoBooksAnalytics.overview({
      invoices: [],
      payments: [
        payment({ paymentId: "sep", date: "2026-09-10", amountPaise: 300_000 }),
        payment({ paymentId: "oct", date: "2026-10-10", amountPaise: 300_000 }),
        payment({ paymentId: "nov", date: "2026-11-10", amountPaise: 300_000 }),
        payment({ paymentId: "dec", date: "2026-12-10", amountPaise: 999_999 }),
      ],
      from: "2026-04-01",
      to: "2027-03-31",
      today: "2026-12-22",
      gstPercent: 18,
      truncated: false,
    });
    assert.equal(o.totals.avgMonthlyCollectedPaise, 300_000, "December isn't over, so it doesn't count");
  });
});

describe("Zoho Books copy and invoice actions", () => {
  let store: InMemoryZohoBooksStore;
  let zoho: FakeZohoLedger;
  let books: ZohoBooksService;
  let renewed: string[];

  beforeEach(() => {
    store = new InMemoryZohoBooksStore();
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
    for (const id of ["i1", "i2", "i3", "i4", "i5"]) zoho.addInvoice({ invoiceId: id });
    zoho.addPayment({ paymentId: "p1" });
  });

  it("a full refresh copies every page and drops what was deleted in Zoho", async () => {
    assert.equal(await books.run("full"), true);
    assert.equal(store.invoiceRows.size, 5);
    assert.equal(store.paymentRows.size, 1);
    assert.equal(store.invoiceRows.get("i1")?.totalPaise, 118_000, "rupees become paise");
    zoho.invoices.delete("i3");
    await books.run("full");
    assert.equal(store.invoiceRows.has("i3"), false);
    const status = await books.status();
    assert.equal(status.ready, true);
    assert.equal(status.running, null);
  });

  it("a recent refresh stops at the first page with nothing new", async () => {
    await books.run("full");
    zoho.calls.length = 0;
    zoho.touch("i2", { balance: 0, status: "paid" });
    await books.run("recent");
    assert.deepEqual(zoho.calls, ["invoicePage", "invoicePage", "paymentPage"], "page 2 had nothing new");
    assert.equal(store.invoiceRows.get("i2")?.status, "paid");
  });

  it("stops on Zoho's call limit, keeps what it read and says why", async () => {
    zoho.rateLimitAfter = 1;
    await books.run("full");
    const status = await books.status();
    assert.match(status.lastError ?? "", /call limit/);
    assert.equal(status.ready, false, "an unfinished first read is not complete");
    assert.equal(store.invoiceRows.size, 2, "the first page is kept");
    assert.equal(status.running, null, "the lease is let go");
  });

  it("only one refresh runs at a time", async () => {
    await store.claimRun("other-server", "full", NOW, new Date(NOW.getTime() - 60_000));
    assert.equal(await books.run("recent"), false);
    await assert.rejects(books.startRefresh("recent"), { code: "ZOHO_BUSY" });
  });

  it("sends Zoho's reminder once per 12 hours, and not for a paid invoice", async () => {
    await books.run("full");
    const sent = await books.remind("i1");
    assert.deepEqual(sent.to, ["accounts@hotel.test"]);
    await assert.rejects(books.remind("i1"), { code: "ZOHO_BUSY" });
    assert.equal(zoho.reminders.length, 1);
    zoho.touch("i2", { balance: 0, status: "paid" });
    await assert.rejects(books.remind("i2"), { code: "ZOHO_ACTION_NOT_ALLOWED" }, "Zoho's latest state is read first");
  });

  it("a failed reminder can be tried again at once", async () => {
    await books.run("full");
    zoho.contactEmail = null;
    await assert.rejects(books.remind("i1"), { code: "ZOHO_REJECTED" });
    zoho.contactEmail = "accounts@hotel.test";
    await books.remind("i1");
  });

  it("records a payment up to the balance and renews the plan when fully paid", async () => {
    await books.run("full");
    const input = { date: "2026-12-20", mode: "banktransfer" as const, referenceNumber: "UTR1", description: "" };
    await assert.rejects(books.recordPayment("i1", { ...input, amountPaise: 200_000 }), { code: "ZOHO_ACTION_NOT_ALLOWED" });
    await assert.rejects(books.recordPayment("i1", { ...input, amountPaise: 1_000, date: "2026-12-23" }), {
      code: "ZOHO_ACTION_NOT_ALLOWED",
    });
    const part = await books.recordPayment("i1", { ...input, amountPaise: 18_000 });
    assert.equal(part.invoice.balancePaise, 100_000);
    assert.deepEqual(renewed, [], "partly paid: nothing renews");
    const rest = await books.recordPayment("i1", { ...input, amountPaise: 100_000 });
    assert.equal(rest.invoice.status, "paid");
    assert.deepEqual(renewed, ["i1"]);
    assert.equal(zoho.recorded[0]?.amount, 180, "paise go to Zoho as rupees");
  });

  it("voids only an invoice nothing was paid on; writes off only what is due", async () => {
    await books.run("full");
    await books.recordPayment("i1", { amountPaise: 1_000, date: "2026-12-20", mode: "cash", referenceNumber: "", description: "" });
    await assert.rejects(books.void("i1"), { code: "ZOHO_ACTION_NOT_ALLOWED" });
    const voided = await books.void("i2");
    assert.equal(voided.invoice.status, "void");
    await assert.rejects(books.writeOff("i2"), { code: "ZOHO_ACTION_NOT_ALLOWED" });
    const off = await books.writeOff("i3");
    assert.equal(off.amountPaise, 118_000);
    assert.equal(off.invoice.balancePaise, 0);
  });

  it("a double click acts once", async () => {
    await books.run("full");
    const [a, b] = await Promise.allSettled([books.void("i4"), books.void("i4")]);
    assert.equal(a.status, "fulfilled");
    assert.equal(b.status, "rejected");
    assert.equal(zoho.calls.filter((c) => c === "voidInvoice").length, 1);
  });

  it("lists overdue invoices worked out from today", async () => {
    await books.run("full");
    zoho.touch("i5", { dueDate: "2027-01-31" });
    await books.run("recent");
    const page = await books.invoices({
      customerIds: null,
      status: "overdue",
      search: null,
      from: null,
      to: null,
      customerId: null,
      sort: "date",
      order: "desc",
      page: 1,
      pageSize: 25,
    });
    assert.equal(page.total, 4);
    assert.ok(page.items.every((i) => i.displayStatus === "overdue"));
  });
});
