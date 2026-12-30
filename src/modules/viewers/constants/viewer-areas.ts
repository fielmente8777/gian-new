import { TEAM_ACCESS_AREAS } from "../../team/index.js";
import type { ViewerService } from "./viewer-access.js";

/**
 * What a view-only login may be given: the team areas (same words as the team screens), except
 * Team management. `null` in a login's access means "all", including properties and areas added
 * later.
 */
export const VIEWER_AREAS = TEAM_ACCESS_AREAS.filter((a) => a.id !== "team").map(({ id, label, keys }) => ({ id, label, keys }));
export type ViewerAreaId = Exclude<(typeof TEAM_ACCESS_AREAS)[number]["id"], "team">;
export const VIEWER_AREA_IDS = VIEWER_AREAS.map((a) => a.id) as [ViewerAreaId, ...ViewerAreaId[]];

/** Menu keys only the dashboard reads, turned on with an area (besides the area's own flags). */
export const AREA_EXTRA_FLAGS: Partial<Record<ViewerAreaId, readonly string[]>> = {
  leads: ["leadsManagement"],
  analytics: ["social_media"],
};

/**
 * Which area each backend path belongs to, matched on the cleaned key (see ViewerAccessPolicy).
 * A path in no area (the account, the home page's shared data, reports) is open to every viewer.
 * The gateway refuses a path whose area the login doesn't have, so hiding a menu entry is never
 * the only thing standing between a viewer and the data.
 */
export const AREA_PATHS: Readonly<Record<ViewerService, readonly [RegExp, ViewerAreaId][]>> = {
  // gian
  node: [
    [/^\/api\/v1\/(leads|leads-import|lead-webhook|gmail-leads|meta|contacts|analytics)(\/|$)/, "leads"],
    [/^\/api\/v1\/(whatsapp|broadcast|quick-reply|instagram|messenger|widget)(\/|$)/, "whatsapp"],
    [/^\/api\/v1\/call(\/|$)/, "calls"],
    [/^\/api\/v1\/(email-marketing|newsletter)(\/|$)/, "email_marketing"],
    [/^\/api\/v1\/google-ads(\/|$)/, "google_ads"],
    // shop-sales: a WooCommerce shop's sales next to ad spend
    [/^\/api\/v1\/(meta-report|gmb|shop-sales)(\/|$)/, "analytics"],
    [/^\/api\/v1\/booking-engine(\/|$)/, "booking_engine"],
    [/^\/api\/v1\/reservation(\/|$)/, "reservations"],
    [/^\/api\/v1\/payment(\/|$)/, "payments"],
    [/^\/api\/v1\/seo(\/|$)/, "seo"],
    [/^\/api\/v1\/(chatbot|eazbot-web|eazbot-inbox|kb|ai-agents|ai-instructions|voice-instructions|ai-feedback)(\/|$)/, "chatbot"],
  ],
  // nexon
  core: [
    [/^\/eazotel\/(get-all-contact-queries|addcontacts|delete-multiple-contact-queries)(\/|$)/, "leads"],
    [/^\/(leadgen|contact)(\/|$)/, "leads"],
    [/^\/leadeazbot(\/|$)/, "chatbot"],
    [/^\/google(\/|$)/, "analytics"],
    [/^\/(booking|inventory|price|room|rpackage|mpackage)(\/|$)/, "booking_engine"],
    [/^\/razorpay(\/|$)/, "payments"],
    [/^\/frontdesk(\/|$)/, "front_desk"],
  ],
  // gian-new
  app: [
    // the booking pages moved here from nexon (same areas as nexon's paths above)
    [/^\/api\/v1\/booking-desk\/payments(\/|$)/, "payments"],
    [/^\/api\/v1\/(booking-desk|rooms)(\/|$)/, "booking_engine"],
    [/^\/api\/v1\/front-desk(\/|$)/, "front_desk"],
    [/^\/api\/v1\/google-ads(\/|$)/, "google_ads"],
    // the same area and paid app as Google Ads
    [/^\/api\/v1\/chatgpt-ads(\/|$)/, "google_ads"],
    [/^\/api\/v1\/google(\/|$)/, "analytics"],
    [/^\/api\/v1\/google-business(\/|$)/, "seo"],
    [/^\/api\/v1\/gmail(\/|$)/, "leads"],
    [/^\/api\/v1\/google-drive(\/|$)/, "chatbot"],
  ],
};

/** Query / JSON body fields that name a property; a value outside the login's properties is refused. */
export const PROPERTY_FIELDS = ["hid", "hId", "hotelId"] as const;
