import type { PartnerInput } from "../types/trade-directory.types.js";

/** what a column can be (the import AI and the console use the same names) */
export const COLUMN_FIELDS = [
  "company", "person", "designation", "phones", "otherPhones", "emails", "otherEmails", "city", "state",
  "pincode", "locality", "address", "segment", "niche", "grade", "website", "instagram", "leadSource",
  "notes", "rating", "reviews", "ref",
] as const;
export type Field = (typeof COLUMN_FIELDS)[number];
/** a column mapping: one entry per header, a field or "ignore" */
export type ColumnPlan = (Field | "ignore")[];

/**
 * Header names seen in the real sheets (typos included), compared after removing everything
 * but letters and digits: "Travel Comapany's " → "travelcomapanys".
 */
const ALIASES: Record<string, Field> = {
  id: "ref",
  ref: "ref",
  companyagency: "company",
  company: "company",
  companyname: "company",
  agency: "company",
  agencyname: "company",
  travelagency: "company",
  travelcompany: "company",
  travelcomapanys: "company",
  travelcomapany: "company",
  travelcompanys: "company",
  emcname: "company",
  firm: "company",
  firmname: "company",
  business: "company",
  businessname: "company",
  organisation: "company",
  organization: "company",
  // restaurant sheets (Zomato exports, POS outlet lists)
  outletname: "company",
  outlet: "company",
  restaurant: "company",
  restaurantname: "company",
  brand: "company",
  brandname: "company",
  accountname: "person",
  ownername: "person",
  proprietor: "person",
  contactperson: "person",
  personname: "person",
  contactname: "person",
  person: "person",
  owner: "person",
  designation: "designation",
  destignation: "designation",
  title: "designation",
  role: "designation",
  position: "designation",
  mobilephone: "phones",
  mobile: "phones",
  mobileno: "phones",
  mobilenumber: "phones",
  phone: "phones",
  phoneno: "phones",
  phonenumber: "phones",
  number: "phones",
  contactnumber: "phones",
  contactno: "phones",
  contact: "phones",
  whatsapp: "phones",
  whatsappnumber: "phones",
  otherphones: "otherPhones",
  alternatephone: "otherPhones",
  alternatenumber: "otherPhones",
  phone2: "otherPhones",
  contactnumbers: "phones",
  phonenumbers: "phones",
  phones: "phones",
  phone1: "phones",
  phone3: "otherPhones",
  phone4: "otherPhones",
  phone5: "otherPhones",
  mobile2: "otherPhones",
  landline: "otherPhones",
  email: "emails",
  emailid: "emails",
  emailaddress: "emails",
  mail: "emails",
  mailid: "emails",
  otheremails: "otherEmails",
  email2: "otherEmails",
  alternateemail: "otherEmails",
  city: "city",
  location: "city",
  pincode: "pincode",
  pin: "pincode",
  pinno: "pincode",
  zip: "pincode",
  zipcode: "pincode",
  postalcode: "pincode",
  locality: "locality",
  area: "locality",
  state: "state",
  stateregion: "state",
  region: "state",
  segment: "segment",
  category: "segment",
  nichetype: "niche",
  niche: "niche",
  type: "niche",
  cuisines: "niche",
  cuisine: "niche",
  rating: "rating",
  reviews: "reviews",
  grade: "grade",
  address: "address",
  websiteinstagram: "website",
  website: "website",
  url: "website",
  web: "website",
  instagram: "instagram",
  insta: "instagram",
  instagramhandle: "instagram",
  leadsourceevent: "leadSource",
  leadsource: "leadSource",
  source: "leadSource",
  event: "leadSource",
  notes: "notes",
  remarks: "notes",
  remarksfromoldsheets: "notes",
  potential: "notes",
  // left out on purpose: GSTIN, PAN (tax ids), latitude / longitude, country
};

/**
 * Maps a sheet's columns to partner fields. "Name" is the person when the sheet also has a
 * company column, otherwise it is the company. Unknown columns are ignored.
 */
export class ColumnMapper {
  private readonly fields: (Field | null)[];

  /**
   * `plan`: the columns as the import AI or staff decided (one per header, "ignore" to drop
   * one); otherwise worked out from the header names.
   */
  constructor(headers: readonly string[], plan?: readonly (string | null)[] | null) {
    this.fields = plan?.length ? ColumnMapper.fromPlan(headers, plan) : ColumnMapper.guess(headers);
  }

  /** The field each header names, from the known header names; null = not used. */
  static guess(headers: readonly string[]): (Field | null)[] {
    const keys = headers.map(ColumnMapper.key);
    const hasCompany = keys.some((k) => ALIASES[k] === "company");
    return keys.map((k) => {
      if (k === "name" || k === "fullname") return hasCompany ? "person" : "company";
      return ALIASES[k] ?? null;
    });
  }

  private static fromPlan(headers: readonly string[], plan: readonly (string | null)[]): (Field | null)[] {
    return headers.map((_, i) => {
      const f = plan[i];
      return f && (COLUMN_FIELDS as readonly string[]).includes(f) ? (f as Field) : null;
    });
  }

  static key(header: string): string {
    return String(header ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  }

  /** the columns that were understood, for the import preview */
  get recognised(): Field[] {
    return [...new Set(this.fields.filter((f): f is Field => f !== null))];
  }

  map(cells: readonly unknown[]): PartnerInput {
    const row: PartnerInput & { phones: string[]; emails: string[] } = { phones: [], emails: [] };
    const notes: string[] = [];
    this.fields.forEach((field, i) => {
      const value = cells[i];
      if (field === null || value === null || value === undefined || value === "") return;
      const text = String(value);
      switch (field) {
        case "phones":
        case "otherPhones":
          row.phones.push(text);
          break;
        case "emails":
        case "otherEmails":
          row.emails.push(text);
          break;
        case "notes":
          notes.push(text);
          break;
        case "rating":
          notes.push(`Rating ${text}`);
          break;
        case "reviews":
          notes.push(`${text} reviews`);
          break;
        default:
          // the first non-empty column wins (a sheet with "Mobile" and "Phone")
          if (!(row as Record<string, unknown>)[field]) (row as Record<string, unknown>)[field] = text;
      }
    });
    if (notes.length) row.notes = notes.join(" · ");
    return row;
  }
}
