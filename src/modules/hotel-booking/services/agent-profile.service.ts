import type { Logger } from "../../../shared/logger/logger.js";
import type { ChatbotLookSource, RawChatbotLook } from "../repositories/chatbot-look.repository.js";

/** The hotel's chatbot colours: header and guest bubbles (primary), buttons and chips (accent). */
export interface AgentTheme {
  primary: string;
  onPrimary: string;
  accent: string;
  onAccent: string;
}

/**
 * What the booking engine needs to draw the chat like the hotel's own website chatbot, and
 * whether to show the chat at all. Display fields only; every one may be missing.
 */
export interface AgentProfile {
  /** false: the engine hides the chat button (switched off, no AI key, or staff paused it) */
  available: boolean;
  botName: string | null;
  description: string | null;
  /** https only */
  avatarUrl: string | null;
  /** plain text (the dashboard may save simple HTML; tags are removed) */
  welcomeMessage: string | null;
  /** null when the hotel has no chatbot colours: the engine keeps its own */
  theme: AgentTheme | null;
  contact: { phone: string | null; email: string | null };
  showBranding: boolean;
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const WHITE = "#ffffff";
const INK = "#111827";

/** Turns a saved bot into an AgentProfile: checks every value, never trusts a colour or a link. */
export class ChatbotLook {
  static from(raw: RawChatbotLook | null, available: boolean): AgentProfile {
    if (!raw) return ChatbotLook.empty(available);
    const theme = ChatbotLook.theme(raw);
    const logo = raw.logo && typeof raw.logo === "object" ? (raw.logo as { url?: unknown }).url : undefined;
    return {
      available,
      botName: ChatbotLook.text(raw.bot_name, 80),
      description: ChatbotLook.text(raw.description, 160),
      avatarUrl: ChatbotLook.httpsUrl(raw.avatar_url) ?? ChatbotLook.httpsUrl(logo),
      welcomeMessage: ChatbotLook.text(ChatbotLook.plain(raw.welcome_message), 600),
      theme,
      contact: { phone: ChatbotLook.phone(raw.contact), email: ChatbotLook.email(raw.email) },
      showBranding: raw.show_eazotel_branding === true || raw.show_eazotel_branding === "true",
    };
  }

  static empty(available: boolean): AgentProfile {
    return {
      available,
      botName: null,
      description: null,
      avatarUrl: null,
      welcomeMessage: null,
      theme: null,
      contact: { phone: null, email: null },
      showBranding: false,
    };
  }

  /**
   * The four dashboard colours (under `theme`, or flat on older bots). A text colour that can't
   * be read on its background (hotels have saved black on dark red) is replaced by white or ink.
   */
  static theme(raw: RawChatbotLook): AgentTheme | null {
    const saved = raw.theme && typeof raw.theme === "object" ? (raw.theme as Record<string, unknown>) : {};
    const color = (key: "bg_color" | "text_color" | "button_color" | "button_text_color") => {
      const value = typeof saved[key] === "string" && saved[key] ? saved[key] : raw[key];
      return typeof value === "string" && HEX.test(value.trim()) ? ChatbotLook.long(value.trim()) : null;
    };
    const primary = color("bg_color");
    if (!primary) return null;
    const accent = color("button_color") ?? primary;
    return {
      primary,
      onPrimary: ChatbotLook.readable(primary, color("text_color")),
      accent,
      onAccent: ChatbotLook.readable(accent, color("button_text_color")),
    };
  }

  /** `wanted` when it reads on `bg` (contrast 3:1, large text), else white or ink, whichever reads better. */
  static readable(bg: string, wanted: string | null): string {
    if (wanted && ChatbotLook.contrast(bg, wanted) >= 3) return wanted;
    return ChatbotLook.contrast(bg, WHITE) >= ChatbotLook.contrast(bg, INK) ? WHITE : INK;
  }

  /** WCAG contrast ratio of two #rrggbb colours (1 to 21). */
  static contrast(a: string, b: string): number {
    const [hi, lo] = [ChatbotLook.luminance(a), ChatbotLook.luminance(b)].sort((x, y) => y - x) as [number, number];
    return (hi + 0.05) / (lo + 0.05);
  }

  private static luminance(hex: string): number {
    const n = parseInt(hex.slice(1), 16);
    const channel = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
  }

  private static long(hex: string): string {
    const h = hex.toLowerCase();
    return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h;
  }

  private static text(value: unknown, max: number): string | null {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const s = String(value).replace(/\s+/g, " ").trim();
    return s ? s.slice(0, max) : null;
  }

  /** Simple HTML from the dashboard editor → text (line breaks kept as spaces, entities decoded). */
  private static plain(value: unknown): string | null {
    if (typeof value !== "string") return null;
    return value
      .replace(/<br\s*\/?>|<\/p>/gi, " ")
      .replace(/<[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  }

  private static httpsUrl(value: unknown): string | null {
    if (typeof value !== "string" || value.length > 1000) return null;
    try {
      const url = new URL(value.trim());
      return url.protocol === "https:" ? url.toString() : null;
    } catch {
      return null;
    }
  }

  private static phone(value: unknown): string | null {
    if (typeof value !== "string" && typeof value !== "number") return null;
    const s = String(value).replace(/[^\d+]/g, "");
    return /^\+?\d{6,15}$/.test(s) ? s : null;
  }

  private static email(value: unknown): string | null {
    if (typeof value !== "string") return null;
    const s = value.trim();
    return s.length <= 200 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null;
  }
}

export interface AgentProfileDeps {
  source: ChatbotLookSource;
  /** the AI chat can answer at all: switched on in config and an AI key is set */
  agentReady: boolean;
  /** staff switch per client (client-services "chatbot") */
  chatbotEnabled: (ndid: string) => Promise<boolean>;
  logger: Logger;
  now?: () => number;
}

/** A profile is read again after this long (a dashboard change shows within 2 minutes). */
const TTL_MS = 2 * 60_000;
/** After a database error: the safe answer, kept briefly so a down database isn't hammered. */
const ERROR_TTL_MS = 20_000;
/** Profiles kept in memory (SERVER-SAFETY rule 3); the oldest goes first. */
const MAX_CACHED = 1000;

/**
 * GET /public/booking-agent/profile: the hotel's chatbot look for the booking engine, cached
 * per property. A database failure answers "not available" for this hotel only (rule 6).
 */
export class AgentProfileService {
  private readonly cache = new Map<string, { value: AgentProfile; expires: number }>();
  private readonly now: () => number;

  constructor(private readonly deps: AgentProfileDeps) {
    this.now = deps.now ?? Date.now;
  }

  async get(ndid: string, hid: string): Promise<AgentProfile> {
    const key = `${ndid}|${hid}`;
    const hit = this.cache.get(key);
    if (hit && hit.expires > this.now()) return hit.value;

    let value: AgentProfile;
    let ttl = TTL_MS;
    try {
      const [raw, enabled] = await Promise.all([
        this.deps.source.find(ndid, hid),
        this.deps.agentReady ? this.deps.chatbotEnabled(ndid) : false,
      ]);
      value = ChatbotLook.from(raw, this.deps.agentReady && enabled);
    } catch (err) {
      this.deps.logger.warn({ err, hid }, "[BOOKING AGENT] chatbot profile unavailable");
      value = ChatbotLook.empty(false);
      ttl = ERROR_TTL_MS;
    }
    this.remember(key, value, ttl);
    return value;
  }

  private remember(key: string, value: AgentProfile, ttl: number) {
    this.cache.delete(key);
    if (this.cache.size >= MAX_CACHED) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { value, expires: this.now() + ttl });
  }
}
