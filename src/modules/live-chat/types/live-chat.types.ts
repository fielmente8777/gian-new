export type RequestStatus = "ringing" | "accepted" | "missed";
export type ChatSide = "visitor" | "executive";
export type EndedBy = ChatSide | "idle";

export interface ChatMessage {
  /** 1, 2, 3 … in this chat: readers ask for what came after the last one they have */
  seq: number;
  from: ChatSide;
  text: string;
  at: number;
  /** the sender's own id for the message: a retry is not added twice */
  clientId: string;
}

export interface Visitor {
  name: string;
  phone: string;
  email: string;
  checkIn: string;
  checkOut: string;
  guests: string;
}

export interface LiveChatRequest {
  id: string;
  ndid: string;
  hid: string;
  sessionId: string;
  visitor: Visitor;
  status: RequestStatus;
  createdAt: number;
  expiresAt: number;
  /** the user who pressed Accept */
  acceptedBy?: string;
  /** their email, for the saved chat */
  acceptedByEmail?: string;
  /** only the visitor's widget has it: opens the chat from their side */
  visitorKey: string;
  messages: ChatMessage[];
  lastSeq: number;
  lastActivityAt: number;
  /** the visitor's widget last read or wrote */
  visitorSeenAt: number;
  endedBy?: EndedBy;
  endedAt?: number;
}

/**
 * What a dashboard is told live. ring: someone is waiting; closed: accepted or missed, hide the
 * pop-up; chat: something new in an accepted chat. Only ids: the rest is read over the API.
 */
export type LiveChatEventName = "ring" | "closed" | "chat";

export interface LiveChatEvent {
  name: LiveChatEventName;
  ndid: string;
  hid: string;
  requestId: string;
}
