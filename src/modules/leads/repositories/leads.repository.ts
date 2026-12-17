import mongoose, { Types } from "mongoose";

import type { Doc, LeadsProfile, LeadsStore } from "../types/leads.types.js";

const objectIds = (ids: string[]) => ids.filter((id) => Types.ObjectId.isValid(id) && /^[a-f0-9]{24}$/i.test(id)).map((id) => new Types.ObjectId(id));

/** _id as text, as nexon answered (json can't carry an ObjectId) */
const plain = (doc: Doc): Doc => ({ ...doc, _id: String(doc._id) });

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

/**
 * nexon's lead collections, in nexon's shapes. All are shared with nexon and gian: writes insert
 * new documents or $set named fields, scoped by the account's ndid.
 */
export class LeadsRepository implements LeadsStore {
  private col(name: string) {
    return mongoose.connection.collection<Doc>(name);
  }

  private static profileOf(doc: Doc | null): LeadsProfile | null {
    if (!doc) return null;
    const ndid = text(doc.uId) ?? text(doc.ndid);
    if (!ndid) return null;
    const hotels = doc.hotels && typeof doc.hotels === "object" ? Object.keys(doc.hotels as Doc) : [];
    return {
      ndid,
      domain: text(doc.domain),
      hotelName: text(doc.hotelName),
      hotelEmail: text(doc.hotelEmail),
      hotelPhone: text(doc.hotelPhone),
      hids: hotels,
    };
  }

  async profile(ndid: string): Promise<LeadsProfile | null> {
    const projection = { uId: 1, ndid: 1, domain: 1, hotelName: 1, hotelEmail: 1, hotelPhone: 1, hotels: 1 };
    return LeadsRepository.profileOf(
      (await this.col("Zucks_profile").findOne({ ndid }, { projection })) ?? (await this.col("Zucks_profile").findOne({ uId: ndid }, { projection })),
    );
  }

  async profileByDomain(domain: string): Promise<LeadsProfile | null> {
    return LeadsRepository.profileOf(
      await this.col("Zucks_profile").findOne({ domain }, { projection: { uId: 1, ndid: 1, domain: 1, hotelName: 1, hotelEmail: 1, hotelPhone: 1, hotels: 1 } }),
    );
  }

  async enquiries(ndid: string, hid: string, limit: number): Promise<Doc[]> {
    const docs = await this.col("ContactUs")
      .find({ ndid, hId: hid }, { projection: { chats: 0, request_metadata: 0 } })
      .sort({ _id: -1 })
      .limit(limit)
      .toArray();
    return docs.map(plain);
  }

  async insertEnquiry(doc: Doc): Promise<string> {
    return String((await this.col("ContactUs").insertOne({ ...doc })).insertedId);
  }

  async enquiryExists(ndid: string, who: { phone: string | null; email: string | null }): Promise<boolean> {
    const same: Doc[] = [];
    if (who.phone) same.push({ Contact: who.phone });
    if (who.email) same.push({ Email: who.email });
    if (!same.length) return false;
    return (await this.col("ContactUs").countDocuments({ ndid, $or: same }, { limit: 1 })) > 0;
  }

  async googleLeadLink(leadKey: string): Promise<{ ndid: string; hid: string | null } | null> {
    const link = await this.col("google_ads_links").findOne({ leadKey }, { projection: { ndid: 1, hid: 1 } });
    const ndid = text(link?.ndid);
    return ndid ? { ndid, hid: text(link?.hid) } : null;
  }

  async enquiryHids(ndid: string, ids: string[]): Promise<{ id: string; hid: string | null }[]> {
    const docs = await this.col("ContactUs").find({ ndid, _id: { $in: objectIds(ids) } }, { projection: { hId: 1 } }).toArray();
    return docs.map((doc) => ({ id: String(doc._id), hid: text(doc.hId) }));
  }

  async deleteEnquiries(ndid: string, ids: string[]): Promise<number> {
    return (await this.col("ContactUs").deleteMany({ ndid, _id: { $in: objectIds(ids) } })).deletedCount;
  }

  async enquiryByGuestId(guestId: string): Promise<Doc | null> {
    return this.col("ContactUs").findOne({ guest_id: guestId }, { projection: { chats: 0, request_metadata: 0 } });
  }

  async updateEnquiryByGuestId(guestId: string, set: Doc): Promise<boolean> {
    return (await this.col("ContactUs").updateOne({ guest_id: guestId }, { $set: set })).matchedCount === 1;
  }

  async updateContactByGuestId(guestId: string, set: Doc): Promise<void> {
    await this.col("Contact").updateOne({ guest_id: guestId }, { $set: set });
  }

  async insertContact(doc: Doc): Promise<string> {
    return String((await this.col("Contact").insertOne({ ...doc })).insertedId);
  }

  async updateContact(ndid: string, id: string, set: Doc): Promise<boolean> {
    const [_id] = objectIds([id]);
    if (!_id) return false;
    return (await this.col("Contact").updateOne({ _id, ndid }, { $set: set })).matchedCount === 1;
  }

  async deleteContact(ndid: string, id: string): Promise<boolean> {
    const [_id] = objectIds([id]);
    if (!_id) return false;
    return (await this.col("Contact").deleteOne({ _id, ndid })).deletedCount === 1;
  }

  async leadForms(ndid: string, hid: string): Promise<Doc[]> {
    // nexon answered without _id
    return this.col("LeadGenForm").find({ ndid, hId: hid }, { projection: { _id: 0 } }).toArray();
  }

  async leadForm(ndid: string, formId: string): Promise<Doc | null> {
    return this.col("LeadGenForm").findOne({ ndid, form_id: formId }, { projection: { _id: 0 } });
  }

  async insertLeadForm(doc: Doc): Promise<void> {
    await this.col("LeadGenForm").insertOne({ ...doc });
  }

  async updateLeadForm(ndid: string, formId: string, set: Doc): Promise<boolean> {
    return (await this.col("LeadGenForm").updateOne({ ndid, form_id: formId }, { $set: set })).matchedCount === 1;
  }

  async deleteLeadForm(ndid: string, formId: string): Promise<boolean> {
    return (await this.col("LeadGenForm").deleteOne({ ndid, form_id: formId })).deletedCount === 1;
  }

  async fieldTypes(): Promise<unknown[]> {
    const doc = await this.col("GlobalFormFields").findOne({});
    return Array.isArray(doc?.form_fields) ? (doc.form_fields as unknown[]) : [];
  }

  async eazbot(ndid: string, hid: string): Promise<Doc | null> {
    return this.col("Eazbot").findOne({ ndid, hid }, { projection: { _id: 0 } });
  }

  async insertEazbot(doc: Doc): Promise<void> {
    await this.col("Eazbot").insertOne({ ...doc });
  }

  async updateEazbot(ndid: string, hid: string, set: Doc): Promise<boolean> {
    return (await this.col("Eazbot").updateOne({ ndid, hid }, { $set: set })).matchedCount === 1;
  }

  async applications(ndid: string): Promise<Doc[]> {
    return (await this.col("Careers").find({ ndid }).sort({ _id: -1 }).toArray()).map(plain);
  }

  async applicationExists(ndid: string, who: { email: string | null; phone: string | null; jobTitle: string }): Promise<boolean> {
    const same: Doc[] = [];
    if (who.email) same.push({ email: who.email });
    if (who.phone) same.push({ contact: who.phone });
    if (!same.length) return false;
    return (await this.col("Careers").countDocuments({ ndid, jobtitle: who.jobTitle, $or: same }, { limit: 1 })) > 0;
  }

  async insertApplication(doc: Doc): Promise<string> {
    return String((await this.col("Careers").insertOne({ ...doc })).insertedId);
  }
}
