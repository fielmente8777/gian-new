import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { Logger } from "pino";

import type { ProfilesPort } from "../../profiles/index.js";
import { AdminAuditService } from "../services/admin-audit.service.js";
import { AdminWhatsappPricesService } from "../services/admin-whatsapp-prices.service.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { PriceTable, PriceUsageRow, WhatsappPricesStore } from "../types/whatsapp-prices.types.js";
import { InMemoryAuditLog } from "./fakes.js";

class MemoryPrices implements WhatsappPricesStore {
  saved: { client: PriceTable; meta: PriceTable; updatedAt: Date; updatedBy: string } | null = null;
  rows: PriceUsageRow[] = [];
  asked: string[] | null | undefined;
  async read() {
    return this.saved;
  }
  async save(client: PriceTable, meta: PriceTable, by: string) {
    this.saved = { client, meta, updatedAt: new Date(), updatedBy: by };
  }
  async usage(_month: string, ndids: string[] | null) {
    this.asked = ndids;
    return this.rows.filter((r) => !ndids || ndids.includes(r.ndid));
  }
}

const quiet = { info() {}, warn() {}, error() {} } as unknown as Logger;
const profiles = {
  list: async ({ ndids }: { ndids: string[] }) => ({ items: ndids.map((ndid) => ({ ndid, hotelName: `Hotel ${ndid}` })) }),
} as unknown as ProfilesPort;
const staff = { id: "a1", email: "boss@eazotel.com", role: "super_admin", assignedProperties: [] } as unknown as AdminRecord;

const setup = () => {
  const store = new MemoryPrices();
  const log = new InMemoryAuditLog();
  return { store, log, prices: new AdminWhatsappPricesService(store, profiles, new AdminAuditService(log, quiet)) };
};

describe("WhatsApp prices", () => {
  it("never saved: ₹1 marketing, the rest Meta + 50%, with the margin per type", async () => {
    const { prices } = setup();
    const view = await prices.view();
    assert.equal(view.isDefault, true);
    assert.equal(view.client.marketing, 1);
    assert.equal(view.client.utility, 0.17);
    const marketing = view.lines.find((l) => l.category === "marketing")!;
    assert.equal(marketing.meta, 0.7846);
    assert.equal(marketing.margin, 0.2154);
    assert.equal(marketing.marginPct, 27.5);
  });

  it("saving one price keeps the others, and logs only what changed", async () => {
    const { prices, log } = setup();
    const view = await prices.save(staff, { client: { marketing: 2 }, note: "New year price" });
    assert.equal(view.client.marketing, 2);
    assert.equal(view.client.utility, 0.17);
    assert.equal(view.isDefault, false);
    assert.equal(log.rows.length, 1);
    assert.equal(log.rows[0]!.action, "whatsapp.prices_changed");
    assert.deepEqual(log.rows[0]!.changes, { "client.marketing": { from: 1, to: 2 } });

    await prices.save(staff, { client: { marketing: 2 } });
    assert.equal(log.rows.length, 1, "saving the same price again logs nothing");
  });

  it("a month's report: per client with hotel names, totals and margin; most charged first", async () => {
    const { prices, store } = setup();
    store.rows = [
      { ndid: "n1", category: "marketing", messages: 100, charged: 100, metaCost: 78.46 },
      { ndid: "n1", category: "utility", messages: 10, charged: 1.7, metaCost: 1.15 },
      { ndid: "n2", category: "marketing", messages: 300, charged: 300, metaCost: 235.38 },
    ];
    const report = await prices.usage(staff, "2026-12");
    assert.deepEqual(report.clients.map((c) => c.ndid), ["n2", "n1"]);
    assert.equal(report.clients[1]!.hotelName, "Hotel n1");
    assert.equal(report.clients[1]!.charged, 101.7);
    assert.equal(report.clients[1]!.margin, 22.09);
    assert.deepEqual(report.totals, { messages: 410, charged: 401.7, metaCost: 314.99, margin: 86.71 });
  });

  it("an admin limited to assigned properties gets only those clients", async () => {
    const { prices, store } = setup();
    store.rows = [
      { ndid: "n1", category: "marketing", messages: 1, charged: 1, metaCost: 0.78 },
      { ndid: "n2", category: "marketing", messages: 1, charged: 1, metaCost: 0.78 },
    ];
    const limited = { ...staff, role: "admin", assignedProperties: [{ ndid: "n1", hid: "h1" }] } as unknown as AdminRecord;
    const report = await prices.usage(limited, "2026-12");
    assert.deepEqual(store.asked, ["n1"]);
    assert.deepEqual(report.clients.map((c) => c.ndid), ["n1"]);
  });
});
