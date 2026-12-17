import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { NotificationRepository } from "../repositories/notification.repository.js";
import { NotificationsService } from "../services/notifications.service.js";
import type {
  ListOptions,
  NotificationPreferences,
  NotificationRecord,
  NotificationStore,
  Viewer,
} from "../types/notifications.types.js";

const VIEWER: Viewer = { ndid: "lake", userId: "owner@lake.in", hid: "111" };

const row = (id: string, extra: Partial<NotificationRecord> = {}): NotificationRecord => ({
  _id: id,
  ndid: "lake",
  hid: "111",
  type: "lead.created",
  category: "lead",
  priority: "normal",
  title: "New lead",
  createdAt: new Date("2026-12-17T10:00:00Z"),
  lastOccurredAt: new Date("2026-12-17T10:00:00Z"),
  readBy: [],
  ...extra,
});

class FakeStore implements NotificationStore {
  prefs: NotificationPreferences = { inApp: { mutedTypes: [] }, push: { enabled: true, mutedTypes: [] } };
  rows: NotificationRecord[] = [];
  saved: Record<string, unknown> | null = null;
  marks: unknown[] = [];
  mutedSeen: string[] = [];
  async preferences() {
    return this.prefs;
  }
  async savePreferences(_n: string, _u: string, set: Record<string, unknown>) {
    this.saved = set;
  }
  async list(_v: Viewer, muted: string[], o: ListOptions) {
    this.mutedSeen = muted;
    return this.rows.slice(0, o.limit + 1);
  }
  async unreadByCategory() {
    return [
      { category: "lead", count: 3 },
      { category: "whatsapp", count: 2 },
    ];
  }
  async mark(_v: Viewer, ids: string[] | "all", change: unknown, category?: string) {
    this.marks.push({ ids, change, category });
    return 2;
  }
  async whatsappCounts() {
    return {
      unread: new Map([["chat1", 4]]),
      newest: new Map([["wa:conv:chat1", new Date("2026-12-17T10:00:00Z").getTime()]]),
    };
  }
}

const serving = async () => true;
const stopped = async () => false;

describe("NotificationsService", () => {
  it("lists one page with a cursor and the user's read state", async () => {
    const store = new FakeStore();
    store.rows = [row("a", { readBy: ["owner@lake.in"] }), row("b"), row("c")];
    store.prefs.inApp.mutedTypes = ["system.test"];
    const page = await new NotificationsService(store, serving).list(VIEWER, { status: "all", limit: 2 });
    assert.equal(page.docs.length, 2);
    assert.equal(page.hasMore, true);
    assert.equal(page.docs[0]!.isRead, true);
    assert.equal(page.docs[1]!.isRead, false);
    assert.deepEqual(store.mutedSeen, ["system.test"]);
    assert.equal(NotificationRepository.decodeCursor(page.nextCursor!), null, "fake ids are not ObjectIds");
  });

  it("shows nothing while the subscription is paused or ended", async () => {
    const store = new FakeStore();
    store.rows = [row("a")];
    const service = new NotificationsService(store, stopped);
    assert.deepEqual(await service.list(VIEWER, { status: "all", limit: 20 }), { docs: [], nextCursor: null, hasMore: false });
    assert.deepEqual(await service.unreadCount(VIEWER), { total: 0, byCategory: {} });
  });

  it("adds up the unread count per category", async () => {
    const count = await new NotificationsService(new FakeStore(), serving).unreadCount(VIEWER);
    assert.deepEqual(count, { total: 5, byCategory: { lead: 3, whatsapp: 2 } });
  });

  it("puts the chat's real unread messages on a WhatsApp row", async () => {
    const store = new FakeStore();
    store.rows = [
      row("w", {
        category: "whatsapp",
        type: "whatsapp.message.new",
        groupKey: "wa:conv:chat1",
        entity: { id: "chat1" },
        actor: { name: "Asha" },
        data: { unreadCount: 1 },
      }),
    ];
    const page = await new NotificationsService(store, serving).list(VIEWER, { status: "all", limit: 20 });
    assert.equal(page.docs[0]!.count, 4);
    assert.equal(page.docs[0]!.title, "4 new messages from Asha");
  });

  it("read, unread, read-all and remove only touch this user", async () => {
    const store = new FakeStore();
    const service = new NotificationsService(store, serving);
    await service.markRead(VIEWER, ["x"]);
    await service.markUnread(VIEWER, ["x"]);
    await service.markAllRead(VIEWER, "lead");
    await service.archive(VIEWER, ["x"]);
    assert.deepEqual(store.marks, [
      { ids: ["x"], change: { add: ["readBy"] }, category: undefined },
      { ids: ["x"], change: { pull: "readBy" }, category: undefined },
      { ids: "all", change: { add: ["readBy"] }, category: "lead" },
      { ids: ["x"], change: { add: ["archivedBy", "readBy"] }, category: undefined },
    ]);
  });

  it("keeps only known types when saving preferences", async () => {
    const store = new FakeStore();
    await new NotificationsService(store, serving).updatePreferences(VIEWER, {
      inApp: { mutedTypes: ["lead.created", "made.up", "lead.created"] },
      push: { enabled: false },
    });
    assert.deepEqual(store.saved, { "inApp.mutedTypes": ["lead.created"], "push.enabled": false });
  });

  it("decodes its own cursor", () => {
    const id = "65a1b2c3d4e5f60718293a4b";
    const at = new Date("2026-12-17T09:00:00Z");
    const decoded = NotificationRepository.decodeCursor(NotificationRepository.encodeCursor({ _id: id, lastOccurredAt: at }));
    assert.equal(decoded?.date.toISOString(), at.toISOString());
    assert.equal(String(decoded?.id), id);
  });
});
