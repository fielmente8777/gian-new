import { z } from "zod";

const text = z.string().nullable();
const perms = z.array(z.string()).meta({ description: "access-scope flags that are on, e.g. bookingEngine, cms" });

/** The answer of GET /api/v1/session, for the API docs. */
export const sessionViewSchema = z.object({
  user: z.object({
    id: z.string(),
    email: z.string(),
    name: text,
    phone: text,
    role: text,
    isOwner: z.boolean().meta({ description: "account holder or account admin: every property" }),
  }),
  perms,
  account: z
    .object({
      ndid: z.string(),
      name: text,
      domain: text,
      email: text,
      phone: text,
      currency: text,
      links: z.object({ website: text, bookingEngine: text }),
    })
    .nullable(),
  properties: z
    .array(
      z.object({
        hid: z.string(),
        name: text,
        city: text,
        state: text,
        country: text,
        pinCode: text,
        logoUrl: text.meta({ description: "the property's logo (its website footer logo), null: show the initial" }),
        perms,
      }),
    )
    .meta({ description: "only the properties the signed-in person may open" }),
  subscription: z
    .object({
      plan: z.object({ id: z.string(), name: z.string() }).nullable(),
      status: z.string(),
      state: z.enum(["active", "ending", "ended", "stopped"]),
      startDate: z.string(),
      endDate: z.string(),
      autoRenew: z.boolean(),
      stopped: z.object({ kind: z.enum(["paused", "expired"]), at: z.string(), reason: text }).nullable(),
      apps: z.array(
        z.object({ code: text, name: text, isTrial: z.boolean(), endDate: z.string(), active: z.boolean() }),
      ),
      appAccess: z.record(z.string(), z.boolean()),
    })
    .nullable(),
  needsOnboarding: z.boolean(),
  switchedBy: z.object({ id: z.string(), email: z.string() }).nullable(),
});
