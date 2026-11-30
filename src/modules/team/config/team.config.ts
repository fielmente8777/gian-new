import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../../config/config-section.js";
import { positiveInt } from "../../../config/env.schemas.js";

const schema = z.object({
  // the hotel dashboard's address: the sign-in link in the "your account is ready" email
  TEAM_DASHBOARD_URL: z.url().default("https://dashboard.eazotel.com"),
  // who sends the "your account is ready" email:
  //   gian     (default) gian-new only queues it in team_welcome_emails; gian's cron sends it with
  //            its own mailer (support@eazotel.com). Nothing to set up in gian-new.
  //   gian-new gian-new sends it itself through MAIL_SMTP_* (needs a working mail server here)
  TEAM_WELCOME_EMAIL_SENDER: z.enum(["gian", "gian-new"]).default("gian"),
  // pause between two welcome emails (one at a time), so a bulk add never bursts the mail server
  TEAM_WELCOME_EMAIL_GAP_MS: positiveInt.default(1500),
  // days a line of the hotel activity log is kept (a TTL index removes older lines)
  TEAM_ACTIVITY_RETENTION_DAYS: positiveInt.default(400),
});

export const teamConfig = new ConfigSection("team", schema);
export type TeamConfig = ConfigValue<typeof teamConfig>;
