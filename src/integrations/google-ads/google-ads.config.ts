import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";
import { flag, positiveInt } from "../../config/env.schemas.js";

const schema = z.object({
  // The OAuth client of the Google Cloud project that has the Google Ads API enabled (the same
  // client gian uses: GOOGLE_CLIENT_ID_ADS / GOOGLE_CLIENT_SECRET_ADS). Empty: Google Ads can't be
  // connected and every Google Ads route answers 503 GOOGLE_ADS_NOT_CONFIGURED.
  GOOGLE_ADS_CLIENT_ID: z.string().optional(),
  GOOGLE_ADS_CLIENT_SECRET: z.string().optional(),
  // Add this exact URL to the OAuth client's "Authorised redirect URIs" in Google Cloud:
  //   <PUBLIC_URL>/api/v1/google-ads/oauth/callback
  // Empty: built from PUBLIC_URL.
  GOOGLE_ADS_REDIRECT_URI: z.url().optional(),
  // Google moved access levels to the Cloud project on 2026-09-09; the developer-token header is
  // still sent when set (older projects), and left out when empty.
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().optional(),
  // The Google Ads API version in the URL (https://googleads.googleapis.com/<version>/...).
  GOOGLE_ADS_API_VERSION: z
    .string()
    .regex(/^v\d{2}$/, 'must look like "v22"')
    .default("v22"),
  // Encrypts the saved Google refresh tokens (AES-256-GCM). Any random string of 32+ characters:
  //   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
  // Empty: Google Ads can't be connected (tokens are never stored in plain text here).
  GOOGLE_ADS_TOKEN_SECRET: z.string().min(32, "use at least 32 random characters").optional(),
  // Where Google lead form leads are sent: gian's lead webhook (it saves the lead and sends the
  // alerts). Shown to staff and written into lead forms. Example:
  //   https://gian.eazotel.com/api/v1/lead-webhook/create
  GOOGLE_ADS_LEAD_WEBHOOK_URL: z.url().optional(),
  // The hotel dashboard: hotels come back here after signing in with Google.
  GOOGLE_ADS_DASHBOARD_URL: z.url().default("https://dashboard.eazotel.com"),
  // Days of numbers a first sync (and a "sync" button) pulls; the daily sync pulls the last few days.
  GOOGLE_ADS_SYNC_DAYS: positiveInt.max(365).default(90),
  GOOGLE_ADS_DAILY_SYNC_DAYS: positiveInt.max(30).default(3),
  // Background syncs (the queue worker and the daily sync). Off on a laptop that points at the live
  // database; still off when SCHEDULES_ENABLED=false.
  GOOGLE_ADS_SYNC_ENABLED: flag.default(true),
  // Syncs running at the same time in one server process (each is a few Google calls in a row).
  GOOGLE_ADS_SYNC_CONCURRENCY: positiveInt.max(4).default(2),
  // Manual syncs per Google Ads account per day (the hotel's Sync button and staff together).
  GOOGLE_ADS_MANUAL_SYNCS_PER_DAY: positiveInt.max(100).default(12),
});

export const googleAdsConfig = new ConfigSection("googleAds", schema);
export type GoogleAdsConfig = ConfigValue<typeof googleAdsConfig>;
