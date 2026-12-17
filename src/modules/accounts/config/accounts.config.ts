import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../../config/config-section.js";
import { positiveInt } from "../../../config/env.schemas.js";

const schema = z.object({
  // the plan every new account gets for its free trial (gian: PLAN_CONFIG.ENTERPRISE)
  ACCOUNTS_TRIAL_PLAN_ID: z
    .string()
    .regex(/^[a-f0-9]{24}$/i, "a plans _id")
    .default("69e91832366bc1fee9a0bc17"),
  ACCOUNTS_TRIAL_DAYS: positiveInt.default(14),
  // nexon's settings.GOOGLE_API_KEY: the map on the website and the booking engine
  // (google.com/maps/embed). Empty: the map link is written without a key, so it shows no map.
  ACCOUNTS_GOOGLE_MAPS_EMBED_KEY: z.string().default(""),
  // hotel websites live at https://<domain>.<this>
  ACCOUNTS_WEBSITE_DOMAIN: z.string().default("eazotel.com"),
  // the engine link: <this>?id=<ndid>&hid=<hid> (the format never changes)
  ACCOUNTS_ENGINE_URL: z.url().default("https://engine.eazotel.com"),
});

export const accountsConfig = new ConfigSection("accounts", schema);
export type AccountsConfig = ConfigValue<typeof accountsConfig>;
