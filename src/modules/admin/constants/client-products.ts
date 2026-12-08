/**
 * The products staff tick on the console's Products screen: what each client really uses.
 * A record for Eazotel only: ticking or unticking changes nothing for the hotel (the plan and
 * add-on apps on the subscription still decide what the dashboard unlocks).
 *
 * `app` = the add-on app code (gian's `apps`), so the screen can show "paid for, not used" and
 * "used, not paid for". Keys are stored: never rename one, add a new key instead.
 */
export const CLIENT_PRODUCTS = [
  { key: "website", label: "Website", app: null },
  { key: "booking_engine", label: "Booking engine", app: "booking_engine" },
  { key: "reservation_desk", label: "Reservation desk", app: "booking_engine" },
  { key: "eazbot", label: "Eazbot (website chat)", app: "eazbot" },
  { key: "whatsapp", label: "WhatsApp chat", app: "whatsapp" },
  { key: "lead_management", label: "Lead management", app: "lead_management" },
  { key: "meta_leads", label: "Meta leads", app: "meta" },
  { key: "meta_ads", label: "Meta ads (run by us)", app: null },
  { key: "google_ads", label: "Google ads", app: "googleadsinsights" },
  { key: "social_media", label: "Social media", app: "social_media" },
  { key: "email_marketing", label: "Email marketing", app: null },
  { key: "exotel", label: "Exotel calls", app: "exotel" },
  { key: "grm", label: "GRM", app: "grm" },
  { key: "webhook", label: "Webhook", app: "webhook" },
  { key: "wordpress_webhook", label: "WordPress webhook", app: "wordpress_webhook" },
] as const;

export type ClientProductKey = (typeof CLIENT_PRODUCTS)[number]["key"];

export const CLIENT_PRODUCT_KEYS = CLIENT_PRODUCTS.map((p) => p.key) as [ClientProductKey, ...ClientProductKey[]];
