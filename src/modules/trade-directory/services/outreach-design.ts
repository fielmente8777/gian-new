import type { Recipient } from "../repositories/partner.repository.js";
import { OutreachService } from "./outreach.service.js";

// unsubscribe merge tags other email tools use; a design copied from them would ship a dead link
const FOREIGN_UNSUBSCRIBE = [
  /\{\{\s*(unsubscribe_url|unsubscribe_link|unsubscribe|UNSUBSCRIBE_URL)\s*\}\}/gi,
  /\*\|UNSUB\|\*/g,
  /\[unsubscribe\]/gi,
  /%unsubscribe_url%/gi,
];

/**
 * A hotel's HTML email design, made ready for one partner: {{person}} / {{agency}} / {{hotel}}
 * filled (HTML-escaped), other tools' unsubscribe tags turned into our stop link, and our stop
 * footer added before </body>. Pure, so it is tested without a mailer.
 */
export class OutreachDesign {
  static escape(value: string): string {
    return value.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
  }

  static personalise(html: string, r: Recipient, hotelName: string, stopUrl: string): string {
    let out = OutreachService.fill(html, r, hotelName, OutreachDesign.escape);
    const safeUrl = OutreachDesign.escape(stopUrl);
    for (const tag of FOREIGN_UNSUBSCRIBE) out = out.replace(tag, () => safeUrl);
    const footer = OutreachDesign.footer(hotelName, safeUrl);
    const at = out.search(/<\/body\s*>/i);
    return at === -1 ? out + footer : out.slice(0, at) + footer + out.slice(at);
  }

  /** a small, centred line every client shows; table-based for Outlook */
  static footer(hotelName: string, safeUrl: string): string {
    return (
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>' +
      '<td align="center" style="padding:14px 16px 24px;font-family:Arial,sans-serif;font-size:11px;line-height:17px;color:#8a8f98;">' +
      `Sent by ${OutreachDesign.escape(hotelName)} through Eazotel. ` +
      `<a href="${safeUrl}" target="_blank" style="color:#6b7280;text-decoration:underline;">Stop these emails</a>` +
      "</td></tr></table>"
    );
  }

  /** The plain-text part: the design's words without tags, styles or scripts. */
  static toText(html: string): string {
    return html
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div|tr|h[1-6]|li|table)>/gi, "\n")
      .replace(/<a\s[^>]*href="(https?:[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, label: string) => `${label.replace(/<[^>]+>/g, "").trim()} (${href})`)
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&bull;/g, "•")
      .replace(/&rarr;/g, "→")
      .replace(/&[a-z]+;/gi, " ")
      .replace(/[ \t]+/g, " ")
      .replace(/\s*\n\s*/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, 20_000);
  }
}
