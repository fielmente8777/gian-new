import { ACCESS_SCOPE_KEYS } from "../../users/index.js";

/**
 * What a team member can be given per property, in the words the hotel dashboard's menu uses.
 * Each area turns on one or more flags in Zucks_users.assigned_location[].accessScope:
 * - the 22 flags nexon knows (model/accessScope.py), which survive a later edit in the dashboard;
 * - plus the extra keys dashboard-new's menu reads for some entries (booking_engine, grm,
 *   googleadsinsights). nexon drops those three if the hotel edits the member later; then that
 *   entry hides again, exactly as when the hotel adds the member itself.
 */
export const TEAM_ACCESS_AREAS = [
  { id: "leads", label: "Leads", keys: ["enquiriesManagement", "leadgenform"] },
  { id: "whatsapp", label: "WhatsApp", keys: ["whatsapp", "whatsappmarketing"] },
  { id: "email_marketing", label: "Email marketing", keys: ["emailmarketing"] },
  { id: "sms_marketing", label: "SMS marketing", keys: ["smsmarketing"] },
  { id: "chatbot", label: "Chatbot (Eazbot)", keys: ["eazbot", "conversationaltool"] },
  { id: "website", label: "Website (CMS)", keys: ["cms", "themes"] },
  { id: "seo", label: "SEO", keys: ["seoManager"] },
  { id: "analytics", label: "Analytics & Meta insights", keys: ["analyticsandreporting"] },
  { id: "google_ads", label: "Google Ads insights", keys: ["googleadsinsights"] },
  { id: "booking_engine", label: "Booking engine", keys: ["bookingEngine"] },
  { id: "reservations", label: "Reservation desk", keys: ["reservationDesk", "booking_engine"] },
  { id: "front_desk", label: "Front desk", keys: ["frontDesk"] },
  { id: "guest_requests", label: "Guest requests (GRM)", keys: ["guestRequestManagement", "grm"] },
  { id: "payments", label: "Payment gateway", keys: ["gatewayManager"] },
  { id: "calls", label: "Calls (Exotel)", keys: ["humanResourceManagement"] },
  { id: "team", label: "Team management", keys: ["usermanagement"] },
] as const;

export type TeamAccessAreaId = (typeof TEAM_ACCESS_AREAS)[number]["id"];
export const TEAM_ACCESS_AREA_IDS = TEAM_ACCESS_AREAS.map((a) => a.id) as [TeamAccessAreaId, ...TeamAccessAreaId[]];

export class TeamAccess {
  /** The stored accessScope of one property: every nexon flag (false unless given) plus the extra keys given. */
  static scopeFor(areas: readonly TeamAccessAreaId[]): Record<string, boolean> {
    const scope: Record<string, boolean> = Object.fromEntries(ACCESS_SCOPE_KEYS.map((k) => [k, false]));
    for (const area of TEAM_ACCESS_AREAS) {
      if (areas.includes(area.id)) for (const key of area.keys) scope[key] = true;
    }
    return scope;
  }

  /** The areas a stored scope gives: an area counts when any of its flags is on. */
  static areasOf(trueKeys: readonly string[]): TeamAccessAreaId[] {
    const on = new Set(trueKeys);
    return TEAM_ACCESS_AREAS.filter((a) => a.keys.some((k) => on.has(k))).map((a) => a.id);
  }
}
