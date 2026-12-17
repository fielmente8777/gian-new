export interface PropertyKey {
  ndid: string;
  hid: string;
}

export interface GalleryCategory {
  name: string;
  /** photo links, in the order the website shows them */
  images: string[];
  /** nexon's `Required` flag (a category the website template always shows) */
  required: boolean;
}

export interface GalleryView {
  categories: GalleryCategory[];
  /** the booking engine's top banner photo (BookingEngineData.Details.BgImage), or null */
  engineBanner: string | null;
}

/** One room type's photos (from the rooms module). */
export interface RoomPhotoGroup {
  id: string;
  name: string;
  type: string;
  photos: string[];
}

/** Every photo of a property in one place: the website gallery, the rooms, the engine banner. */
export interface PhotoLibrary extends GalleryView {
  rooms: RoomPhotoGroup[];
}

/** The website record nexon and the live sites use for an account (first match by its domain). */
export interface SiteRef {
  id: unknown;
  hotel: Record<string, unknown> | null;
}

/** nexon's WebsiteData and BookingEngineData, as far as the website module uses them. */
export interface WebsiteStore {
  /** the record nexon reads: WebsiteData { Domain: <the profile's domain> }, first one; else by ndid */
  site(key: PropertyKey, domain: string | null): Promise<SiteRef | null>;
  /** adds photos to a category (made when missing) */
  addImages(site: SiteRef, hid: string, category: string, images: string[], exists: boolean): Promise<boolean>;
  removeImage(site: SiteRef, hid: string, category: string, image: string): Promise<boolean>;
  setImages(site: SiteRef, hid: string, category: string, images: string[]): Promise<boolean>;
  engineBanner(key: PropertyKey): Promise<string | null>;
  /** false when the property has no booking engine record */
  setEngineBanner(key: PropertyKey, image: string): Promise<boolean>;
  /**
   * Replaces a list section (hotels.<hid>.<stored>) only if it still equals `current` (null: the
   * field is missing). false = someone changed it meanwhile.
   */
  replaceList(site: SiteRef, hid: string, stored: string, current: unknown[] | null, next: unknown[]): Promise<boolean>;
  /** $set of named fields under hotels.<hid> (keys like "Footer.Phone" or "TermsConditions.0") */
  setFields(site: SiteRef, hid: string, fields: Record<string, unknown>): Promise<boolean>;
  /** nexon also keeps Footer and Links on the account's BookingEngineData (hotels.<hid>.Footer|Links) */
  mirrorToEngine(ndid: string, hid: string, fields: Record<string, unknown>): Promise<void>;
}

/** One item of a list section, in clean names, with the key used to edit or delete it. */
export type ContentItem = { key: string } & Record<string, unknown>;

export interface ContentList {
  section: string;
  /** the most items the section takes */
  max: number;
  items: ContentItem[];
}

export interface Policies {
  privacy: string;
  cancellation: string;
  terms: string;
}

export interface SocialLink {
  url: string;
  /** the site shows the icon (nexon's <Name>Required); null = never set */
  show: boolean | null;
}

export interface Profile {
  footer: Record<"address" | "city" | "phone" | "whatsapp" | "email" | "aboutText" | "newsletterText" | "logo", string>;
  social: Record<"facebook" | "instagram" | "twitter" | "youtube" | "linkedin" | "pinterest" | "tripadvisor" | "whatsapp" | "snapchat" | "reddit" | "tumblr", SocialLink>;
  reviews: Record<"google" | "tripadvisor" | "facebook" | "instagram" | "write", string>;
  tracking: Record<"tagManager" | "analytics" | "searchConsole" | "pixel" | "clarity" | "pagespeed", string>;
}

export interface ProfilePatch {
  footer?: Partial<Profile["footer"]>;
  social?: Partial<Record<keyof Profile["social"], { url?: string; show?: boolean }>>;
  reviews?: Partial<Profile["reviews"]>;
  tracking?: Partial<Profile["tracking"]>;
}

/** Everything the hotel's website shows, for its own site or a developer (public, read-only). */
export interface PublicContent {
  faq: Record<string, unknown>[];
  events: Record<string, unknown>[];
  blogs: Record<string, unknown>[];
  offers: Record<string, unknown>[];
  policies: Policies;
  profile: Profile;
}
