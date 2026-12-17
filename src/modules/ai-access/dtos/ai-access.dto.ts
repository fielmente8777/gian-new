import { z } from "zod";

export const aiAccessSchema = z.object({
  paused: z.boolean(),
  reason: z.enum(["insufficient_credits", "wallet_suspended"]).nullable(),
  availableCredits: z.number(),
  requiredCredits: z.number(),
  chargingEnabled: z.boolean().meta({ description: "false: AI is free for everyone (admin console switch)" }),
});
