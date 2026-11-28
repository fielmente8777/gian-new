import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../../config/config-section.js";

const bool = z
  .enum(["true", "false"])
  .default("false")
  .transform((v) => v === "true");
const credits = z.coerce.number().int().min(0).max(1000).default(0);

const schema = z.object({
  // true: a client's "Request access" is approved at once; false: staff approve it in the console
  TRADE_DIRECTORY_AUTO_APPROVE: bool,
  // true: hotels may correct contacts of Eazotel's directory (PATCH /trade-directory/directory/:id).
  // Off (owner, 2026-11-28): only Eazotel staff edit the directory; hotels still edit their own contacts.
  TRADE_DIRECTORY_CLIENT_EDIT: bool,
  // signs the "stop emails" link in outreach emails. Without it the email channel stays off.
  // Make one with: node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
  TRADE_DIRECTORY_OPTOUT_SECRET: z.string().min(32).optional(),
  // credits charged per message from the client's credit wallet (0 = free while testing)
  TRADE_OUTREACH_CREDITS_EMAIL: credits,
  TRADE_OUTREACH_CREDITS_WHATSAPP: credits,
  TRADE_OUTREACH_CREDITS_CALL: credits,
  // rupees per WhatsApp message sent from Eazotel's number, taken from the property's WhatsApp
  // wallet (the same wallet and rate as its own WhatsApp: Meta's India marketing price)
  TRADE_OUTREACH_WHATSAPP_INR: z.coerce.number().min(0).max(100).default(0.7846),
  // approved WhatsApp templates hotels may use: "name:language,name:language" ({{1}} = partner, {{2}} = hotel)
  TRADE_WHATSAPP_TEMPLATES: z.string().default(""),
  // pacing: messages per minute per channel, for the whole server
  TRADE_OUTREACH_EMAILS_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(20),
  TRADE_OUTREACH_WHATSAPP_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(20),
  // one partner gets at most this many outreach messages per 7 days, from all hotels together
  TRADE_OUTREACH_WEEKLY_CAP: z.coerce.number().int().min(1).max(50).default(2),
  // gian-new sends outreach itself only when true. Off by default (owner, 2026-11-26): until
  // gian-new is fully live, every email and WhatsApp goes through gian with the hotel's own
  // email and number (gian services/tradeAudience); new outreach campaigns here are refused.
  TRADE_OUTREACH_SENDING: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
});

export const tradeDirectoryConfig = new ConfigSection("tradeDirectory", schema);
export type TradeDirectoryConfig = ConfigValue<typeof tradeDirectoryConfig>;

/** "name:language,name:language" → [{ name, language }] */
export function parseTemplates(raw: string): { name: string; language: string }[] {
  return raw
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const [name, language] = t.split(":").map((s) => s.trim());
      return { name: name!, language: language || "en" };
    })
    .filter((t) => /^[a-z0-9_]{1,512}$/.test(t.name));
}
