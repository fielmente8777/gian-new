import { z } from "zod";

export const balanceAlertSchema = z.object({
  level: z.enum(["none", "ok", "low", "empty"]),
  audience: z.enum(["admin", "caller"]).nullable(),
  title: z.string().optional(),
  message: z.string().optional(),
  alertKey: z.string().optional().meta({ description: "same all day for one level: the dashboard shows it once a day" }),
  amount: z.number().optional().meta({ description: "admins only" }),
  currency: z.string().optional(),
  daysLeft: z.number().nullable().optional(),
  runsOutAt: z.string().nullable().optional(),
  rechargeUrl: z.string().optional(),
});
