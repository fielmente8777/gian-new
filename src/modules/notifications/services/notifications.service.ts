import { NotificationRepository } from "../repositories/notification.repository.js";
import type {
  ListOptions,
  NotificationPage,
  NotificationPreferences,
  NotificationRecord,
  NotificationStore,
  NotificationView,
  ServingCheck,
  UnreadCount,
  Viewer,
} from "../types/notifications.types.js";

/** Every type gian raises (gian src/constants/notification.ts NOTIFICATION_TYPES). */
export const NOTIFICATION_TYPES = [
  "lead.created",
  "whatsapp.conversation.new",
  "whatsapp.message.new",
  "whatsapp.window.closing",
  "whatsapp.handoff",
  "instagram.conversation.new",
  "instagram.message.new",
  "instagram.handoff",
  "messenger.conversation.new",
  "messenger.message.new",
  "messenger.handoff",
  "booking.confirmed",
  "call.balance.low",
  "call.balance.empty",
  "system.announcement",
  "system.test",
] as const;

export interface PreferenceChanges {
  inApp?: { mutedTypes?: string[] };
  push?: { enabled?: boolean; mutedTypes?: string[] };
}

/**
 * The dashboard bell, with gian's rules:
 * - an account whose subscription is paused or has ended sees no notifications and no badge;
 * - muted types are left out of the list and the count;
 * - read, unread and remove apply to this user only (team mates keep theirs);
 * - a WhatsApp row shows the chat's real unread messages (0 once someone reads the chat).
 *
 * Reading here does not tell other open tabs live (gian does that over its websocket); they
 * catch up on their next refresh.
 */
export class NotificationsService {
  constructor(
    private readonly store: NotificationStore,
    private readonly serving: ServingCheck,
  ) {}

  async list(viewer: Viewer, options: ListOptions): Promise<NotificationPage> {
    if (!(await this.serving(viewer.ndid))) return { docs: [], nextCursor: null, hasMore: false };

    const { inApp } = await this.store.preferences(viewer.ndid, viewer.userId);
    const rows = await this.store.list(viewer, inApp.mutedTypes, options);
    const hasMore = rows.length > options.limit;
    const page = hasMore ? rows.slice(0, options.limit) : rows;
    await this.applyWhatsAppCounts(viewer.ndid, page).catch(() => undefined);

    const last = page.at(-1);
    return {
      docs: page.map((row) => NotificationsService.view(row, viewer.userId)),
      nextCursor: hasMore && last ? NotificationRepository.encodeCursor(last) : null,
      hasMore,
    };
  }

  async unreadCount(viewer: Viewer): Promise<UnreadCount> {
    if (!(await this.serving(viewer.ndid))) return { total: 0, byCategory: {} };
    const { inApp } = await this.store.preferences(viewer.ndid, viewer.userId);
    const byCategory: Record<string, number> = {};
    let total = 0;
    for (const row of await this.store.unreadByCategory(viewer, inApp.mutedTypes)) {
      byCategory[row.category] = row.count;
      total += row.count;
    }
    return { total, byCategory };
  }

  markRead(viewer: Viewer, ids: string[]): Promise<number> {
    return this.store.mark(viewer, ids, { add: ["readBy"] });
  }

  markUnread(viewer: Viewer, ids: string[]): Promise<number> {
    return this.store.mark(viewer, ids, { pull: "readBy" });
  }

  markAllRead(viewer: Viewer, category?: string): Promise<number> {
    return this.store.mark(viewer, "all", { add: ["readBy"] }, category);
  }

  /** "Delete" for this user only: also counts as read. */
  archive(viewer: Viewer, ids: string[]): Promise<number> {
    return this.store.mark(viewer, ids, { add: ["archivedBy", "readBy"] });
  }

  async preferences(viewer: Viewer): Promise<{ preferences: NotificationPreferences; availableTypes: string[] }> {
    return {
      preferences: await this.store.preferences(viewer.ndid, viewer.userId),
      availableTypes: [...NOTIFICATION_TYPES],
    };
  }

  /** Only known types are kept; what isn't sent stays as it was. */
  async updatePreferences(viewer: Viewer, changes: PreferenceChanges): Promise<{ preferences: NotificationPreferences }> {
    const known = (types: string[] | undefined) =>
      types ? [...new Set(types.filter((t) => (NOTIFICATION_TYPES as readonly string[]).includes(t)))] : undefined;
    const $set: Record<string, unknown> = {};
    const inApp = known(changes.inApp?.mutedTypes);
    const push = known(changes.push?.mutedTypes);
    if (inApp) $set["inApp.mutedTypes"] = inApp;
    if (push) $set["push.mutedTypes"] = push;
    if (typeof changes.push?.enabled === "boolean") $set["push.enabled"] = changes.push.enabled;
    if (Object.keys($set).length) await this.store.savePreferences(viewer.ndid, viewer.userId, $set);
    return { preferences: await this.store.preferences(viewer.ndid, viewer.userId) };
  }

  /** gian's toClientNotification: internal fields hidden, read state for this user. */
  static view(n: NotificationRecord, userId: string): NotificationView {
    const unread = n.category === "whatsapp" ? n.data?.unreadCount : undefined;
    return {
      id: String(n._id),
      ndid: n.ndid,
      hid: n.hid ?? null,
      type: n.type,
      category: n.category,
      priority: n.priority,
      title: n.title,
      body: n.body ?? "",
      icon: n.icon ?? null,
      link: n.link ?? null,
      actor: n.actor ?? null,
      entity: n.entity ?? null,
      data: n.data ?? {},
      count: typeof unread === "number" ? Math.max(unread, 1) : (n.count ?? 1),
      isRead: (n.readBy ?? []).includes(userId),
      createdAt: n.createdAt,
      lastOccurredAt: n.lastOccurredAt,
    };
  }

  static whatsappTitle(sender: string, unread: number, isNewConversation: boolean): string {
    if (unread > 1) return `${unread} new messages from ${sender}`;
    return isNewConversation ? "New WhatsApp conversation" : `New message from ${sender}`;
  }

  /**
   * gian's applyRealWhatsAppCounts: the chat's unread_count is the truth. Only a chat's newest
   * row carries its unread messages; older rows show 0.
   */
  private async applyWhatsAppCounts(ndid: string, rows: NotificationRecord[]): Promise<void> {
    const chats = rows.filter((n) => n.category === "whatsapp" && n.groupKey && n.entity?.id);
    if (!chats.length) return;
    const { unread, newest } = await this.store.whatsappCounts(
      ndid,
      chats.map((n) => String(n.entity?.id)),
      chats.map((n) => String(n.groupKey)),
    );
    for (const n of chats) {
      const count = unread.get(String(n.entity?.id));
      if (count === undefined) continue; // chat deleted: keep what was saved
      const isNewest = newest.get(String(n.groupKey)) === new Date(n.lastOccurredAt).getTime();
      const shown = isNewest ? count : 0;
      const sender = n.actor?.name?.trim() || `+${n.actor?.phone ?? ""}`.replace(/^\+\+/, "+");
      n.title = NotificationsService.whatsappTitle(sender, shown, n.type === "whatsapp.conversation.new");
      n.data = { ...(n.data ?? {}), unreadCount: shown };
    }
  }
}
