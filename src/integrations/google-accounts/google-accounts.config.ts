import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";

const hexKey = z.string().regex(/^[0-9a-fA-F]{64}$/, "use the same 64 hex characters gian has");

const schema = z.object({
  // gian's Google OAuth client (gian: GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). It must be the
  // same client: gian still reads Drive files with the saved sign-ins, and Google ties each
  // refresh token to the client that made it. Empty: Gmail and Drive connect answer 503.
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  // Add these exact URLs to that client's "Authorised redirect URIs" in Google Cloud:
  //   <PUBLIC_URL>/api/v1/gmail/oauth/callback
  //   <PUBLIC_URL>/api/v1/google-drive/oauth/callback
  // Empty: built from PUBLIC_URL.
  GOOGLE_GMAIL_REDIRECT_URI: z.url().optional(),
  GOOGLE_DRIVE_REDIRECT_URI: z.url().optional(),
  // Copy gian's values exactly (gian: same names). Saved sign-ins are sealed with them, and gian
  // opens what this server saves. A new key would lock out every connected mailbox and Drive.
  GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY: hexKey.optional(),
  GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY: hexKey.optional(),
  // The hotel dashboard: Gmail's sign-in comes back to its Integrations page, Drive's sign-in
  // window reports to it.
  GOOGLE_ACCOUNTS_DASHBOARD_URL: z.url().default("https://dashboard.eazotel.com"),
});

export const googleAccountsConfig = new ConfigSection("googleAccounts", schema);
export type GoogleAccountsConfig = ConfigValue<typeof googleAccountsConfig>;
