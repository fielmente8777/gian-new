import { ForbiddenError } from "../../../shared/errors/http-errors.js";
import type { AuthContext } from "../../auth/index.js";
import type { PropertyKey } from "../types/website.types.js";

/** Who may read and change a property's website: anyone who can open it reads; owners and `cms` write. */
export class WebsiteAccess {
  static readonly WRITE_PERMISSION = "cms";

  static read(ctx: AuthContext, hid: string): PropertyKey {
    if (!ctx.canOpenProperty(hid)) throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    return { ndid: ctx.ndid, hid };
  }

  static write(ctx: AuthContext, hid: string): PropertyKey {
    const key = WebsiteAccess.read(ctx, hid);
    if (!ctx.isAdmin && !ctx.can(WebsiteAccess.WRITE_PERMISSION, hid)) {
      throw new ForbiddenError("You need Website (CMS) access to change the website", { code: "PERMISSION_DENIED" });
    }
    return key;
  }
}
