import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";

const schema = z.object({
  // The SAME OAuth client nexon uses (nexon's GOOGLE_ANALYTICS_CLIENT_ID / _SECRET): the hotels'
  // saved sign-ins only work with the client that made them. Empty: every Google Analytics and
  // Search Console route answers 503 GOOGLE_NOT_CONFIGURED.
  GOOGLE_ANALYTICS_CLIENT_ID: z.string().optional(),
  GOOGLE_ANALYTICS_CLIENT_SECRET: z.string().optional(),
  // Add this exact URL to the OAuth client's "Authorised redirect URIs" in Google Cloud:
  //   <PUBLIC_URL>/api/v1/google/oauth/callback
  // Empty: built from PUBLIC_URL.
  GOOGLE_ANALYTICS_REDIRECT_URI: z.url().optional(),
  // The hotel dashboard: the sign-in window reports back to this page only.
  GOOGLE_ANALYTICS_DASHBOARD_URL: z.url().default("https://dashboard.eazotel.com"),
});

export const googleAnalyticsConfig = new ConfigSection("googleAnalytics", schema);
export type GoogleAnalyticsConfig = ConfigValue<typeof googleAnalyticsConfig>;
