import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";
import type { HotelInfo, PropertyKey } from "../types/google-analytics.types.js";

/** Who may see a property's Google numbers (anyone who can open it) and change the connection. */
export class PropertyAccess {
  static readonly WRITE_PERMISSION = "analyticsandreporting";

  constructor(private readonly hotelOf: (ndid: string) => Promise<HotelInfo | null>) {}

  /**
   * The hid must really be one of the account's own: nexon's google_analytics rows carry no
   * account, so without this an owner could read another hotel's numbers by its hid.
   */
  async read(ctx: AuthContext, hid: string): Promise<PropertyKey> {
    const hotel = ctx.canOpenProperty(hid) ? await this.hotelOf(ctx.ndid) : null;
    if (!hotel?.hids.includes(hid)) {
      throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    }
    return { ndid: ctx.ndid, hid };
  }

  async write(ctx: AuthContext, hid: string): Promise<PropertyKey> {
    const key = await this.read(ctx, hid);
    if (!ctx.isAdmin && !ctx.can(PropertyAccess.WRITE_PERMISSION, hid)) {
      throw new ForbiddenError("You need Analytics access to change the Google connection", {
        code: "PERMISSION_DENIED",
      });
    }
    return key;
  }

  /** the hotel's website, as on its profile */
  async domain(ndid: string): Promise<string | null> {
    return (await this.hotelOf(ndid))?.domain ?? null;
  }
}
