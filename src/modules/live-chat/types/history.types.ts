import type { ChatSide, EndedBy, Visitor } from "./live-chat.types.js";

/** saved chats hold guests' phone numbers and emails: they are deleted after this many days */
export const KEEP_DAYS = 180;

export type SavedStatus = "accepted" | "missed";

/** A request as it is saved. The visitor's key is never saved. */
export interface ChatRecord {
  id: string;
  ndid: string;
  hid: string;
  status: SavedStatus;
  visitor: Visitor;
  /** the email of the person who pressed Accept */
  acceptedBy: string | null;
  messages: { seq: number; from: ChatSide; text: string; at: Date }[];
  createdAt: Date;
  lastActivityAt: Date;
  /** null while the chat is open, and for a chat a restart cut off */
  endedAt: Date | null;
  endedBy: EndedBy | null;
}

export type ChatSummary = Omit<ChatRecord, "messages"> & { messageCount: number };

export interface HistoryQuery {
  hid: string;
  status?: SavedStatus | undefined;
  before?: { createdAt: Date; id: string } | undefined;
  limit: number;
}

export interface LiveChatStore {
  /** adds or replaces each chat by id: saving twice changes nothing */
  save(records: ChatRecord[]): Promise<void>;
  /** newest first */
  list(ndid: string, query: HistoryQuery): Promise<ChatSummary[]>;
  find(ndid: string, id: string): Promise<ChatRecord | null>;
}
