import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, beforeEach, describe, it } from "node:test";

import mongoose from "mongoose";

import { MediaUrls } from "../../../integrations/aws/media-urls.js";
import { AuthContext } from "../../auth/index.js";
import { WebsiteRepository } from "../repositories/website.repository.js";
import { ContentService } from "../services/content.service.js";

// FAQ, events, blogs, offers, policies and profile against a real MongoDB, on records shaped like
// live WebsiteData:  TEST_MONGO_URI="mongodb://127.0.0.1:27098" npm test   (localhost only)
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
const S3 = "https://eazotel-clients-images.s3.ap-south-1.amazonaws.com/web/e.jpg";
const CF = "https://media.eazotel.com/web/e.jpg";
const ctx = (isAdmin: boolean, props: { hid: string; perms: string[] }[] = []) =>
  new AuthContext({ userId: "u1", ndid: NDID, email: "x@lake.test", role: "admin", isAdmin, perms: [], props, isStaff: false, actor: null, source: "legacy", sessionId: null } as never);
const owner = ctx(true);

describe("website content against MongoDB (nexon's WebsiteData)", { skip }, () => {
  const service = new ContentService(
    new WebsiteRepository(),
    async () => "lakegroup",
    new MediaUrls("eazotel-clients-images", "ap-south-1", "https://media.eazotel.com"),
    () => new Date("2026-12-07T10:00:00Z"),
  );
  const sites = () => mongoose.connection.collection("WebsiteData");
  const engines = () => mongoose.connection.collection("BookingEngineData");
  let firstId: unknown;

  before(async () => {
    await mongoose.connect(URI!, { dbName: `content_test_${randomUUID().slice(0, 8)}`, serverSelectionTimeoutMS: 5000 });
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  beforeEach(async () => {
    await sites().deleteMany({});
    await engines().deleteMany({});
    const first = await sites().insertOne({
      Domain: "lakegroup",
      ndid: NDID,
      hotels: {
        [HID]: {
          Faq: [
            { Question: "Check-in?", Answer: "2 pm" },
            { Question: "Pets?", Answer: "No" },
          ],
          Events: [{ Heading: "Gala", Text: "Dinner", Image: S3 }],
          Blogs: [{ Heading: "Hello", Text: "<p>Hi</p>", Image: S3, date: "2025-01-02" }],
          TermsConditions: [{ Privacy: "<p>P</p>" }, { Cancellation: "<p>C</p>" }, { TermsServices: "<p>T</p>" }],
          Footer: { Address: "Lake road", Phone: "1", WhatsApp: null, NewsLetterText: "", City: "Nainital", Email: "a@lake.test", AboutText: "", Logo: S3 },
          Links: { Facebook: "https://fb.com/lake", FacebookRequired: true, Tripadvisor: "", TripadvisorRequired: false, Tripadvisors: "" },
          Reviews: { Google: "", Tripadvisors: "", Instagram: "", Facebook: "", Write: "", Clarity: "c1", Analytics: "", Console: "", Pagespeed: "", Pixel: "", TagManager: "" },
          Gallery: [{ Category: "Rooms", Images: [S3], Required: true }],
        },
        "22222222": { Faq: [{ Question: "Other", Answer: "x" }] },
      },
    });
    firstId = first.insertedId;
    await sites().insertOne({ Domain: "lakegroup", ndid: NDID, hotels: { [HID]: { Faq: [{ Question: "second record", Answer: "x" }] } } });
    await engines().insertOne({ ndid: NDID, hId: HID, Details: { BgImage: S3 } });
  });

  const hotel = async () => (await sites().findOne({ _id: firstId as never }))!.hotels[HID];

  it("lists FAQ with keys, and adds, edits, orders and deletes in nexon's shape", async () => {
    const list = await service.list(owner, HID, "faq");
    assert.deepEqual(list.items.map((i) => i.question), ["Check-in?", "Pets?"]);
    const added = await service.add(owner, HID, "faq", { question: " Parking? ", answer: "Free" });
    assert.deepEqual((await hotel()).Faq[2], { Question: "Parking?", Answer: "Free" });

    const pets = added.items[1]!;
    await service.update(owner, HID, "faq", pets.key, { question: "Pets allowed?", answer: "Small dogs" });
    assert.deepEqual((await hotel()).Faq[1], { Question: "Pets allowed?", Answer: "Small dogs" });
    // the old key is stale now: an edit or delete by it is refused, not applied to another item
    await assert.rejects(service.remove(owner, HID, "faq", pets.key), { code: "CONTENT_CHANGED" });

    const now = await service.list(owner, HID, "faq");
    await service.reorder(owner, HID, "faq", [now.items[2]!.key, now.items[0]!.key, now.items[1]!.key]);
    assert.deepEqual((await hotel()).Faq.map((f: { Question: string }) => f.Question), ["Parking?", "Check-in?", "Pets allowed?"]);
    await assert.rejects(service.reorder(owner, HID, "faq", [now.items[0]!.key]), { code: "CONTENT_ORDER_MISMATCH" });

    const after = await service.list(owner, HID, "faq");
    await service.remove(owner, HID, "faq", after.items[0]!.key);
    assert.deepEqual((await hotel()).Faq.map((f: { Question: string }) => f.Question), ["Check-in?", "Pets allowed?"]);

    // other property, second record and other sections untouched
    const doc = (await sites().findOne({ _id: firstId as never }))!;
    assert.deepEqual(doc.hotels["22222222"].Faq, [{ Question: "Other", Answer: "x" }]);
    assert.equal(doc.hotels[HID].Gallery[0].Images[0], S3);
    const second = await sites().findOne({ _id: { $ne: firstId as never } });
    assert.equal(second!.hotels[HID].Faq[0].Question, "second record");
  });

  it("refuses a write when the list changed after it was read (no lost edits)", async () => {
    const repo = new WebsiteRepository();
    const site = (await repo.site({ ndid: NDID, hid: HID }, "lakegroup"))!;
    await service.add(owner, HID, "faq", { question: "New", answer: "x" });
    assert.equal(await repo.replaceList(site, HID, "Faq", site.hotel!.Faq as unknown[], []), false);
    assert.equal((await hotel()).Faq.length, 3);
  });

  it("events: CloudFront photo, edit keeps date fields, validation", async () => {
    const list = await service.list(owner, HID, "events");
    assert.equal(list.items[0]!.image, CF);
    await service.update(owner, HID, "events", list.items[0]!.key, { title: "Gala night", text: "Dinner", image: S3, date: "2026-12-31", time: "20:00", location: "Lawn" });
    assert.deepEqual((await hotel()).Events[0], { Heading: "Gala night", Text: "Dinner", Image: CF, Date: "2026-12-31", Time: "20:00", Location: "Lawn", BookingUrl: "" });
    await assert.rejects(service.add(owner, HID, "events", { title: "", date: "31/12" }), { code: "VALIDATION_FAILED" });
    await assert.rejects(service.add(owner, HID, "events", { title: "X", image: "http://insecure/x.jpg" }), { code: "VALIDATION_FAILED" });
  });

  it("blogs: slug and dates written like nexon, old fields kept on edit", async () => {
    await service.add(owner, HID, "blogs", { title: "Monsoon in the Hills!", text: "<p>Rain</p>" });
    const stored = (await hotel()).Blogs[1];
    assert.deepEqual(stored, { Heading: "Monsoon in the Hills!", Text: "<p>Rain</p>", Image: "", Slug: "monsoon-in-the-hills", date: "2026-12-07", created_at: "2026-12-07T10:00:00.000Z" });
    const list = await service.list(owner, HID, "blogs");
    assert.equal(list.items[0]!.slug, "hello");
    await service.update(owner, HID, "blogs", list.items[0]!.key, { title: "Hello again", text: "<p>Hi</p>", image: CF });
    assert.equal((await hotel()).Blogs[0].date, "2025-01-02");
  });

  it("offers: made when missing, in nexon's field names", async () => {
    await service.add(owner, HID, "offers", { name: "Monsoon", validTill: "2027-01-31", inclusions: ["Breakfast"], image: CF });
    assert.deepEqual((await hotel()).Offers, [{ name: "Monsoon", hotel: "", description: "", image: CF, valid: "2027-01-31", inclusion: ["Breakfast"], details: "" }]);
    const list = await service.list(owner, HID, "offers");
    await service.remove(owner, HID, "offers", list.items[0]!.key);
    assert.deepEqual((await hotel()).Offers, []);
  });

  it("policies: one text changed, the others kept, nexon's [{Privacy},{Cancellation},{TermsServices}]", async () => {
    assert.deepEqual(await service.policies(owner, HID), { privacy: "<p>P</p>", cancellation: "<p>C</p>", terms: "<p>T</p>" });
    await service.updatePolicies(owner, HID, { cancellation: "<p>48 h</p>" });
    assert.deepEqual((await hotel()).TermsConditions, [{ Privacy: "<p>P</p>" }, { Cancellation: "<p>48 h</p>" }, { TermsServices: "<p>T</p>" }]);
    // a property without them gets all three
    await sites().updateOne({ _id: firstId as never }, { $unset: { [`hotels.${HID}.TermsConditions`]: 1 } });
    await service.updatePolicies(owner, HID, { privacy: "<p>New</p>" });
    assert.deepEqual((await hotel()).TermsConditions, [{ Privacy: "<p>New</p>" }, { Cancellation: "" }, { TermsServices: "" }]);
  });

  it("profile: only the fields sent change; footer and links mirrored to the engine record", async () => {
    const before = await service.profile(owner, HID);
    assert.equal(before.footer.logo, CF);
    assert.equal(before.footer.whatsapp, "");
    assert.deepEqual(before.social.facebook, { url: "https://fb.com/lake", show: true });
    assert.equal(before.tracking.clarity, "c1");

    const after = await service.updateProfile(owner, HID, {
      footer: { phone: "+91 99999", email: "" },
      social: { instagram: { url: "https://instagram.com/lake", show: true }, tripadvisor: { url: "https://tripadvisor.com/lake" } },
      tracking: { analytics: "G-ABC" },
      reviews: { google: "https://g.page/lake" },
    });
    const h = await hotel();
    assert.deepEqual(h.Footer, { Address: "Lake road", Phone: "+91 99999", WhatsApp: null, NewsLetterText: "", City: "Nainital", Email: "", AboutText: "", Logo: S3 });
    assert.equal(h.Links.Instagram, "https://instagram.com/lake");
    assert.equal(h.Links.InstagramRequired, true);
    assert.equal(h.Links.Tripadvisors, "https://tripadvisor.com/lake");
    assert.equal(h.Links.Tripadvisor, "https://tripadvisor.com/lake");
    assert.equal(h.Links.Facebook, "https://fb.com/lake");
    assert.equal(h.Reviews.Analytics, "G-ABC");
    assert.equal(h.Reviews.Google, "https://g.page/lake");
    assert.equal(h.Reviews.Clarity, "c1");
    assert.equal(after.footer.phone, "+91 99999");

    const engine = (await engines().findOne({ ndid: NDID }))!;
    assert.equal(engine.hotels[HID].Footer.Phone, "+91 99999");
    assert.equal(engine.hotels[HID].Links.Instagram, "https://instagram.com/lake");
    assert.equal(engine.Details.BgImage, S3);
  });

  it("profile on a property with no footer yet writes nexon's whole footer", async () => {
    await sites().updateOne({ _id: firstId as never }, { $set: { [`hotels.${HID}.Footer`]: null } });
    await service.updateProfile(owner, HID, { footer: { city: "Bhimtal" } });
    assert.deepEqual((await hotel()).Footer, { Address: "", City: "Bhimtal", Phone: "", WhatsApp: "", Email: "", AboutText: "", NewsLetterText: "", Logo: "" });
  });

  it("changes need the owner or Website (CMS) access; reading needs the property", async () => {
    const staff = ctx(false, [{ hid: HID, perms: ["enquiriesManagement"] }]);
    await service.list(staff, HID, "faq");
    await assert.rejects(service.add(staff, HID, "faq", { question: "q", answer: "a" }), { code: "PERMISSION_DENIED" });
    await assert.rejects(service.updateProfile(staff, HID, { footer: { city: "x" } }), { code: "PERMISSION_DENIED" });
    await service.add(ctx(false, [{ hid: HID, perms: ["cms"] }]), HID, "faq", { question: "q", answer: "a" });
    await assert.rejects(service.list(ctx(false, [{ hid: "999", perms: ["cms"] }]), HID, "faq"), { code: "PROPERTY_ACCESS_DENIED" });
    await assert.rejects(service.list(owner, "33333333", "faq"), { code: "WEBSITE_NOT_FOUND" });
  });
});
