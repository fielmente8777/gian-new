import { z } from "zod";

import { ConfigSection, type ConfigValue } from "../../config/config-section.js";

const keySchema = z.object({ client_email: z.email(), private_key: z.string().includes("PRIVATE KEY") });
export type ServiceAccountKey = z.output<typeof keySchema>;

const schema = z.object({
  // Eazotel's own mobile app in Google Analytics (not a hotel's): Firebase console → Project settings →
  // Integrations → Google Analytics → property ID (digits only).
  APP_USAGE_GA_PROPERTY_ID: z.string().regex(/^\d+$/, "must be the property's number").optional(),
  // The key file (JSON, or that JSON in base64) of a service account with the Viewer role on that
  // property. Either one empty: the console's App usage page says "not set up".
  APP_USAGE_SERVICE_ACCOUNT: z
    .string()
    .transform((value, ctx): ServiceAccountKey => {
      try {
        const text = value.trim().startsWith("{") ? value : Buffer.from(value, "base64").toString("utf8");
        return keySchema.parse(JSON.parse(text));
      } catch {
        // never the value itself: it is a secret
        ctx.addIssue({ code: "custom", message: "must be a service account key file (JSON, or base64 of it)" });
        return z.NEVER;
      }
    })
    .optional(),
});

export const appUsageConfig = new ConfigSection("appUsage", schema);
export type AppUsageConfig = ConfigValue<typeof appUsageConfig>;
