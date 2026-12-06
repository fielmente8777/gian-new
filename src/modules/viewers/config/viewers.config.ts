import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../../config/config-section.js";
import { duration, flag, positiveInt } from "../../../config/env.schemas.js";

const schema = z.object({
  // off: the view-only login, its management routes and the read-only gateway all answer 404
  VIEWERS_ENABLED: flag.default(true),
  // the backends a view-only login reads through gian-new's gateway (never called directly by
  // the browser with a write-capable token). Same addresses the dashboard uses.
  VIEWER_CORE_URL: z.url().default("https://nexon.eazotel.com"),
  VIEWER_NODE_URL: z.url().default("https://gian-1eve.onrender.com"),
  // gian-new itself (its Google Ads reads); empty: PUBLIC_URL
  VIEWER_APP_URL: z.url().optional(),
  // how long one sign-in lasts; then the person signs in again (there is no refresh token)
  VIEWER_SESSION_TTL: duration.default("12h"),
  // requests one view-only login may make through the gateway per minute (a page makes many)
  VIEWER_REQUESTS_PER_MINUTE: positiveInt.default(900),
  // how long the gateway waits for nexon / gian (a large lead export can take a while)
  VIEWER_UPSTREAM_TIMEOUT_MS: positiveInt.default(120_000),
});

export const viewersConfig = new ConfigSection("viewers", schema);
export type ViewersConfig = ConfigValue<typeof viewersConfig>;
