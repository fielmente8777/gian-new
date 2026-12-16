import type { AuthContext } from "../../auth/index.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { AccountNotSetUpError, AccountOwnerOnlyError } from "../errors/accounts.errors.js";
import type { AccountStore, NewPropertyInput, PropertyResult } from "../types/accounts.types.js";
import { newHid } from "./provisioning-steps.js";

/**
 * Add location: replaces nexon /multilocation/addlocations/dashboard. Like nexon, the new
 * location gets a copy of the first location's website content. Unlike nexon, it also gets
 * its own booking engine record (a copy of the first one's look, without gateway keys), so
 * its engine link works from the start.
 */
export class PropertiesService {
  constructor(
    private readonly store: AccountStore,
    private readonly logger: Logger,
  ) {}

  async add(ctx: AuthContext, input: NewPropertyInput): Promise<PropertyResult> {
    if (!ctx.isAdmin) throw new AccountOwnerOnlyError();
    const ndid = ctx.ndid;
    const profile = await this.store.profile(ndid);
    const first = profile?.hids[0];
    if (!profile?.hotelName || !first) throw new AccountNotSetUpError();

    const hid = await newHid(this.store);
    await this.store.setProfile(ndid, {
      [`hotels.${hid}`]: { local: input.name, city: input.city, state: input.state, country: input.country, pinCode: input.pinCode },
    });

    const website = await this.store.websiteLocation(ndid, first);
    if (website) await this.store.setWebsiteLocation(ndid, hid, website);

    const engine = await this.store.engineDetails(ndid, first);
    if (engine && !(await this.store.hasEngine(ndid, hid))) {
      await this.store.insertEngine({
        ndid,
        hId: hid,
        Details: { ...engine, HotelName: input.name, Gateway: { Type: "", SECRET_KEY: "", API_KEY: "" } },
      });
    }
    this.logger.info({ ndid, hid }, "location added");
    return { ndid, hid, name: input.name };
  }
}
