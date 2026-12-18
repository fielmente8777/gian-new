import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { CLIENT_STATES } from "../services/admin-client-states.service.js";

/** A client list's state filter, shared by every client list. */
export const clientStateQuery = z
  .enum(CLIENT_STATES)
  .optional()
  .meta({ description: 'only clients whose subscription is active, ending (within 7 days), ended, stopped (paused), or "none"' });

export const clientStatesSchema = z
  .record(z.string(), z.enum(CLIENT_STATES))
  .meta({ description: "ndid → subscription state of each client on the page" });

export const clientStateCountsSchema = z
  .object({
    all: z.number().int(),
    active: z.number().int(),
    ending: z.number().int(),
    ended: z.number().int(),
    stopped: z.number().int(),
    none: z.number().int(),
  })
  .meta({ description: "how many clients of the list (matching the search) are in each state; first page only" });

export class ClientStatesQueryDto extends BaseDto {
  static override readonly schema = z.object({
    ndids: z
      .string()
      .trim()
      .max(20_000)
      .optional()
      .transform((v) => (v ? [...new Set(v.split(",").map((n) => n.trim()).filter(Boolean))].slice(0, 1000) : undefined))
      .meta({ description: "comma-separated ndids; leave out for every client with a subscription" }),
  });
}
export type ClientStatesQuery = z.infer<typeof ClientStatesQueryDto.schema>;

export const clientStatesResponseSchema = z.object({ states: clientStatesSchema });
