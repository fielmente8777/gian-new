import { createHash } from "node:crypto";

import { z } from "zod";

/**
 * The website's list sections (WebsiteData.hotels.<hid>.<stored>), as clean items and back, in
 * nexon's own field names (the live sites read those). Editing an item keeps every stored field
 * the clean item doesn't name.
 */
export const LIST_SECTION_NAMES = ["faq", "events", "blogs", "offers"] as const;
export type ListSection = (typeof LIST_SECTION_NAMES)[number];

type Raw = Record<string, unknown>;

const text = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v));
const optionalLink = (protocol: RegExp, error: string) => z.union([z.literal(""), z.url({ protocol, error }).max(2000)]).default("");
const photo = optionalLink(/^https$/, "Photos must be https links");
const webLink = optionalLink(/^https?$/, "Use a full link, starting with https://");
const day = z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")]).default("");

/** "My First Post!" -> "my-first-post" (the post's web address) */
export const slugify = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80) || "post";

/** An item's key: changes whenever the stored item changes, so a stale edit or delete is caught. */
export const itemKey = (raw: unknown) => createHash("sha1").update(JSON.stringify(raw ?? null)).digest("hex").slice(0, 12);

export interface SectionDef {
  /** the field under WebsiteData.hotels.<hid> */
  stored: string;
  max: number;
  /** the photo field of the clean item, if any (links are turned into CloudFront ones) */
  photo?: string;
  schema: z.ZodType<Raw>;
  toClean: (raw: Raw) => Raw;
  /** the stored item; `previous` (an edit) keeps the fields this doesn't name */
  toStored: (item: Raw, previous: Raw | null, now: Date) => Raw;
}

const faq: SectionDef = {
  stored: "Faq",
  max: 50,
  schema: z.object({
    question: z.string().trim().min(1, "Write the question").max(500),
    answer: z.string().trim().min(1, "Write the answer").max(5000),
  }),
  toClean: (r) => ({ question: text(r.Question), answer: text(r.Answer) }),
  toStored: (i, prev) => ({ ...(prev ?? {}), Question: i.question, Answer: i.answer }),
};

const events: SectionDef = {
  stored: "Events",
  max: 50,
  photo: "image",
  schema: z.object({
    title: z.string().trim().min(1, "Give the event a title").max(200),
    text: z.string().trim().max(20_000).default(""),
    image: photo,
    date: day,
    time: z.string().trim().max(40).default(""),
    location: z.string().trim().max(200).default(""),
    bookingUrl: webLink,
  }),
  // a few old events were saved with lower-case keys
  toClean: (r) => ({
    title: text(r.Heading),
    text: text(r.Text),
    image: text(r.Image),
    date: text(r.Date ?? r.date),
    time: text(r.Time ?? r.time),
    location: text(r.Location ?? r.location),
    bookingUrl: text(r.BookingUrl),
  }),
  toStored: (i, prev) => {
    const { date: _d, time: _t, location: _l, ...rest } = prev ?? {};
    return {
      ...rest,
      Heading: i.title,
      Text: i.text,
      Image: i.image,
      Date: i.date,
      Time: i.time,
      Location: i.location,
      BookingUrl: i.bookingUrl,
    };
  },
};

const blogs: SectionDef = {
  stored: "Blogs",
  max: 200,
  photo: "image",
  schema: z.object({
    title: z.string().trim().min(1, "Give the post a title").max(200),
    text: z.string().trim().min(1, "Write the post").max(200_000),
    image: photo,
    slug: z
      .string()
      .trim()
      .max(80)
      .regex(/^[a-z0-9-]*$/, "The web address takes lower-case letters, digits and dashes")
      .default(""),
    date: day,
  }),
  toClean: (r) => ({
    title: text(r.Heading),
    text: text(r.Text),
    image: text(r.Image),
    slug: text(r.Slug) || slugify(text(r.Heading)),
    date: text(r.date) || text(r.created_at).slice(0, 10),
  }),
  // live posts carry `date`; nexon's add wrote `Slug` and `created_at`: both are kept
  toStored: (i, prev, now) => ({
    ...(prev ?? {}),
    Heading: i.title,
    Text: i.text,
    Image: i.image,
    Slug: (i.slug as string) || slugify(i.title as string),
    date: (i.date as string) || text(prev?.date) || now.toISOString().slice(0, 10),
    created_at: text(prev?.created_at) || now.toISOString(),
  }),
};

const offers: SectionDef = {
  stored: "Offers",
  max: 30,
  photo: "image",
  schema: z.object({
    name: z.string().trim().min(1, "Name the offer").max(200),
    hotel: z.string().trim().max(200).default(""),
    description: z.string().trim().max(5000).default(""),
    image: photo,
    validTill: day,
    inclusions: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
    details: z.string().trim().max(5000).default(""),
  }),
  toClean: (r) => ({
    name: text(r.name),
    hotel: text(r.hotel),
    description: text(r.description),
    image: text(r.image),
    validTill: text(r.valid),
    inclusions: Array.isArray(r.inclusion) ? r.inclusion.map(text).filter(Boolean) : [],
    details: text(r.details),
  }),
  toStored: (i, prev) => ({
    ...(prev ?? {}),
    name: i.name,
    hotel: i.hotel,
    description: i.description,
    image: i.image,
    valid: i.validTill,
    inclusion: i.inclusions,
    details: i.details,
  }),
};

export const LIST_SECTIONS: Record<ListSection, SectionDef> = { faq, events, blogs, offers };

/* ---------------------------------------------------------------- policies */

/** TermsConditions = [{ Privacy }, { Cancellation }, { TermsServices }] (that order, live everywhere) */
export const POLICY_FIELDS = [
  { name: "privacy", stored: "Privacy" },
  { name: "cancellation", stored: "Cancellation" },
  { name: "terms", stored: "TermsServices" },
] as const;
export type PolicyName = (typeof POLICY_FIELDS)[number]["name"];

/* ---------------------------------------------------------------- profile */

/** clean name -> stored name, per object section of the profile */
export const FOOTER_FIELDS = {
  address: "Address",
  city: "City",
  phone: "Phone",
  whatsapp: "WhatsApp",
  email: "Email",
  aboutText: "AboutText",
  newsletterText: "NewsLetterText",
  logo: "Logo",
} as const;

/** WebsiteData.hotels.<hid>.Links.<stored> (+ <stored>Required: show the icon) */
export const SOCIAL_FIELDS = {
  facebook: "Facebook",
  instagram: "Instagram",
  twitter: "Twitter",
  youtube: "Youtube",
  linkedin: "Linkedin",
  pinterest: "Pinterest",
  tripadvisor: "Tripadvisors",
  whatsapp: "Whatsapp",
  snapchat: "Snapchat",
  reddit: "Reddit",
  tumblr: "Tumblr",
} as const;

/** Reviews holds the review links and the tracking codes side by side */
export const REVIEW_FIELDS = {
  google: "Google",
  tripadvisor: "Tripadvisors",
  facebook: "Facebook",
  instagram: "Instagram",
  write: "Write",
} as const;

export const TRACKING_FIELDS = {
  tagManager: "TagManager",
  analytics: "Analytics",
  searchConsole: "Console",
  pixel: "Pixel",
  clarity: "Clarity",
  pagespeed: "Pagespeed",
} as const;

export const cleanText = text;
