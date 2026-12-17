import mongoose, { Types } from "mongoose";

import { LEAD_SOURCES } from "../../hotel-notifications/index.js";
import type { AccountStore, ProvisioningPlan, ProvisioningStepName } from "../types/accounts.types.js";

type Doc = Record<string, unknown>;

/** owners whose phone is empty in any of the ways nexon and gian leave it */
const NO_PHONE = [{ phone: { $exists: false } }, { phone: null }, { phone: "" }, { phone: "None" }];

/**
 * Every collection an account set-up touches, in nexon's and gian's shapes. Owns only
 * `account_provisioning`; the rest are shared, so writes $set named paths or insert new
 * documents, never replace one.
 */
export class AccountRepository implements AccountStore {
  private col(name: string) {
    return mongoose.connection.collection<Doc>(name);
  }

  async claim(plan: ProvisioningPlan): Promise<{ hid: string; domain: string; done: ProvisioningStepName[] }> {
    const now = new Date();
    const doc = await this.col("account_provisioning").findOneAndUpdate(
      { ndid: plan.ndid },
      {
        $setOnInsert: { ndid: plan.ndid, hid: plan.hid, domain: plan.domain, ownerEmail: plan.ownerEmail, steps: {}, createdAt: now },
        $set: { input: plan.input, updatedAt: now },
      },
      { upsert: true, returnDocument: "after" },
    );
    return {
      hid: String(doc?.hid ?? plan.hid),
      domain: String(doc?.domain ?? plan.domain),
      done: Object.keys((doc?.steps as Doc) ?? {}) as ProvisioningStepName[],
    };
  }

  async markDone(ndid: string, step: ProvisioningStepName, at: Date): Promise<void> {
    await this.col("account_provisioning").updateOne({ ndid }, { $set: { [`steps.${step}`]: at, updatedAt: at } });
  }

  async profile(ndid: string) {
    const doc = await this.col("Zucks_profile").findOne(
      { $or: [{ ndid }, { uId: ndid }] },
      { projection: { hotelName: 1, hotels: 1, domain: 1, subscriptionId: 1 } },
    );
    if (!doc) return null;
    return {
      hotelName: typeof doc.hotelName === "string" && doc.hotelName.trim() ? doc.hotelName : null,
      hids: Object.keys((doc.hotels as Doc) ?? {}),
      domain: typeof doc.domain === "string" ? doc.domain : null,
      subscriptionId: doc.subscriptionId ?? null,
    };
  }

  async hidInUse(hid: string): Promise<boolean> {
    return (await this.col("Zucks_profile").countDocuments({ [`hotels.${hid}`]: { $exists: true } }, { limit: 1 })) > 0;
  }

  async domainInUse(domain: string): Promise<boolean> {
    const [website, profile] = await Promise.all([
      this.col("WebsiteData").countDocuments({ Domain: domain }, { limit: 1 }),
      this.col("Zucks_profile").countDocuments({ domain }, { limit: 1 }),
    ]);
    return website + profile > 0;
  }

  async insertProfile(doc: Doc): Promise<void> {
    await this.col("Zucks_profile").insertOne(doc);
  }

  async fillBlankProfile(ndid: string, set: Doc): Promise<boolean> {
    const blank = { $or: [{ hotelName: null }, { hotelName: "" }, { hotelName: { $exists: false } }] };
    const result = await this.col("Zucks_profile").updateOne({ $and: [{ $or: [{ ndid }, { uId: ndid }] }, blank] }, { $set: set });
    return result.modifiedCount > 0;
  }

  async setProfile(ndid: string, set: Doc): Promise<void> {
    await this.col("Zucks_profile").updateOne({ $or: [{ ndid }, { uId: ndid }] }, { $set: set });
  }

  async hasWebsite(ndid: string): Promise<boolean> {
    return (await this.col("WebsiteData").countDocuments({ ndid }, { limit: 1 })) > 0;
  }

  async insertWebsite(doc: Doc): Promise<void> {
    await this.col("WebsiteData").insertOne(doc);
  }

  async websiteLocation(ndid: string, hid: string): Promise<Doc | null> {
    const doc = await this.col("WebsiteData").findOne({ ndid }, { projection: { [`hotels.${hid}`]: 1 } });
    const content = (doc?.hotels as Doc | undefined)?.[hid];
    return content && typeof content === "object" ? (content as Doc) : null;
  }

  async setWebsiteLocation(ndid: string, hid: string, content: Doc): Promise<void> {
    await this.col("WebsiteData").updateOne({ ndid }, { $set: { [`hotels.${hid}`]: content } });
  }

  async hasEngine(ndid: string, hid: string): Promise<boolean> {
    return (await this.col("BookingEngineData").countDocuments({ ndid, hId: hid }, { limit: 1 })) > 0;
  }

  async insertEngine(doc: Doc): Promise<void> {
    await this.col("BookingEngineData").insertOne(doc);
  }

  async engineDetails(ndid: string, hid: string): Promise<Doc | null> {
    const doc = await this.col("BookingEngineData").findOne({ ndid, hId: hid }, { projection: { Details: 1 } });
    return (doc?.Details as Doc | undefined) ?? null;
  }

  async hasOta(ndid: string, hid: string): Promise<boolean> {
    return (await this.col("OTADetails").countDocuments({ ndid, hId: hid }, { limit: 1 })) > 0;
  }

  async insertOta(doc: Doc): Promise<void> {
    await this.col("OTADetails").insertOne(doc);
  }

  async hasLinks(ndid: string): Promise<boolean> {
    return (await this.col("Zucks_hotellinks").countDocuments({ ndid }, { limit: 1 })) > 0;
  }

  async insertLinks(doc: { ndid: string; websiteLink: string; bookingEngineLink: string; dashboardLink: string }): Promise<void> {
    const last = await this.col("Zucks_hotellinks").find({ id: { $type: "number" } }).sort({ id: -1 }).limit(1).next();
    await this.col("Zucks_hotellinks").insertOne({ id: Number(last?.id ?? 0) + 1, ...doc });
  }

  async links(ndid: string) {
    const doc = await this.col("Zucks_hotellinks").findOne({ ndid });
    if (!doc) return null;
    return {
      websiteLink: typeof doc.websiteLink === "string" ? doc.websiteLink : null,
      bookingEngineLink: typeof doc.bookingEngineLink === "string" ? doc.bookingEngineLink : null,
    };
  }

  async hasOtpRecord(ndid: string): Promise<boolean> {
    return (await this.col("Zucks_otp_storage").countDocuments({ ndid }, { limit: 1 })) > 0;
  }

  async insertOtpRecord(ndid: string, otp: string): Promise<void> {
    await this.col("Zucks_otp_storage").insertOne({ ndid, otp });
  }

  async subscriptionId(ndid: string): Promise<unknown> {
    return (await this.col("subscriptions").findOne({ ndid }, { projection: { _id: 1 } }))?._id ?? null;
  }

  async activeAppIds(): Promise<unknown[]> {
    return (await this.col("apps").find({ isActive: true }, { projection: { _id: 1 } }).toArray()).map((app) => app._id);
  }

  async insertSubscription(doc: Doc): Promise<unknown> {
    // gian's mongoose model: ObjectId plan, an _id on every app entry, no __v
    const apps = (doc.apps as Doc[]).map((app) => ({ _id: new Types.ObjectId(), ...app }));
    const result = await this.col("subscriptions").insertOne({ ...doc, planId: new Types.ObjectId(String(doc.planId)), apps });
    return result.insertedId;
  }

  async markOnboarded(ndid: string): Promise<void> {
    await this.col("Zucks_users").updateMany({ ndid }, { $set: { onboarding: true } });
  }

  async fillOwnerPhone(ndid: string, email: string, phone: string): Promise<boolean> {
    const result = await this.col("Zucks_users").updateOne(
      { ndid, emailId: email, isAdmin: { $in: [true, "true", "True"] }, $or: NO_PHONE },
      { $set: { phone } },
    );
    return result.modifiedCount > 0;
  }

  async seedAlerts(ndid: string, hid: string, phone: string): Promise<void> {
    const config = Object.fromEntries(LEAD_SOURCES.map((source) => [source, { _id: new Types.ObjectId(), phone: [phone] }]));
    // only when the property has no alert settings: what the hotel saved always wins
    await this.col("hotelnotifications").updateOne({ ndid, hid }, { $setOnInsert: { ndid, hid, config } }, { upsert: true });
  }

  async recordOnboarding(doc: Doc): Promise<void> {
    await this.col("onboarding").insertOne(doc);
  }
}
