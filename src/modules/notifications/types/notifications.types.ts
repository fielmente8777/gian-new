/** Who is looking at the bell: the account, the user (their email, as gian stores it) and the property. */
export interface Viewer {
  ndid: string;
  /** gian keys read / archive / preferences by the user's email */
  userId: string;
  /** null = every property of the account */
  hid: string | null;
}

export interface NotificationPreferences {
  inApp: { mutedTypes: string[] };
  push: { enabled: boolean; mutedTypes: string[] };
}

export type ReadStatus = "all" | "unread" | "read";

export interface ListOptions {
  category?: string;
  type?: string;
  status: ReadStatus;
  cursor?: string;
  limit: number;
}

/** One row of gian's `notifications`, as stored. */
export interface NotificationRecord {
  _id: string;
  ndid: string;
  hid: string | null;
  type: string;
  category: string;
  priority: string;
  title: string;
  body?: string | null;
  icon?: string | null;
  link?: string | null;
  actor?: { name?: string | null; phone?: string | null; [k: string]: unknown } | null;
  entity?: { id?: unknown; [k: string]: unknown } | null;
  data?: Record<string, unknown> | null;
  count?: number;
  groupKey?: string | null;
  readBy?: string[];
  createdAt: Date;
  lastOccurredAt: Date;
}

/** What the dashboard gets: gian's own shape (toClientNotification). */
export interface NotificationView {
  id: string;
  ndid: string;
  hid: string | null;
  type: string;
  category: string;
  priority: string;
  title: string;
  body: string;
  icon: string | null;
  link: string | null;
  actor: NotificationRecord["actor"];
  entity: NotificationRecord["entity"];
  data: Record<string, unknown>;
  count: number;
  isRead: boolean;
  createdAt: Date;
  lastOccurredAt: Date;
}

export interface NotificationPage {
  docs: NotificationView[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface UnreadCount {
  total: number;
  byCategory: Record<string, number>;
}

/** gian's notifications, notification_preferences and whatsapp-conversations. */
export interface NotificationStore {
  preferences(ndid: string, userId: string): Promise<NotificationPreferences>;
  savePreferences(ndid: string, userId: string, changes: Record<string, unknown>): Promise<void>;
  list(viewer: Viewer, muted: string[], options: ListOptions): Promise<NotificationRecord[]>;
  unreadByCategory(viewer: Viewer, muted: string[]): Promise<{ category: string; count: number }[]>;
  /** adds or pulls the user in `field` on the viewer's own rows; returns how many changed */
  mark(viewer: Viewer, ids: string[] | "all", change: { add?: ("readBy" | "archivedBy")[]; pull?: "readBy" }, category?: string): Promise<number>;
  /** unread messages of WhatsApp chats, and the newest row time of each group */
  whatsappCounts(ndid: string, conversationIds: string[], groupKeys: string[]): Promise<{
    unread: Map<string, number>;
    newest: Map<string, number>;
  }>;
}

/** false while the account's subscription is paused or has ended: no bell at all (gian's rule). */
export type ServingCheck = (ndid: string) => Promise<boolean>;
