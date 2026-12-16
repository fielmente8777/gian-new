import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../../config/config-section.js";

const schema = z.object({
  // gian answers every new lead (WhatsApp auto-reply to the guest, alerts to the hotel), the
  // same call nexon's /eazotel/addcontacts makes. Empty: new leads are saved without it.
  LEADS_GIAN_AUTOREPLY_URL: z
    .union([z.url(), z.literal("")])
    .default("https://gian-1eve.onrender.com/api/v1/whatsapp/messages/autpreply/send"),
  // the account (Zucks_profile.domain) that receives "I'm interested in services" requests
  LEADS_REQUESTS_DOMAIN: z.string().trim().min(1).default("fielmente"),
  // public lead forms: <this>/<domain>/<hid>/<slug>/<form id>
  LEADS_FORMS_URL: z.url().default("https://forms.eazotel.com"),
});

export const leadsConfig = new ConfigSection("leads", schema);
export type LeadsConfig = ConfigValue<typeof leadsConfig>;
