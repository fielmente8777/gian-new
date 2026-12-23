/** One property (location) of a client. */
export interface PropertyRecord {
  hid: string;
  name: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  pinCode: string | null;
}

/** A client: one hotel group (Zucks_profile), with all its properties. */
export interface ProfileRecord {
  /** the tenant id every account and record of this hotel group carries */
  ndid: string;
  hotelName: string | null;
  hotelDescription: string | null;
  hotelEmail: string | null;
  hotelPhone: string | null;
  marketingEmail: string | null;
  domain: string | null;
  currency: string | null;
  isVerified: boolean;
  /** As recorded on the profile; the subscriptions module will own this later. */
  plan: { name: string | null; activationDate: string | null; expiryDate: string | null } | null;
  onboardedAt: string | null;
  /** what kind of business it is (a business_categories code, e.g. "hotel", "travel_company"); null: not chosen */
  businessCategory: string | null;
  properties: PropertyRecord[];
}

export type EditableProfileField = "hotelName" | "hotelDescription" | "hotelEmail" | "hotelPhone" | "marketingEmail";
export type EditablePropertyField = "name" | "city" | "state" | "country" | "pinCode";

export interface ProfileChanges {
  profile: Partial<Record<EditableProfileField, string | null>>;
  /** keyed by hid */
  properties: Record<string, Partial<Record<EditablePropertyField, string | null>>>;
}

export interface ProfileSearch {
  limit: number;
  /** ndid of the last client already shown; returns the ones after it */
  after?: string;
  /** part of the hotel name, domain or hotel email, or an exact ndid */
  search?: string;
  /** Only these clients. Undefined means every client. */
  ndids?: string[];
  /** Never these clients (the ones in the admin console's trash). */
  excludeNdids?: string[];
  /** with `search`: these clients match too (e.g. their login email matched) */
  orNdids?: string[];
  /** only clients of this business category code; "none": no category chosen yet */
  businessCategory?: string;
}

export interface ProfilePage {
  items: ProfileRecord[];
  nextCursor: string | null;
}

/** What other modules may do with client profiles. */
export interface ProfilesPort {
  list(search: ProfileSearch): Promise<ProfilePage>;
  /** How many clients `list` would return over all its pages (no limit, no cursor). */
  count(search: Omit<ProfileSearch, "limit" | "after">): Promise<number>;
  findByNdid(ndid: string): Promise<ProfileRecord | null>;
  /** The client whose website is on this domain ("hotel.com", "www.hotel.com" or a full URL). */
  findByDomain(domain: string): Promise<ProfileRecord | null>;
  /** Writes only the fields given. Null when the client does not exist. */
  update(ndid: string, changes: ProfileChanges): Promise<ProfileRecord | null>;
  /** Sets (or with null, clears) the client's business category. Null when the client does not exist. */
  setBusinessCategory(ndid: string, code: string | null): Promise<ProfileRecord | null>;
  /** How many clients have each business category code ("none": not chosen). */
  countByBusinessCategory(): Promise<Record<string, number>>;
}

/**
 * A client's links (nexon's Zucks_hotellinks, one per ndid, written at onboarding). nexon stores
 * the text "None" for a link the plan does not include; here that is null.
 */
export interface HotelLinks {
  website: string | null;
  bookingEngine: string | null;
}

export interface HotelLinksPort {
  findByNdid(ndid: string): Promise<HotelLinks | null>;
}

/** Each property's logo (its website's footer logo), by hid. Properties without one are left out. */
export interface HotelLogosPort {
  findByNdid(ndid: string): Promise<Record<string, string>>;
}
