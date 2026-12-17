import type { ISODate } from "../types/engine.types.js";
import type { OwnEngineSettings, PromoCodeSetting } from "../types/engine-settings.types.js";

/** The settings a property has before anyone saves any: what the engine did until now. */
export const DEFAULT_ENGINE_SETTINGS: OwnEngineSettings = {
  bookingsOpen: true,
  enquiriesOpen: true,
  checkInTime: "14:00",
  checkOutTime: "11:00",
  maxNights: 30,
  houseRules: ["Valid government photo ID required at check-in."],
  highlights: [],
  nearby: [],
  taxRate: 18,
  partPercent: 25,
  logoUrl: null,
  promoCodes: [],
  extras: [],
};

/** Stored settings over the defaults: a field never saved keeps its default. */
export class EngineSettingsRules {
  static withDefaults(stored: Partial<OwnEngineSettings> | null | undefined): OwnEngineSettings {
    const out = { ...DEFAULT_ENGINE_SETTINGS };
    if (!stored) return out;
    for (const key of Object.keys(DEFAULT_ENGINE_SETTINGS) as (keyof OwnEngineSettings)[]) {
      const value = stored[key];
      if (value !== undefined) (out as Record<string, unknown>)[key] = value;
    }
    return out;
  }

  /** The fields that differ, by name, for the activity log. Secrets are named, never shown. */
  static changedFields(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
    return Object.keys(after).filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null));
  }
}

/** Promo codes: which one a guest typed, and whether it fits the stay. */
export class PromoCodes {
  static normalise(code: string): string {
    return code.trim().toUpperCase().replace(/\s+/g, "");
  }

  /** The code if it is on and fits, else why not (in the guest's words). */
  static check(
    codes: PromoCodeSetting[],
    typed: string,
    stay: { checkIn: ISODate; nights: number },
  ): { promo: PromoCodeSetting } | { message: string } {
    const code = PromoCodes.normalise(typed);
    const promo = codes.find((p) => p.active && PromoCodes.normalise(p.code) === code);
    if (!promo) return { message: "This code isn't valid." };
    if ((promo.validFrom && stay.checkIn < promo.validFrom) || (promo.validTo && stay.checkIn > promo.validTo)) {
      return { message: "This code isn't valid for these dates." };
    }
    if (stay.nights < promo.minNights) return { message: `This code needs a stay of at least ${promo.minNights} nights.` };
    return { promo };
  }
}

/**
 * The Google map shown on the property page. A hotel may paste Google's "Embed a map" code
 * (an <iframe>), the embed link itself, or just type its address.
 */
export class MapLink {
  static readonly EMBED = /^https:\/\/www\.google\.com\/maps\/embed\?[^\s"'<>]+$/;
  static readonly QUERY_EMBED = /^https:\/\/www\.google\.com\/maps\?[^\s"'<>]*output=embed[^\s"'<>]*$/;

  /** A link the engine can show in a frame, null for "no map", or an error message. */
  static normalise(input: string): { url: string | null } | { error: string } {
    const text = input.trim();
    if (!text) return { url: null };
    const src = /<iframe[^>]*\ssrc=["']([^"']+)["']/i.exec(text)?.[1] ?? text;
    const url = src.replace(/&amp;/g, "&").trim();
    if (url.length > 3000) return { error: "This map link is too long." };
    if (MapLink.EMBED.test(url) || MapLink.QUERY_EMBED.test(url)) return { url };
    if (/^https?:\/\//i.test(url)) {
      return { error: "Use Google Maps → Share → Embed a map, and paste that code here. Or type your address." };
    }
    // an address: Google's keyless embed of a search (the address its maps?q=…&output=embed
    // links redirect to; the redirect itself may not be framed)
    if (url.length > 200) return { error: "Type a shorter address." };
    const query = encodeURIComponent(url.replace(/!/g, " ").replace(/\s+/g, " ")).replace(/%20/g, "+");
    return { url: `https://www.google.com/maps/embed?origin=mfe&pb=!1m2!2m1!1s${query}` };
  }

  static isShowable(url: string | null | undefined): url is string {
    return !!url && url.length <= 3000 && (MapLink.EMBED.test(url) || MapLink.QUERY_EMBED.test(url));
  }
}

/** Policies: nexon keeps HTML; the settings page edits plain paragraphs. */
export class PolicyText {
  static toText(html: string | undefined): string {
    return String(html ?? "")
      .replace(/<\/(p|div|h\d|ol|ul)>|<br\s*\/?>/gi, "\n")
      .replace(/<li[^>]*>/gi, "\n• ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&rsquo;/g, "'")
      .replace(/&amp;/g, "&")
      .split("\n")
      .map((l) => l.replace(/[ \t]+/g, " ").trim())
      .filter(Boolean)
      .join("\n\n");
  }

  /** Plain paragraphs to safe HTML: every character escaped, one <p> per paragraph. */
  static toHtml(text: string): string {
    const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    return text
      .split(/\n\s*\n|\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => `<p>${escape(p)}</p>`)
      .join("");
  }
}
