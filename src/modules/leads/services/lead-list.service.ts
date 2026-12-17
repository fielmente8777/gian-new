import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";
import type { LeadFilters, LeadPage, LeadStore } from "../types/lead-list.types.js";

export type LeadListQuery = Omit<LeadFilters, "ndid"> & { pageNumber: number; limit: number };

/** The dashboard's lead lists. The account comes from the token, never from the request. */
export class LeadListService {
  constructor(private readonly store: LeadStore) {}

  async list(ctx: AuthContext, query: LeadListQuery): Promise<LeadPage> {
    if (!ctx.canOpenProperty(query.hid)) {
      throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    }
    const { pageNumber, limit, ...filters } = query;
    const [{ items, total }, campaigns] = await Promise.all([
      this.store.list({ ...filters, ndid: ctx.ndid }, pageNumber, limit),
      this.store.campaignNames(ctx.ndid, query.hid),
    ]);
    return { items, total, page: pageNumber, limit, campaigns };
  }
}
