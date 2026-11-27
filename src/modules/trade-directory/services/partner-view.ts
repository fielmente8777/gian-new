import type { PartnerRecord } from "../types/trade-directory.types.js";

const PUBLIC_MAIL = new Set([
  "gmail.com",
  "yahoo.com",
  "yahoo.co.in",
  "yahoo.in",
  "hotmail.com",
  "outlook.com",
  "rediffmail.com",
  "ymail.com",
  "live.com",
  "icloud.com",
]);

/**
 * What a client sees of a partner. In Eazotel's shared directory the phone numbers and emails
 * are masked and the address, notes and sources are left out: clients reach partners through
 * Eazotel, they never get the contacts. A client's own contacts are shown in full.
 */
export class PartnerView {
  static maskPhone(phone: string): string {
    let d = phone.replace(/\D/g, "");
    if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
    if (d.length === 10) return `+91 ${d.slice(0, 2)}••• •••${d.slice(-2)}`;
    return `${d.slice(0, 2)}${"•".repeat(Math.max(d.length - 4, 2))}${d.slice(-2)}`;
  }

  static maskEmail(email: string): string {
    const [user = "", domain = ""] = email.split("@");
    if (PUBLIC_MAIL.has(domain)) return `${user.charAt(0)}•••••@${domain}`;
    const dot = domain.indexOf(".");
    const tld = dot >= 0 ? domain.slice(dot) : "";
    return `${user.charAt(0)}•••••@${domain.charAt(0)}•••••${tld}`;
  }

  static maskHandle(handle: string): string {
    const h = handle.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "@").replace(/\/+$/, "");
    return `${h.slice(0, 3)}••••••`;
  }

  /** a partner from the shared directory, as a client sees it */
  static masked(p: PartnerRecord) {
    return {
      id: p.id,
      ref: p.ref,
      company: p.company,
      person: p.person,
      designation: p.designation,
      segment: p.segment,
      niche: p.niche,
      city: p.city,
      state: p.state,
      phones: p.phones.slice(0, 1).map(PartnerView.maskPhone),
      morePhones: Math.max(0, p.phones.length - 1),
      emails: p.emails.slice(0, 1).map(PartnerView.maskEmail),
      moreEmails: Math.max(0, p.emails.length - 1),
      instagram: p.instagram ? PartnerView.maskHandle(p.instagram) : null,
      hasWebsite: Boolean(p.website),
      reach: p.reach,
      optOut: p.optOut,
      contactCount: p.contactCount,
      lastContactedAt: p.lastContactedAt,
      masked: true as const,
      source: "eazotel" as const,
    };
  }

  /** one of the client's own contacts: everything, minus internal fields */
  static own(p: PartnerRecord) {
    const { scope: _s, ownerNdid: _o, createdBy, reviewReasons: _r, hiddenFor: _h, hiddenBy: _hb, edits: _e, updatedBy: _u, ...rest } = p;
    return { ...rest, addedBy: createdBy.kind === "admin" ? "Eazotel" : createdBy.email, masked: false as const, source: "mine" as const };
  }
}
