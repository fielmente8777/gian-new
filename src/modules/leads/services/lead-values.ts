import { DASHBOARD_LEAD_SOURCES } from "../constants/lead-defaults.js";

/** The small rules nexon applies to a lead's values, in one place. */
export class LeadValues {
  /**
   * nexon normalize_created_from: the many spellings sites send become one source. Checked in
   * nexon's order (a value containing "bot" is eazbot before anything else); unknown = webform.
   */
  static source(raw: string | null | undefined): string {
    if (!raw) return "webform";
    const value = raw.trim().toLowerCase();
    const has = (words: string[]) => words.some((word) => value.includes(word));
    if (has(["eazobot", "eazbot", "chatbot", "bot"])) return "eazbot";
    if (has(["google_ads", "google ads", "adwords"])) return "google_ads";
    if (has(["instagram", "insta"])) return "instagram";
    if (has(["messenger"])) return "messenger";
    if (has(["facebook", "fb"])) return "facebook";
    if (has(["phone", "phone call", "call", "direct call"])) return "phone_call";
    return "webform";
  }

  /** A source picked in the dashboard's Add lead form stays as picked; anything else as nexon maps it. */
  static dashboardSource(raw: string | null | undefined): string {
    const value = raw?.trim().toLowerCase() ?? "";
    return (DASHBOARD_LEAD_SOURCES as readonly string[]).includes(value) ? value : LeadValues.source(raw);
  }

  /**
   * The phone as an international number. nexon's format_indian_number only kept Indian
   * numbers (10 digits, or 12 starting 91) and dropped every other one; those are kept here too:
   * a number written with "+" or with 11-15 digits keeps its digits. null when it is not a number.
   */
  static phone(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const digits = raw.replace(/\D/g, "");
    // "+65 8123 4567" is 10 digits with its country code: only a number without "+" is taken as Indian
    if (digits.length === 10 && !raw.trim().startsWith("+")) return `+91${digits}`;
    if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
    if (digits.length >= 8 && digits.length <= 15 && (raw.trim().startsWith("+") || digits.length >= 11)) return `+${digits}`;
    return null;
  }

  /** nexon's lead-form address part: "Summer Offer!" -> "summer-offer" */
  static slug(title: string): string {
    return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "form";
  }

  /** nexon's timestamps on ContactUs: Python isoformat with milliseconds, "2026-12-16T10:00:00.000+00:00" */
  static timestamp(date: Date): string {
    return date.toISOString().replace("Z", "+00:00");
  }
}
