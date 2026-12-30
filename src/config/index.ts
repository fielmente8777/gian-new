import { mailConfig } from "../integrations/mail/mail.config.js";
import { razorpayConfig } from "../integrations/razorpay/razorpay.config.js";
import { whatsappConfig } from "../integrations/whatsapp/whatsapp.config.js";
import { zohoConfig } from "../integrations/zoho/zoho.config.js";
import { openAiAdminConfig } from "../integrations/openai/openai-admin.config.js";
import { googleAdsConfig } from "../integrations/google-ads/google-ads.config.js";
import { openAiAdsConfig } from "../integrations/openai-ads/openai-ads.config.js";
import { appUsageConfig } from "../integrations/google-analytics/app-usage.config.js";
import { googleAnalyticsConfig } from "../integrations/google-analytics/google-analytics.config.js";
import { googleAccountsConfig } from "../integrations/google-accounts/google-accounts.config.js";
import { googleBusinessConfig } from "../integrations/google-business/google-business.config.js";
import { gianInternalConfig } from "../integrations/gian/gian-internal.config.js";
import { awsConfig } from "../integrations/aws/aws.config.js";
import { adminConfig } from "../modules/admin/config/admin.config.js";
import { integrationsConfig } from "../modules/integrations/config/integrations.config.js";
import { clientServicesConfig } from "../modules/client-services/config/client-services.config.js";
import { authConfig } from "../modules/auth/config/auth.config.js";
import { newsletterConfig } from "../modules/newsletter/config/newsletter.config.js";
import { teamConfig } from "../modules/team/config/team.config.js";
import { tradeDirectoryConfig } from "../modules/trade-directory/config/trade-directory.config.js";
import { hotelBookingConfig } from "../modules/hotel-booking/config/hotel-booking.config.js";
import { viewersConfig } from "../modules/viewers/config/viewers.config.js";
import { accountsConfig } from "../modules/accounts/config/accounts.config.js";
import { leadsConfig } from "../modules/leads/config/leads.config.js";
import { guestRequestsConfig } from "../modules/guest-requests/config/guest-requests.config.js";
import { appConfig } from "./app.config.js";
import type { ConfigOf, EnvSource } from "./config-section.js";
import { databaseConfig } from "./database.config.js";
import { Env } from "./env.js";
import { redisConfig } from "./redis.config.js";

/**
 * Every config section, in the same order as container.ts builds things and as the
 * sections of .env.example. Add a module's section here when the module lands.
 */
export const configSections = {
  app: appConfig,
  database: databaseConfig,
  redis: redisConfig,
  mail: mailConfig,
  razorpay: razorpayConfig,
  whatsapp: whatsappConfig,
  zoho: zohoConfig,
  openai: openAiAdminConfig,
  googleAds: googleAdsConfig,
  chatgptAds: openAiAdsConfig,
  integrations: integrationsConfig,
  googleAnalytics: googleAnalyticsConfig,
  appUsage: appUsageConfig,
  googleBusiness: googleBusinessConfig,
  googleAccounts: googleAccountsConfig,
  gianInternal: gianInternalConfig,
  aws: awsConfig,
  auth: authConfig,
  admin: adminConfig,
  clientServices: clientServicesConfig,
  newsletter: newsletterConfig,
  team: teamConfig,
  viewers: viewersConfig,
  accounts: accountsConfig,
  leads: leadsConfig,
  guestRequests: guestRequestsConfig,
  tradeDirectory: tradeDirectoryConfig,
  hotelBooking: hotelBookingConfig,
} as const;

export type Config = ConfigOf<typeof configSections>;

/** Loads .env (if present) and validates everything. Throws EnvValidationError listing every problem. */
export function loadConfig(source?: EnvSource): Config {
  if (!source) Env.loadFile();
  return Env.validate(configSections, source ?? process.env);
}

export { EnvValidationError } from "./env-validation.error.js";
export type { AppConfig } from "./app.config.js";
export type { DatabaseConfig } from "./database.config.js";
export type { RedisConfig } from "./redis.config.js";
