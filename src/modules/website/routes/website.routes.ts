import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { GalleryController } from "../controllers/gallery.controller.js";
import { AddImagesDto, EngineBannerDto, galleryViewSchema, HidQueryDto, RemoveImageDto, ReorderDto } from "../dtos/gallery.dto.js";

const WRITE = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED", 404: "WEBSITE_NOT_FOUND" };

/** /api/v1/website/* (the hotel's website content, nexon's WebsiteData) */
export class WebsiteRoutes extends BaseRoutes {
  constructor(gallery: GalleryController, auth: AuthenticateMiddleware) {
    super("/website", { tag: "Website" });
    const signedIn = auth.require();

    this.get(
      "/gallery",
      {
        summary: "The website gallery by category, and the booking engine's banner photo",
        description: "Links are CloudFront ones. Replaces reading Gallery from nexon /cms/get/navbar.",
        query: HidQueryDto,
        response: { schema: galleryViewSchema },
        errors: { 403: "PROPERTY_ACCESS_DENIED", 404: "WEBSITE_NOT_FOUND" },
      },
      signedIn,
      gallery.view,
    );
    this.post(
      "/gallery/images",
      {
        summary: "Add photos to a gallery category (a new category is made)",
        description: "Upload each photo first (POST /media/images). Photos already in the category are skipped. Replaces nexon /cms/edit/Gallery/Images (append).",
        body: AddImagesDto,
        response: { schema: galleryViewSchema },
        errors: { ...WRITE, 400: "GALLERY_FULL" },
      },
      signedIn,
      gallery.add,
    );
    this.delete(
      "/gallery/images",
      {
        summary: "Remove one photo from a gallery category",
        description: "Replaces nexon /cms/edit/Gallery/Images (remove).",
        body: RemoveImageDto,
        response: { schema: galleryViewSchema },
        errors: { ...WRITE, 404: "WEBSITE_NOT_FOUND | GALLERY_IMAGE_NOT_FOUND" },
      },
      signedIn,
      gallery.remove,
    );
    this.put(
      "/gallery/order",
      {
        summary: "Put a category's photos in a new order",
        body: ReorderDto,
        response: { schema: galleryViewSchema },
        errors: { ...WRITE, 400: "GALLERY_ORDER_MISMATCH" },
      },
      signedIn,
      gallery.reorder,
    );
    this.put(
      "/engine-banner",
      {
        summary: "Set the booking engine's top banner photo",
        description: "Usually one of the gallery photos, so the website and the engine match. Live engine: BookingEngineData.Details.BgImage.",
        body: EngineBannerDto,
        response: { schema: galleryViewSchema },
        errors: { ...WRITE, 404: "WEBSITE_NOT_FOUND | ENGINE_NOT_FOUND" },
      },
      signedIn,
      gallery.engineBanner,
    );
  }
}
