import type { AuthContext } from "../../auth/index.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { AccountsConfig } from "../config/accounts.config.js";
import { AccountNotSetUpError, AccountOwnerOnlyError } from "../errors/accounts.errors.js";
import type { AccountStore, NewPropertyInput, PropertyResult } from "../types/accounts.types.js";
import { engineLink, mapsEmbedUrl, newHid } from "./provisioning-steps.js";

/**
 * Add location: replaces nexon /multilocation/addlocations/dashboard. Like nexon, the new
 * location gets a copy of the first location's website content. Unlike nexon, it also gets
 * its own booking engine record (a copy of the first one's look, without gateway keys), so
 * its engine link works from the start. The copies show the new location's own phone, email,
 * city, address and map, so guests of the new hotel never reach the first one by mistake.
 */
export class PropertiesService {
  constructor(
    private readonly store: AccountStore,
    private readonly config: AccountsConfig,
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
      [`hotels.${hid}`]: {
        local: input.name,
        city: input.city,
        state: input.state,
        country: input.country,
        pinCode: input.pinCode,
        ...(input.phone && { phone: input.phone }),
        ...(input.email && { email: input.email }),
        ...(input.category && { category: input.category }),
        ...(input.address && { address: input.address }),
      },
    });

    const website = await this.store.websiteLocation(ndid, first);
    if (website) {
      const copy = this.ownDetails(website, input);
      // the "Book now" button opened the first location's booking engine
      if (copy.Engine === engineLink(this.config, ndid, first)) copy.Engine = engineLink(this.config, ndid, hid);
      await this.store.setWebsiteLocation(ndid, hid, copy);
    }

    const engine = await this.store.engineDetails(ndid, first);
    if (engine && !(await this.store.hasEngine(ndid, hid))) {
      await this.store.insertEngine({
        ndid,
        hId: hid,
        Details: { ...this.ownDetails(engine, input), HotelName: input.name, Gateway: { Type: "", SECRET_KEY: "", API_KEY: "" } },
      });
    }
    this.logger.info({ ndid, hid }, "location added");
    return { ndid, hid, name: input.name };
  }

  /** A copy of the first location's content with the new one's place and contact details. */
  private ownDetails(content: Record<string, unknown>, input: NewPropertyInput): Record<string, unknown> {
    const footer = content.Footer && typeof content.Footer === "object" ? content.Footer : {};
    return {
      ...content,
      Footer: {
        ...footer,
        Address: input.address || [input.name, input.city, input.state, input.country].filter(Boolean).join(", "),
        City: input.city,
        ...(input.phone && { Phone: input.phone, WhatsApp: input.phone }),
        ...(input.email && { Email: input.email }),
      },
      // no key set: a map that can't load is worse than none
      Location: this.config.ACCOUNTS_GOOGLE_MAPS_EMBED_KEY
        ? mapsEmbedUrl(this.config, [input.name, input.city, input.state, input.country])
        : "",
    };
  }
}
