import { BadRequestError, ForbiddenError, NotFoundError } from "../../../shared/errors/http-errors.js";
import type { MediaUrls } from "../../../integrations/aws/media-urls.js";
import type { AuthContext } from "../../auth/index.js";
import type { GalleryCategory, GalleryView, PhotoLibrary, PropertyKey, RoomPhotoGroup, SiteRef, WebsiteStore } from "../types/website.types.js";

/** photos per gallery category (live: at most 13) */
export const MAX_CATEGORY_IMAGES = 30;
const WRITE_PERMISSION = "cms";

/**
 * The website gallery (WebsiteData.hotels.<hid>.Gallery) and the booking engine's top banner
 * (BookingEngineData.Details.BgImage): the same photos for the hotel's site and its engine.
 * Fixes over nexon's /cms/edit/Gallery/Images: links are CloudFront ones, a category can be
 * added, photos can be put in order, and a photo already in a category isn't added twice.
 */
export class GalleryService {
  constructor(
    private readonly store: WebsiteStore,
    private readonly domainOf: (ndid: string) => Promise<string | null>,
    private readonly mediaUrls?: MediaUrls,
    /** the property's room photos (rooms module), read-only */
    private readonly roomPhotos: (ndid: string, hid: string) => Promise<RoomPhotoGroup[]> = async () => [],
  ) {}

  /**
   * Every photo of the property in one answer: the website gallery by category, each room type's
   * photos, and the engine banner. The dashboard's Gallery page, the AI knowledge base's photo
   * picker and the booking engine all read photos from here (one source).
   */
  async library(ctx: AuthContext, hid: string): Promise<PhotoLibrary> {
    const key = GalleryService.read(ctx, hid);
    return this.libraryOf(key);
  }

  /**
   * The same for the public booking link and website (no sign-in): only photos, which are public
   * on the hotel's website anyway. A property without a website answers its rooms only.
   */
  async publicLibrary(ndid: string, hid: string): Promise<PhotoLibrary> {
    return this.libraryOf({ ndid, hid }, true);
  }

  private async libraryOf(key: PropertyKey, lenient = false): Promise<PhotoLibrary> {
    const [site, banner, rooms] = await Promise.all([
      this.store.site(key, await this.domainOf(key.ndid)),
      this.store.engineBanner(key),
      this.roomPhotos(key.ndid, key.hid),
    ]);
    if ((!site || !site.hotel) && !lenient && rooms.length === 0) throw GalleryService.notFound();
    const categories = site?.hotel ? GalleryService.categories(site) : [];
    return {
      categories: categories.map((c) => ({ ...c, images: c.images.map(this.cdn) })),
      engineBanner: banner ? this.cdn(banner) : null,
      rooms: rooms.map((r) => ({ ...r, photos: r.photos.map(this.cdn) })),
    };
  }

  private cdn = (link: string) => (this.mediaUrls ? this.mediaUrls.toPublic(link) : link);

  async view(ctx: AuthContext, hid: string): Promise<GalleryView> {
    const key = GalleryService.read(ctx, hid);
    const [site, banner] = await Promise.all([this.site(key), this.store.engineBanner(key)]);
    return { categories: GalleryService.categories(site).map((c) => ({ ...c, images: c.images.map(this.cdn) })), engineBanner: banner ? this.cdn(banner) : null };
  }

  async addImages(ctx: AuthContext, hid: string, category: string, images: string[]): Promise<GalleryView> {
    const key = GalleryService.write(ctx, hid);
    const site = await this.site(key);
    const current = GalleryService.categories(site).find((c) => c.name === category);
    const have = new Set((current?.images ?? []).map(this.cdn));
    const fresh = [...new Set(images.map(this.cdn))].filter((i) => !have.has(i));
    if ((current?.images.length ?? 0) + fresh.length > MAX_CATEGORY_IMAGES) {
      throw new BadRequestError(`A category can hold up to ${MAX_CATEGORY_IMAGES} photos`, { code: "GALLERY_FULL" });
    }
    if (fresh.length > 0 && !(await this.store.addImages(site, hid, category, fresh, Boolean(current)))) throw GalleryService.notFound();
    return this.view(ctx, hid);
  }

  async removeImage(ctx: AuthContext, hid: string, category: string, image: string): Promise<GalleryView> {
    const key = GalleryService.write(ctx, hid);
    const site = await this.site(key);
    const current = GalleryService.categories(site).find((c) => c.name === category);
    // the link as stored (an old S3 link shows as its CloudFront one)
    const stored = current?.images.find((i) => i === image || this.cdn(i) === image);
    if (!stored || !(await this.store.removeImage(site, hid, category, stored))) {
      throw new NotFoundError("This photo is not in that category any more", { code: "GALLERY_IMAGE_NOT_FOUND" });
    }
    return this.view(ctx, hid);
  }

  /** the category's photos in a new order (the same photos; CloudFront links) */
  async reorder(ctx: AuthContext, hid: string, category: string, images: string[]): Promise<GalleryView> {
    const key = GalleryService.write(ctx, hid);
    const site = await this.site(key);
    const current = GalleryService.categories(site).find((c) => c.name === category);
    if (!current) throw new NotFoundError("This category was not found", { code: "GALLERY_CATEGORY_NOT_FOUND" });
    const now = current.images.map(this.cdn);
    const next = images.map(this.cdn);
    if (now.length !== next.length || [...now].sort().join("\n") !== [...next].sort().join("\n")) {
      throw new BadRequestError("Send the same photos in their new order", { code: "GALLERY_ORDER_MISMATCH" });
    }
    if (!(await this.store.setImages(site, hid, category, next))) throw GalleryService.notFound();
    return this.view(ctx, hid);
  }

  /** the booking engine's top banner: one of the gallery photos (or any https photo of ours) */
  async setEngineBanner(ctx: AuthContext, hid: string, image: string): Promise<GalleryView> {
    const key = GalleryService.write(ctx, hid);
    if (!(await this.store.setEngineBanner(key, this.cdn(image)))) {
      throw new NotFoundError("This property has no booking engine yet", { code: "ENGINE_NOT_FOUND" });
    }
    return this.view(ctx, hid);
  }

  private async site(key: PropertyKey): Promise<SiteRef> {
    const site = await this.store.site(key, await this.domainOf(key.ndid));
    if (!site || !site.hotel) throw GalleryService.notFound();
    return site;
  }

  private static categories(site: SiteRef): GalleryCategory[] {
    const gallery = site.hotel?.Gallery;
    return (Array.isArray(gallery) ? gallery : [])
      .filter((c) => c && typeof c.Category === "string")
      .map((c) => ({
        name: c.Category as string,
        images: (Array.isArray(c.Images) ? c.Images : []).filter((i: unknown): i is string => typeof i === "string" && i.trim() !== ""),
        required: c.Required === true,
      }));
  }

  private static read(ctx: AuthContext, hid: string): PropertyKey {
    if (!ctx.canOpenProperty(hid)) throw new ForbiddenError("You don't have access to this property", { code: "PROPERTY_ACCESS_DENIED" });
    return { ndid: ctx.ndid, hid };
  }

  private static write(ctx: AuthContext, hid: string): PropertyKey {
    const key = GalleryService.read(ctx, hid);
    if (!ctx.isAdmin && !ctx.can(WRITE_PERMISSION, hid)) {
      throw new ForbiddenError("You need Website (CMS) access to change the website", { code: "PERMISSION_DENIED" });
    }
    return key;
  }

  private static notFound(): NotFoundError {
    return new NotFoundError("This property has no website yet", { code: "WEBSITE_NOT_FOUND" });
  }
}
