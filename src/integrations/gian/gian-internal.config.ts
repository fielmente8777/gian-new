import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";

const schema = z.object({
  // gian (the old Node backend), for the work that must stay there for now: AI text that is
  // charged to the hotel's AI credits (gian keeps the credit wallet). e.g. https://gian-1eve.onrender.com
  GIAN_INTERNAL_URL: z.url().optional(),
  // The same value as INTERNAL_API_TOKEN in gian's env: 32+ random characters. Empty: features
  // that need gian (AI review replies) answer 503.
  GIAN_INTERNAL_TOKEN: z.string().min(32, "use at least 32 random characters").optional(),
});

export const gianInternalConfig = new ConfigSection("gianInternal", schema);
export type GianInternalConfig = ConfigValue<typeof gianInternalConfig>;
