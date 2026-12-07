import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { GalleryController } from "../controllers/gallery.controller.js";
import type { RequestHandler } from "express";

import {
  AddImagesDto,
  EngineBannerDto,
  galleryViewSchema,
  HidQueryDto,
  photoLibrarySchema,
  PublicPhotosQueryDto,
  RemoveImageDto,
  ReorderDto,
} from "../dtos/gallery.dto.js";

const WRITE = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED", 404: "WEBSITE_NOT_FOUND" };

/** /api/v1/website/* (the hotel's website content, nexon's WebsiteData) */
export class WebsiteRoutes extends BaseRoutes {
  constructor(gallery: GalleryController, auth: AuthenticateMiddleware, publicLimit: RequestHandler) {
    // root prefix: the public route below sits beside /website/*
    super("/", { tag: "Website" });
    const signedIn = auth.require();

    this.get(
      "/website/gallery",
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
    this.get(
      "/website/photos",
      {
        summary: "Every photo of the property: website gallery, each room type's photos, engine banner",
        description:
          "One source for the Gallery page, the AI knowledge base's photo picker and the booking engine. Room photos are " +
          "managed in Rooms (/rooms) and only read here.",
        query: HidQueryDto,
        response: { schema: photoLibrarySchema },
        errors: { 403: "PROPERTY_ACCESS_DENIED", 404: "WEBSITE_NOT_FOUND" },
      },
      signedIn,
      gallery.library,
    );
    this.post(
      "/website/gallery/images",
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
      "/website/gallery/images",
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
      "/website/gallery/order",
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
      "/website/engine-banner",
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

    this.include(new PublicPhotoRoutes(gallery, publicLimit));
  }
}

/** /api/v1/public/property-photos: the booking link's and website's photos, no sign-in */
class PublicPhotoRoutes extends BaseRoutes {
  constructor(gallery: GalleryController, limit: RequestHandler) {
    super("/", { tag: "Website" });
    this.get(
      "/public/property-photos",
      {
        summary: "A property's photos for its booking engine and website (public)",
        description:
          "No sign-in: the same photos are public on the hotel's website. `id` = the account (ndid) and `hid` = the " +
          "property, as in the booking link. Gallery by category, each room type's photos, the engine banner. Cached 60 s.",
        query: PublicPhotosQueryDto,
        response: { schema: photoLibrarySchema },
      },
      limit,
      gallery.publicLibrary,
    );
  }
}

