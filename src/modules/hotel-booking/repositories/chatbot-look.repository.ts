import mongoose from "mongoose";

/**
 * The display fields of a hotel's website chatbot, as the dashboard saves it (gian/nexon own the
 * `Eazbot` collection; this module only reads it). One bot per account and property.
 */
export interface RawChatbotLook {
  bot_name?: unknown;
  description?: unknown;
  avatar_url?: unknown;
  logo?: unknown;
  welcome_message?: unknown;
  contact?: unknown;
  email?: unknown;
  show_eazotel_branding?: unknown;
  theme?: unknown;
  bg_color?: unknown;
  text_color?: unknown;
  button_color?: unknown;
  button_text_color?: unknown;
}

export interface ChatbotLookSource {
  /** The hotel's saved chatbot, or null when it has none. */
  find(ndid: string, hid: string): Promise<RawChatbotLook | null>;
}

/** Only what the chat window shows: never the question flow, lead settings or ids. */
const PROJECTION = {
  _id: 0,
  bot_name: 1,
  description: 1,
  avatar_url: 1,
  logo: 1,
  welcome_message: 1,
  contact: 1,
  email: 1,
  show_eazotel_branding: 1,
  theme: 1,
  bg_color: 1,
  text_color: 1,
  button_color: 1,
  button_text_color: 1,
} as const;

/** Reads `Eazbot` in gian-new's database (the same cluster gian and nexon use). */
export class ChatbotLookRepository implements ChatbotLookSource {
  private get bots() {
    return mongoose.connection.collection("Eazbot");
  }

  async find(ndid: string, hid: string): Promise<RawChatbotLook | null> {
    // a bounded read: a slow database never holds the engine page's request (SERVER-SAFETY rule 3)
    return (await this.bots.findOne(
      { ndid, hid },
      { projection: PROJECTION, maxTimeMS: 3000 },
    )) as RawChatbotLook | null;
  }
}

/** Tests: bots by "ndid|hid". */
export class MemoryChatbotLookSource implements ChatbotLookSource {
  calls = 0;
  fail = false;

  constructor(private readonly bots: Record<string, RawChatbotLook> = {}) {}

  async find(ndid: string, hid: string): Promise<RawChatbotLook | null> {
    this.calls += 1;
    if (this.fail) throw new Error("database down");
    return this.bots[`${ndid}|${hid}`] ?? null;
  }
}
