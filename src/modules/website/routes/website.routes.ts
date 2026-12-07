import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { ContentController } from "../controllers/content.controller.js";
import type { GalleryController } from "../controllers/gallery.controller.js";
import type { PublicContentController } from "../controllers/public-content.controller.js";
import type { RequestHandler } from "express";

import {
  contentListSchema,
  ItemBodyDto,
  ItemParamsDto,
  OrderBodyDto,
  PoliciesBodyDto,
  policiesSchema,
  ProfileBodyDto,
  profileSchema,
  publicContentSchema,
  SectionParamsDto,
} from "../dtos/content.dto.js";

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
  constructor(
    gallery: GalleryController,
    content: ContentController,
    publicContent: PublicContentController,
    auth: AuthenticateMiddleware,
    publicLimit: RequestHandler,
  ) {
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

    this.include(new ContentRoutes(content, signedIn));
    this.include(new PublicPhotoRoutes(gallery, publicContent, publicLimit));
  }
}

/** /api/v1/public/property-photos: the booking link's and website's photos, no sign-in */
class PublicPhotoRoutes extends BaseRoutes {
  constructor(gallery: GalleryController, publicContent: PublicContentController, limit: RequestHandler) {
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
    this.get(
      "/public/website-content",
      {
        summary: "A property's whole website content (public, for developers)",
        description:
          "No sign-in: everything the hotel's website shows, in one answer: photos (gallery by category, each room " +
          "type's photos, engine banner), FAQ, events, blog posts, offers, the three policies and the profile (contact " +
          "details, logo, social and review links, tracking codes). `id` = the account (ndid), `hid` = the property, as " +
          "in the booking link; both are shown in the dashboard under Settings → Developer API. Cached 60 s; 120 a minute per address.",
        query: PublicPhotosQueryDto,
        response: { schema: publicContentSchema },
      },
      limit,
      publicContent.all,
    );
  }
}


const CHANGED = { 409: "CONTENT_CHANGED" };

/** FAQ, events, blog posts, offers, policies and profile (nexon's WebsiteData shapes) */
class ContentRoutes extends BaseRoutes {
  constructor(content: ContentController, signedIn: RequestHandler) {
    super("/", { tag: "Website" });

    this.get(
      "/website/content/:section",
      {
        summary: "A list section of the website: faq, events, blogs or offers",
        description:
          "Clean names; each item has a `key` to edit, delete or order it (it changes when the item changes). Replaces " +
          "reading Faq/Events/Blogs/Offers from nexon /cms/get/navbar.",
        params: SectionParamsDto,
        query: HidQueryDto,
        response: { schema: contentListSchema },
        errors: { 403: "PROPERTY_ACCESS_DENIED", 404: "WEBSITE_NOT_FOUND" },
      },
      signedIn,
      content.list,
    );
    this.post(
      "/website/content/:section",
      {
        summary: "Add an item at the end of a list section",
        description: "Replaces nexon /cms/operation/Faq|Events|Blogs (append) and /cms/edit/offers.",
        params: SectionParamsDto,
        body: ItemBodyDto,
        response: { status: 201, schema: contentListSchema },
        errors: { ...WRITE, 400: "VALIDATION_FAILED | CONTENT_FULL", ...CHANGED },
      },
      signedIn,
      content.add,
    );
    // before /:key, which "order" isn't
    this.put(
      "/website/content/:section/order",
      {
        summary: "Put a list section's items in a new order (every key once)",
        params: SectionParamsDto,
        body: OrderBodyDto,
        response: { schema: contentListSchema },
        errors: { ...WRITE, 400: "CONTENT_ORDER_MISMATCH", ...CHANGED },
      },
      signedIn,
      content.reorder,
    );
    this.put(
      "/website/content/:section/:key",
      {
        summary: "Edit one item (fields the dashboard doesn't know are kept)",
        description: "Replaces nexon /cms/edit/Faq|Events|Blogs. 409 when the item was changed or deleted meanwhile.",
        params: ItemParamsDto,
        body: ItemBodyDto,
        response: { schema: contentListSchema },
        errors: { ...WRITE, 400: "VALIDATION_FAILED", ...CHANGED },
      },
      signedIn,
      content.update,
    );
    this.delete(
      "/website/content/:section/:key",
      {
        summary: "Delete one item",
        description: "Replaces nexon /cms/operation/* (remove/pop). 409 when the item was changed or deleted meanwhile.",
        params: ItemParamsDto,
        query: HidQueryDto,
        response: { schema: contentListSchema },
        errors: { ...WRITE, ...CHANGED },
      },
      signedIn,
      content.remove,
    );

    this.get(
      "/website/policies",
      {
        summary: "The privacy, cancellation and terms texts (HTML)",
        query: HidQueryDto,
        response: { schema: policiesSchema },
        errors: { 403: "PROPERTY_ACCESS_DENIED", 404: "WEBSITE_NOT_FOUND" },
      },
      signedIn,
      content.policies,
    );
    this.patch(
      "/website/policies",
      {
        summary: "Change one or more policy texts (the others stay)",
        description: "Replaces nexon /cms/edit/termsandconditions, which needed all three every time.",
        body: PoliciesBodyDto,
        response: { schema: policiesSchema },
        errors: WRITE,
      },
      signedIn,
      content.updatePolicies,
    );

    this.get(
      "/website/profile",
      {
        summary: "Footer contact details, social links, review links and tracking codes",
        query: HidQueryDto,
        response: { schema: profileSchema },
        errors: { 403: "PROPERTY_ACCESS_DENIED", 404: "WEBSITE_NOT_FOUND" },
      },
      signedIn,
      content.profile,
    );
    this.patch(
      "/website/profile",
      {
        summary: "Change profile fields (only the ones sent)",
        description:
          "Replaces nexon /cms/edit/footer, /cms/edit/sociallinks(/status) and /cms/post/reviewsection. Footer and social " +
          "links are also kept on the booking engine records, as nexon did.",
        body: ProfileBodyDto,
        response: { schema: profileSchema },
        errors: { ...WRITE, 400: "VALIDATION_FAILED" },
      },
      signedIn,
      content.updateProfile,
    );
  }
}
