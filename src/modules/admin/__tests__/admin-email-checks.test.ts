import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { ProfilesPort } from "../../profiles/index.js";
import type {
  EmailCheckSettingsRepository,
  MailboxCheckSettingsRecord,
} from "../repositories/email-check-settings.repository.js";
import type { AdminAuditService } from "../services/admin-audit.service.js";
import { AdminEmailChecksService } from "../services/admin-email-checks.service.js";
import type { AdminRecord, NewAdminAuditEntry } from "../types/admin.types.js";

// The console's switch for gian's paid "Check mailboxes" (Amazon, US$0.01 an address).

class FakeSettings {
  record: MailboxCheckSettingsRecord = { enabled: null, dailyMaxPerClient: null, dailyMaxTotal: null, updatedAt: null, updatedBy: null };
  saved: Record<string, unknown>[] = [];
  async get() {
    return { ...this.record };
  }
  async save(changes: Partial<MailboxCheckSettingsRecord>, by: string, at: Date) {
    this.saved.push(changes);
    this.record = { ...this.record, ...changes, updatedAt: at, updatedBy: by };
    return this.get();
  }
  async usageSince() {
    return { checked: 733, missing: 41, runs: 2 };
  }
  async latestRuns() {
    return [{ ndid: "n1", status: "done", checked: 733, total: 733, missing: 41, startedAt: new Date("2026-11-28T10:00:00Z") }];
  }
}

const admin = { id: "a1", email: "owner@eazotel.com" } as AdminRecord;
const setup = () => {
  const store = new FakeSettings();
  const logged: NewAdminAuditEntry[] = [];
  const audit = { record: async (entry: NewAdminAuditEntry) => void logged.push(entry) } as unknown as AdminAuditService;
  const profiles = { findByNdid: async () => ({ hotelName: "Hotel Villa Antilla" }) } as unknown as ProfilesPort;
  const service = new AdminEmailChecksService(store as unknown as EmailCheckSettingsRepository, profiles, audit);
  return { store, logged, service };
};

describe("admin email checks", () => {
  it("never saved: shows off, gian's default limits, and that the server setting still decides", async () => {
    const { service } = setup();
    const view = await service.view();
    assert.equal(view.mailboxCheck.enabled, false);
    assert.equal(view.mailboxCheck.savedHere, false);
    assert.equal(view.mailboxCheck.dailyMaxPerClient, 5_000);
    assert.equal(view.mailboxCheck.dailyMaxTotal, 20_000);
  });

  it("shows what it cost: one US cent per address", async () => {
    const { service } = setup();
    const view = await service.view();
    assert.equal(view.usage.month.costUsd, 7.33);
    assert.equal(view.runs[0]?.hotelName, "Hotel Villa Antilla");
    assert.equal(view.runs[0]?.costUsd, 7.33);
  });

  it("switching on is saved and logged with from / to", async () => {
    const { service, logged } = setup();
    const view = await service.save(admin, { enabled: true });
    assert.equal(view.mailboxCheck.enabled, true);
    assert.equal(view.mailboxCheck.savedHere, true);
    assert.equal(logged.length, 1);
    assert.equal(logged[0]?.action, "email_checks.settings_changed");
    assert.deepEqual(logged[0]?.changes, { enabled: { from: false, to: true } });
  });

  it("saving only a limit the first time also fixes the switch (off), so the server setting stops deciding", async () => {
    const { service, store } = setup();
    await service.save(admin, { dailyMaxPerClient: 1_000 });
    assert.deepEqual(store.saved[0], { dailyMaxPerClient: 1_000, enabled: false });
  });

  it("nothing changed: saved quietly, no audit line", async () => {
    const { service, logged } = setup();
    await service.save(admin, { enabled: false });
    await service.save(admin, { enabled: false });
    assert.equal(logged.length, 0);
  });
});
