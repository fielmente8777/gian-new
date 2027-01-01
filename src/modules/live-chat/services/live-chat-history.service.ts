import type { AuthContext } from "../../auth/index.js";
import { LiveChatError } from "../errors/live-chat.errors.js";
import type { ChatSummary, HistoryQuery, LiveChatStore } from "../types/history.types.js";
import type { LiveChatDesk } from "./live-chat-desk.js";

type Row = Omit<ChatSummary, "messageCount">;

/** Saved chats, for everyone who can open the property (not only the person who accepted). */
export class LiveChatHistoryService {
  constructor(
    private readonly store: LiveChatStore,
    private readonly desk: LiveChatDesk,
  ) {}

  async list(auth: AuthContext, query: HistoryQuery) {
    if (!auth.canOpenProperty(query.hid)) throw LiveChatError.propertyNotFound();
    // one more than asked tells whether there is a next page
    const rows = await this.store.list(auth.ndid, { ...query, limit: query.limit + 1 });
    const page = rows.slice(0, query.limit);
    const last = page.at(-1);
    return {
      items: page.map((row) => ({ ...this.view(row), messageCount: row.messageCount })),
      next: rows.length > page.length && last ? `${last.createdAt.getTime()}_${last.id}` : null,
    };
  }

  async read(auth: AuthContext, id: string) {
    const chat = await this.store.find(auth.ndid, id);
    if (!chat || !auth.canOpenProperty(chat.hid)) throw LiveChatError.chatNotFound();
    return {
      ...this.view(chat),
      messages: chat.messages.map((m) => ({ ...m, at: m.at.getTime() })),
    };
  }

  private view(row: Row) {
    return {
      requestId: row.id,
      hid: row.hid,
      status: this.status(row),
      visitor: row.visitor,
      acceptedBy: row.acceptedBy,
      createdAt: row.createdAt.getTime(),
      endedAt: row.endedAt?.getTime() ?? null,
      endedBy: row.endedBy,
    };
  }

  /** Open only while the desk still has it open: a restart ends a chat without saying so in the database. */
  private status(row: Row): "missed" | "open" | "ended" {
    if (row.status === "missed") return "missed";
    const live = this.desk.get(row.id);
    return live && !live.endedAt ? "open" : "ended";
  }
}
