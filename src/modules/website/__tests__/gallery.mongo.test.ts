import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose from "mongoose";

import { MediaUrls } from "../../../integrations/aws/media-urls.js";
import { AuthContext } from "../../auth/index.js";
import { WebsiteRepository } from "../repositories/website.repository.js";
import { GalleryService } from "../services/gallery.service.js";

// The gallery against a real MongoDB, on records shaped like nexon's WebsiteData:
//   TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test   (localhost only, throwaway database)
const URI = process.env.TEST_MONGO_URI;
const isLocal = (uri: string) => {
  try {
    return new URL(uri.replace(/^mongodb(\+srv)?:/, "http:")).host.split(",").every((h) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(h));
  } catch {
    return false;
  }
};
const skip = !URI ? "TEST_MONGO_URI not set" : !isLocal(URI) ? "TEST_MONGO_URI is not localhost" : false;

const NDID = "lake";
const HID = "11111111";
const S3 = "https://eazotel-clients-images.s3.ap-south-1.amazonaws.com/web/old.jpg";
const CF = "https://media.eazotel.com/web/old.jpg";
const ctx = (isAdmin: boolean, props: { hid: string; perms: string[] }[] = []) =>
  new AuthContext({ userId: "u1", ndid: NDID, email: "x@lake.test", role: "admin", isAdmin, perms: [], props, isStaff: false, actor: null, source: "legacy", sessionId: null } as never);
const owner = ctx(true);

describe("website gallery against MongoDB (nexon's WebsiteData)", { skip }, () => {
  const service = new GalleryService(new WebsiteRepository(), async () => "lakegroup", new MediaUrls("eazotel-clients-images", "ap-south-1", "https://media.eazotel.com"));
  const sites = () => mongoose.connection.collection("WebsiteData");
  let firstId: unknown;

  before(async () => {
    await mongoose.connect(URI!, { dbName: `website_test_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    await sites().deleteMany({});
    await mongoose.connection.collection("BookingEngineData").deleteMany({});
    const first = await sites().insertOne({
      Domain: "lakegroup",
      ndid: NDID,
      hotels: {
        [HID]: {
          Faq: [{ Question: "Q", Answer: "A" }],
          Gallery: [
            { Category: "Rooms", Images: [S3, "https://cf.bstatic.com/x.jpg"], Required: true },
            { Category: "Lobby", Images: [], Required: true },
          ],
        },
        "22222222": { Gallery: [{ Category: "Rooms", Images: ["https://media.eazotel.com/other.jpg"], Required: true }] },
      },
    });
    firstId = first.insertedId;
    // the same account's second record (live has 5 like this): nexon and the sites use the first
    await sites().insertOne({ Domain: "lakegroup", ndid: NDID, hotels: { [HID]: { Gallery: [{ Category: "Rooms", Images: ["https://second/x.jpg"], Required: true }] } } });
    await mongoose.connection.collection("BookingEngineData").insertOne({ ndid: NDID, hId: HID, Details: { BgImage: S3, HotelName: "Lake" } });
  });

  const firstDoc = async () => (await sites().findOne({ _id: firstId as never }))!;

  it("reads the first record by domain, with CloudFront links, and the engine banner", async () => {
    const view = await service.view(owner, HID);
    assert.deepEqual(view.categories[0], { name: "Rooms", images: [CF, "https://cf.bstatic.com/x.jpg"], required: true });
    assert.equal(view.engineBanner, CF);
  });

  it("adds photos to a category (skipping ones it has) and makes a new category in nexon's shape", async () => {
    await service.addImages(owner, HID, "Rooms", [CF, "https://media.eazotel.com/web/new.webp"]);
    await service.addImages(owner, HID, "Spa", ["https://media.eazotel.com/web/spa.webp"]);
    const doc = await firstDoc();
    assert.deepEqual(doc.hotels[HID].Gallery[0].Images, [S3, "https://cf.bstatic.com/x.jpg", "https://media.eazotel.com/web/new.webp"]);
    assert.deepEqual(doc.hotels[HID].Gallery[2], { Category: "Spa", Images: ["https://media.eazotel.com/web/spa.webp"], Required: false });
    // everything else stays: other sections, the other property, the second record
    assert.deepEqual(doc.hotels[HID].Faq, [{ Question: "Q", Answer: "A" }]);
    assert.deepEqual(doc.hotels["22222222"].Gallery[0].Images, ["https://media.eazotel.com/other.jpg"]);
    const second = await sites().findOne({ _id: { $ne: firstId as never } });
    assert.deepEqual(second!.hotels[HID].Gallery[0].Images, ["https://second/x.jpg"]);
  });

  it("removes a photo shown as CloudFront although it is stored as S3", async () => {
    await service.removeImage(owner, HID, "Rooms", CF);
    assert.deepEqual((await firstDoc()).hotels[HID].Gallery[0].Images, ["https://cf.bstatic.com/x.jpg"]);
    await assert.rejects(service.removeImage(owner, HID, "Rooms", CF), { code: "GALLERY_IMAGE_NOT_FOUND" });
  });

  it("puts photos in a new order (the same photos only)", async () => {
    await service.reorder(owner, HID, "Rooms", ["https://cf.bstatic.com/x.jpg", CF]);
    assert.deepEqual((await firstDoc()).hotels[HID].Gallery[0].Images, ["https://cf.bstatic.com/x.jpg", CF]);
    await assert.rejects(service.reorder(owner, HID, "Rooms", [CF]), { code: "GALLERY_ORDER_MISMATCH" });
  });

  it("sets the booking engine's banner, keeping the rest of the engine record", async () => {
    await service.setEngineBanner(owner, HID, "https://media.eazotel.com/web/new.webp");
    const engine = await mongoose.connection.collection("BookingEngineData").findOne({ ndid: NDID });
    assert.deepEqual(engine!.Details, { BgImage: "https://media.eazotel.com/web/new.webp", HotelName: "Lake" });
    await assert.rejects(service.setEngineBanner(owner, "22222222", CF), { code: "ENGINE_NOT_FOUND" });
  });

  it("changes need the owner or Website (CMS) access", async () => {
    await assert.rejects(service.addImages(ctx(false, [{ hid: HID, perms: ["enquiriesManagement"] }]), HID, "Rooms", [CF]), { code: "PERMISSION_DENIED" });
    await service.addImages(ctx(false, [{ hid: HID, perms: ["cms"] }]), HID, "Lobby", ["https://media.eazotel.com/web/l.webp"]);
  });
});
