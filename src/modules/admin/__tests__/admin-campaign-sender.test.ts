import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AppError } from "../../../shared/errors/app-error.js";
import type { ProfileRecord } from "../../profiles/index.js";
import type { CampaignSenderRepository, MailboxSenderRecord, SesSenderRecord } from "../repositories/campaign-sender.repository.js";
import type { AdminAuditService } from "../services/admin-audit.service.js";
import { AdminCampaignSenderService } from "../services/admin-campaign-sender.service.js";
import type { AdminRecord, NewAdminAuditEntry } from "../types/admin.types.js";

// The From address of a client's email campaigns: shown per property in the order gian picks
// the sender, and changeable by staff to another address on the domain Amazon verified.

const profile: ProfileRecord = {
  ndid: "n1",
  hotelName: "Arkaya",
  hotelDescription: null,
  hotelEmail: "reservations@arkaya.com",
  hotelPhone: null,
  marketingEmail: null,
  domain: null,
  currency: "INR",
  isVerified: true,
  plan: null,
  onboardedAt: null,
  businessCategory: null,
  properties: [
    { hid: "1", name: "Main", city: null, state: null, country: null, pinCode: null },
    { hid: "2", name: "Annex", city: null, state: null, country: null, pinCode: null },
    { hid: "3", name: "Camp", city: null, state: null, country: null, pinCode: null },
  ],
};

const staff: AdminRecord = {
  id: "a1",
  email: "ops@eazotel.com",
  name: "Ops",
  role: "super_admin",
  status: "active",
  googleId: null,
  advancedPermissions: [],
  assignedProperties: [],
  lastLoginAt: null,
};

const setup = (ses: SesSenderRecord[], mailboxes: MailboxSenderRecord[] = []) => {
  const writes: { hid: string; changes: Record<string, string> }[] = [];
  const logged: NewAdminAuditEntry[] = [];
  const repo = {
    ses: async (_n: string, hids: string[]) => ses.filter((s) => hids.includes(s.hid)),
    mailboxes: async (_n: string, hids: string[]) => mailboxes.filter((m) => hids.includes(m.hid)),
    setSesFrom: async (_n: string, hid: string, changes: Record<string, string>) => {
      writes.push({ hid, changes });
      const row = ses.find((s) => s.hid === hid)!;
      Object.assign(row, changes);
    },
  } as unknown as CampaignSenderRepository;
  const profiles = { findByNdid: async (ndid: string) => (ndid === "n1" ? profile : null) };
  const audit = { record: async (e: NewAdminAuditEntry) => void logged.push(e) } as unknown as AdminAuditService;
  return { service: new AdminCampaignSenderService(repo, profiles, audit), writes, logged };
};

const address = (over: Partial<SesSenderRecord> = {}): SesSenderRecord => ({
  hid: "1",
  kind: "email",
  identity: "fom@arkaya.com",
  fromEmail: "fom@arkaya.com",
  displayName: "Arkaya",
  status: "verified",
  dkimStatus: "SUCCESS",
  ...over,
});

const code = (error: unknown) => (error as AppError).code;

describe("AdminCampaignSenderService", () => {
  it("lists Amazon, then the mailbox, then Eazotel, per property", async () => {
    const { service } = setup([address()], [{ hid: "2", email: "info@arkaya.com", displayName: "", status: "ok" }]);
    const list = await service.list(staff, "n1");
    assert.deepEqual(
      list.map((s) => [s.hid, s.via, s.fromEmail, s.changeableDomain]),
      [
        ["1", "ses", "fom@arkaya.com", "arkaya.com"],
        ["2", "mailbox", "info@arkaya.com", null],
        ["3", "eazotel", "support@eazotel.com", null],
      ],
    );
  });

  it("a pending Amazon sender is not used: falls back like gian", async () => {
    const { service } = setup([address({ status: "pending" })]);
    const [first] = await service.list(staff, "n1");
    assert.equal(first!.via, "eazotel");
  });

  it("changes the From to another address on the verified domain and logs it", async () => {
    const { service, writes, logged } = setup([address()]);
    const list = await service.change(staff, "n1", "1", { fromEmail: " Reservations@Arkaya.com " });
    assert.equal(list[0]!.fromEmail, "reservations@arkaya.com");
    assert.deepEqual(writes, [{ hid: "1", changes: { fromEmail: "reservations@arkaya.com" } }]);
    assert.equal(logged[0]!.action, "client.campaign_sender_changed");
    assert.deepEqual(logged[0]!.changes, { fromEmail: { from: "fom@arkaya.com", to: "reservations@arkaya.com" } });
  });

  it("refuses an address on another domain", async () => {
    const { service, writes } = setup([address({ kind: "domain", identity: "arkaya.com" })]);
    await assert.rejects(service.change(staff, "n1", "1", { fromEmail: "me@gmail.com" }), (e) => code(e) === "FROM_NOT_VERIFIED");
    assert.equal(writes.length, 0);
  });

  it("an address sender whose domain is not verified keeps only that address", async () => {
    const { service } = setup([address({ dkimStatus: "PENDING" })]);
    await assert.rejects(
      service.change(staff, "n1", "1", { fromEmail: "reservations@arkaya.com" }),
      (e) => code(e) === "FROM_NOT_VERIFIED",
    );
    // the name alone can still change
    const list = await service.change(staff, "n1", "1", { fromEmail: "fom@arkaya.com", displayName: "Arkaya Mukteshwar" });
    assert.equal(list[0]!.displayName, "Arkaya Mukteshwar");
  });

  it("nothing to change without an Amazon sender", async () => {
    const { service } = setup([]);
    await assert.rejects(service.change(staff, "n1", "3", { fromEmail: "a@arkaya.com" }), (e) => code(e) === "NO_AMAZON_SENDER");
  });

  it("an admin outside the client gets not found", async () => {
    const { service } = setup([address()]);
    const admin = { ...staff, role: "admin" as const, assignedProperties: [{ ndid: "other", hid: "9" }] };
    await assert.rejects(service.list(admin, "n1"), (e) => code(e) === "CLIENT_NOT_FOUND");
  });
});
