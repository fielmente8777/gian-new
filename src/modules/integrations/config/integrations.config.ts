import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../../config/config-section.js";

const schema = z.object({
  // ── Meta (Facebook / Instagram) app: the same app gian uses (gian's META_APP_ID / META_APP_SECRET)
  // Empty: "Sign in with Meta" from here and the webhook relay answer 503 META_NOT_CONFIGURED,
  // and disconnecting a page can't ask Meta to stop its lead webhooks (the page simply stays subscribed).
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_GRAPH_VERSION: z
    .string()
    .regex(/^v\d+\.\d+$/, 'must look like "v24.0"')
    .default("v24.0"),
  // Where Meta sends the browser back after "Sign in with Meta". Today Meta is set up with gian's
  // callback, so sign-ins go through gian. To move them here, add <PUBLIC_URL>/api/v1/meta/oauth/callback
  // to the Meta app's "Valid OAuth Redirect URIs" and set META_LOGIN_HERE=true.
  META_LOGIN_HERE: z.stringbool().default(false),
  // Signs the short-lived `state` of a sign-in. 32+ random characters.
  META_OAUTH_STATE_SECRET: z.string().min(32, "use at least 32 random characters").optional(),
  // Accounts (ndid, comma-separated) asked for the permissions still in Meta's App Review: the
  // reviewer's test hotel. "*" for everyone once Meta approves them. Same value as gian's.
  META_REVIEW_NDIDS: z
    .string()
    .default("")
    .transform((v) => v.split(",").map((s) => s.trim()).filter(Boolean)),
  // The hotel dashboard: hotels come back to <this>/integration/meta-lead-ads after signing in.
  META_DASHBOARD_URL: z.url().default("https://dashboard.eazotel.com"),

  // ── Meta webhook (lead forms, WhatsApp, Instagram). Meta calls gian today. When Meta's webhook URL
  // is changed to <PUBLIC_URL>/api/v1/meta/webhook, this server checks Meta's signature and passes
  // every call on to gian unchanged (gian still saves the leads and sends the alerts), until the
  // lead handling moves here. Empty verify token or forward URL: the webhook answers 503.
  META_WEBHOOK_VERIFY_TOKEN: z.string().optional(),
  // gian's webhook, e.g. https://gian-1eve.onrender.com/api/v1/webhook
  META_WEBHOOK_FORWARD_URL: z.url().optional(),

  // ── WhatsApp: Eazotel's Meta system user token (gian's SYSTEM_USER_ACCESS_TOKEN), which reaches
  // every hotel's WhatsApp Business account shared with the app. Empty: staff can't disconnect a
  // hotel's WhatsApp from the admin console (503); hotels still can from their dashboard (gian).
  META_SYSTEM_USER_TOKEN: z.string().optional(),

  // ── Exotel: gian's ENCRYPTION_SECRET (exactly 32 characters), which encrypts the saved Exotel keys.
  // Must be the same value, or gian can't read keys saved here. Empty: staff can't save keys.
  EXOTEL_ENCRYPTION_SECRET: z.string().length(32, "must be gian's ENCRYPTION_SECRET (32 characters)").optional(),

});

export const integrationsConfig = new ConfigSection("integrations", schema);
export type IntegrationsConfig = ConfigValue<typeof integrationsConfig>;
