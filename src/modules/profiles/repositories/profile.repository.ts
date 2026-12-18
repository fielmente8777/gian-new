import mongoose, { type FilterQuery } from "mongoose";

import { ProfileModel, type ProfileDocument, type PropertyDocument } from "../models/profile.model.js";
import type {
  EditablePropertyField,
  ProfileChanges,
  ProfilePage,
  ProfileRecord,
  ProfileSearch,
  PropertyRecord,
} from "../types/profiles.types.js";

/** Where each property field lives inside `hotels.<hId>`. */
const PROPERTY_PATHS: Record<EditablePropertyField, string> = {
  name: "local",
  city: "city",
  state: "state",
  country: "country",
  pinCode: "pinCode",
};

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * All Zucks_profile queries. Writes $set named paths only, never a whole document, because
 * nexon and gian write the same documents. Lookups match `ndid` or `uId`, since older
 * profiles may carry only one of them.
 */
export class ProfileRepository {
  async list({ limit, after, ...search }: ProfileSearch): Promise<ProfilePage> {
    const conditions = ProfileRepository.conditions(search);
    if (after) conditions.push({ ndid: { $gt: after } });

    // ordered by ndid so the cursor is stable; one extra row says whether more exist
    const docs = await ProfileModel.find(conditions.length ? { $and: conditions } : {})
      .sort({ ndid: 1 })
      .limit(limit + 1)
      .lean<ProfileDocument[]>()
      .exec();
    const items = docs
      .slice(0, limit)
      .map((doc) => this.toRecord(doc))
      .filter((r) => r !== null);
    return { items, nextCursor: docs.length > limit ? (items.at(-1)?.ndid ?? null) : null };
  }

  async count(search: Omit<ProfileSearch, "limit" | "after">): Promise<number> {
    const conditions = ProfileRepository.conditions(search);
    return ProfileModel.countDocuments(conditions.length ? { $and: conditions } : {}).exec();
  }

  /** The filter `list` and `count` share. */
  private static conditions({
    search,
    ndids,
    excludeNdids,
    orNdids,
    businessCategory,
  }: Omit<ProfileSearch, "limit" | "after">): FilterQuery<ProfileDocument>[] {
    const conditions: FilterQuery<ProfileDocument>[] = [];
    if (businessCategory) {
      conditions.push(
        businessCategory === "none"
          ? { $or: [{ businessCategory: { $exists: false } }, { businessCategory: null }, { businessCategory: "" }] }
          : { businessCategory },
      );
    }
    if (ndids) conditions.push(ProfileRepository.byNdids(ndids));
    if (excludeNdids?.length) conditions.push({ ndid: { $nin: excludeNdids } });
    if (search) {
      // every word typed must appear (in any order) in the name, domain or hotel email:
      // "antilla villa" finds "Hotel Villa Antilla"
      const words = search.split(/\s+/).filter(Boolean).slice(0, 6);
      const eachWord = words.map((word) => {
        const pattern = new RegExp(escapeRegex(word), "i");
        return { $or: [{ hotelName: pattern }, { domain: pattern }, { hotelEmail: pattern }] };
      });
      conditions.push({
        $or: [
          ...(eachWord.length ? [{ $and: eachWord }] : []),
          { ndid: search },
          { uId: search },
          ...(orNdids?.length ? [{ ndid: { $in: orNdids } }] : []),
        ],
      });
    }
    return conditions;
  }

  async findByNdid(ndid: string): Promise<ProfileRecord | null> {
    const doc = await ProfileModel.findOne(ProfileRepository.byNdids([ndid]))
      .lean<ProfileDocument>()
      .exec();
    return doc ? this.toRecord(doc) : null;
  }

  async findByDomain(domain: string): Promise<ProfileRecord | null> {
    const bare = ProfileRepository.bareDomain(domain);
    if (!bare) return null;
    // profiles store the domain as typed at onboarding, with or without "www."
    const doc = await ProfileModel.findOne({ domain: { $in: [bare, `www.${bare}`] } })
      .lean<ProfileDocument>()
      .exec();
    return doc ? this.toRecord(doc) : null;
  }

  /** "https://www.Hotel.com/rooms" -> "hotel.com" */
  static bareDomain(domain: string): string {
    return domain
      .trim()
      .toLowerCase()
      .replace(/^[a-z]+:\/\//, "")
      .replace(/[/?#:].*$/, "")
      .replace(/^www\./, "");
  }

  async update(ndid: string, { profile, properties }: ProfileChanges): Promise<ProfileRecord | null> {
    const set: Record<string, string | null> = { ...profile };
    for (const [hid, fields] of Object.entries(properties)) {
      for (const [field, value] of Object.entries(fields)) {
        set[`hotels.${hid}.${PROPERTY_PATHS[field as EditablePropertyField]}`] = value ?? null;
      }
    }
    const doc = await ProfileModel.findOneAndUpdate(
      ProfileRepository.byNdids([ndid]),
      { $set: set },
      { returnDocument: "after" },
    )
      .lean<ProfileDocument>()
      .exec();
    // nexon's booking engine finds the profile by BookingEngineData.Details.HotelName, so a
    // renamed account renames its engine records too, or that lookup stops matching
    if (doc && typeof profile.hotelName === "string" && profile.hotelName) {
      await mongoose.connection
        .collection("BookingEngineData")
        .updateMany({ ndid: doc.ndid ?? ndid }, { $set: { "Details.HotelName": profile.hotelName } });
    }
    return doc ? this.toRecord(doc) : null;
  }

  async setBusinessCategory(ndid: string, code: string | null): Promise<ProfileRecord | null> {
    const doc = await ProfileModel.findOneAndUpdate(
      ProfileRepository.byNdids([ndid]),
      code ? { $set: { businessCategory: code } } : { $unset: { businessCategory: 1 } },
      { returnDocument: "after" },
    )
      .lean<ProfileDocument>()
      .exec();
    return doc ? this.toRecord(doc) : null;
  }

  async countByBusinessCategory(): Promise<Record<string, number>> {
    const rows = await ProfileModel.aggregate<{ _id: string | null; n: number }>([
      { $group: { _id: { $ifNull: ["$businessCategory", null] }, n: { $sum: 1 } } },
    ]).exec();
    const counts: Record<string, number> = {};
    for (const row of rows) {
      const code = typeof row._id === "string" && row._id ? row._id : "none";
      counts[code] = (counts[code] ?? 0) + row.n;
    }
    return counts;
  }

  private static byNdids(ndids: string[]): FilterQuery<ProfileDocument> {
    return { $or: [{ ndid: { $in: ndids } }, { uId: { $in: ndids } }] };
  }

  private toRecord(doc: ProfileDocument): ProfileRecord | null {
    const ndid = text(doc.ndid) ?? text(doc.uId);
    if (!ndid) return null;
    return {
      ndid,
      hotelName: text(doc.hotelName),
      hotelDescription: text(doc.hotelDescription),
      hotelEmail: text(doc.hotelEmail),
      hotelPhone: text(doc.hotelPhone),
      marketingEmail: text(doc.marketingEmail),
      domain: text(doc.domain),
      currency: text(doc.currency),
      isVerified: doc.isVerified === true,
      plan: doc.plan
        ? {
            name: text(doc.plan.name),
            activationDate: text(doc.plan.activationDate),
            expiryDate: text(doc.plan.expiryDate),
          }
        : null,
      onboardedAt: onboardedAt(doc.onBoardinDate),
      businessCategory: text(doc.businessCategory),
      properties: Object.entries(doc.hotels ?? {}).map(([hid, property]) => toProperty(hid, property ?? {})),
    };
  }
}

function toProperty(hid: string, property: PropertyDocument): PropertyRecord {
  return {
    hid,
    name: text(property.local) ?? text(property.location),
    city: text(property.city),
    state: text(property.state),
    country: text(property.country),
    pinCode: text(property.pinCode),
  };
}

/** Strings as they are; numbers (old phone and pin code values) as text; anything else is null. */
function text(value: unknown): string | null {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function onboardedAt(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return null;
}
