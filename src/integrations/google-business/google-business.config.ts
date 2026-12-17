import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";
import { flag } from "../../config/env.schemas.js";

const schema = z.object({
  // The OAuth client of the Google Cloud project that has the Business Profile APIs enabled (the
  // same client gian used: GOOGLE_CLIENT_ID_GBP / GOOGLE_CLIENT_SECRET_GBP). Empty: every Google
  // reviews route answers 503 GOOGLE_BUSINESS_NOT_CONFIGURED.
  GOOGLE_BUSINESS_CLIENT_ID: z.string().optional(),
  GOOGLE_BUSINESS_CLIENT_SECRET: z.string().optional(),
  // Add this exact URL to that client's "Authorised redirect URIs" in Google Cloud:
  //   <PUBLIC_URL>/api/v1/google-business/oauth/callback
  // Empty: built from PUBLIC_URL.
  GOOGLE_BUSINESS_REDIRECT_URI: z.url().optional(),
  // The hotel dashboard: the sign-in window reports back to this page only.
  GOOGLE_BUSINESS_DASHBOARD_URL: z.url().default("https://dashboard.eazotel.com"),
  // Seals the saved Google sign-ins (AES-256-GCM); 32+ random characters. Never change it once
  // hotels have connected: their sign-ins could no longer be opened.
  GOOGLE_BUSINESS_TOKEN_SECRET: z.string().min(32, "use at least 32 random characters").optional(),
  // Auto-replies to new reviews every 30 minutes for listings that turned it on. Only one server
  // may run it: true on the live server, false everywhere else (a local server on the live
  // database would post replies to Google too).
  GOOGLE_BUSINESS_AUTOPILOT: flag.default(false),
});

export const googleBusinessConfig = new ConfigSection("googleBusiness", schema);
export type GoogleBusinessConfig = ConfigValue<typeof googleBusinessConfig>;
