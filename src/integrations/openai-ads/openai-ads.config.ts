import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";
import { flag, positiveInt } from "../../config/env.schemas.js";

const schema = z.object({
  // Encrypts the hotels' ChatGPT Ads API keys (AES-256-GCM). Any random string of 32+ characters:
  //   node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
  // Empty: ChatGPT Ads can't be connected (503 CHATGPT_ADS_NOT_CONFIGURED); keys are never stored in
  // plain text. Changing it later makes every saved key unreadable: hotels must connect again.
  CHATGPT_ADS_KEY_SECRET: z.string().min(32, "use at least 32 random characters").optional(),
  // Days of numbers a first or manual sync pulls (OpenAI keeps 365); the daily sync pulls the last few.
  // Conversions arrive a day or more late, so keep the daily window at 3 or more.
  CHATGPT_ADS_SYNC_DAYS: positiveInt.max(365).default(90),
  CHATGPT_ADS_DAILY_SYNC_DAYS: positiveInt.max(30).default(7),
  // Background syncs (queue worker + daily sync). Still off when SCHEDULES_ENABLED=false.
  CHATGPT_ADS_SYNC_ENABLED: flag.default(true),
  // Syncs running at the same time in one server process.
  CHATGPT_ADS_SYNC_CONCURRENCY: positiveInt.max(4).default(1),
  // Presses of the Sync button per ad account per 24 hours.
  CHATGPT_ADS_MANUAL_SYNCS_PER_DAY: positiveInt.max(100).default(12),
});

export const openAiAdsConfig = new ConfigSection("chatgptAds", schema);
export type OpenAiAdsConfig = ConfigValue<typeof openAiAdsConfig>;
