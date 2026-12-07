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
}
