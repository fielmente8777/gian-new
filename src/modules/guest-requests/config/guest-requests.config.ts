import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../../config/config-section.js";

const schema = z.object({
  // Signs the pass a guest gets when they open the GRM site (room QR). Empty: a new random
  // secret on every start, so guests just log in again after a deploy.
  // Make one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
  GRM_GUEST_SECRET: z.string().min(32).optional(),
});

export const guestRequestsConfig = new ConfigSection("guestRequests", schema);
export type GuestRequestsConfig = ConfigValue<typeof guestRequestsConfig>;
