import { z } from "zod";

import { BaseDto } from "../../../shared/http/base-dto.js";
import { LEAD_STAGES } from "../constants/lead-defaults.js";
import { WEBHOOK_KINDS } from "../types/leads.types.js";

const hid = z.string().trim().min(1).max(32);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => value || null);
const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "an id");

/** a nexon document as stored (shapes vary between old and new records) */
export const docSchema = z.record(z.string(), z.unknown());

export class HidQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid });
}

// ---------- enquiries ----------

export class NewEnquiryDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    name: z.string().trim().min(1, "Enter the guest's name").max(120),
    phone: z.string().trim().min(1, "Enter a phone number").max(30).meta({ example: "+919876543210" }),
    email: z
      .union([z.email("Enter a valid email address"), z.literal("")])
      .nullish()
      .transform((value) => value || null),
    source: optionalText(40).meta({ description: "a source from the Add lead form (kept as is), else mapped like nexon" }),
    stage: z.enum(LEAD_STAGES).default("Open"),
    campaign: optionalText(200),
    notes: z
      .array(
        z.object({
          activitySource: z.string().max(60).optional(),
          message: z.string().max(5000).optional(),
          createdAt: z.string().max(40).optional(),
          updatedAt: z.string().max(40).optional(),
        }),
      )
      .max(50)
      .default([]),
    checkIn: optionalText(40),
    checkOut: optionalText(40),
    guests: optionalText(20),
    subject: optionalText(200),
    message: optionalText(5000),
  });
}
export type NewEnquiryBody = z.infer<typeof NewEnquiryDto.schema>;

export class DeleteEnquiriesDto extends BaseDto {
  static override readonly schema = z.object({ ids: z.array(objectId).min(1).max(100) });
}

export class ServiceRequestDto extends BaseDto {
  static override readonly schema = z.object({ services: z.array(z.string().trim().min(1).max(80)).min(1).max(20) });
}

export const newEnquirySchema = z.object({
  id: z.string().meta({ description: "the lead's guest_id (gian and the booking form find the lead by it)" }),
  enquiryId: z.string(),
});

// ---------- contacts ----------

const contactFields = {
  name: z.string().trim().min(1).max(120),
  email: z.email("Enter a valid email address"),
  phone: z.string().trim().min(5).max(30),
  source: optionalText(40),
};

export class NewContactDto extends BaseDto {
  static override readonly schema = z.object(contactFields);
}

export class ContactChangesDto extends BaseDto {
  static override readonly schema = z.object({
    name: contactFields.name.optional(),
    email: contactFields.email.optional(),
    phone: contactFields.phone.optional(),
    source: optionalText(40).optional(),
  });
}

export class IdParamsDto extends BaseDto {
  static override readonly schema = z.object({ id: objectId });
}

// ---------- lead forms ----------

export class FormIdParamsDto extends BaseDto {
  static override readonly schema = z.object({ formId: z.string().trim().min(1).max(64) });
}

export class NewLeadFormDto extends BaseDto {
  static override readonly schema = z.object({ hid, title: z.string().trim().min(1, "Name the form").max(120) });
}

export class LeadFormChangesDto extends BaseDto {
  static override readonly schema = z.object({
    hid,
    title: z.string().trim().min(1, "Name the form").max(120),
    description: optionalText(500),
    status: z.string().trim().min(1).max(20).default("active"),
    emailId: optionalText(200),
    contact: optionalText(40),
    form_cms: z.record(z.string(), z.string().max(2000).nullable()).default({}),
    form_fields: z.array(z.record(z.string(), z.unknown())).max(60),
  });
}

// ---------- Eazbot ----------

const colour = z.string().trim().max(40).optional();

export class EazbotDto extends BaseDto {
  static override readonly schema = z.object({
    bot_name: z.string().trim().min(1, "Bot name is required").max(80),
    email: z.email("Enter a valid email address"),
    contact: z.coerce.string().trim().min(5).max(30),
    description: optionalText(2000),
    avatar_url: optionalText(2000),
    welcome_message: z.string().trim().max(1000).optional(),
    fallback_message: z.string().trim().max(1000).optional(),
    chat_terminate_message: z.string().trim().max(1000).optional(),
    bg_color: colour,
    text_color: colour,
    button_color: colour,
    button_text_color: colour,
    redirection_url: z.string().trim().max(500).optional(),
    active: z.boolean().default(true),
    enable_live_chat: z.boolean().default(false),
    show_typing_indicator: z.boolean().default(true),
    show_eazotel_branding: z.boolean().default(true),
    bot_type: z.string().trim().max(20).default("lead"),
    time_interval: z.coerce.number().min(0).max(3600).meta({ description: "seconds before the bot opens by itself" }),
    chat_flow: z.array(z.record(z.string(), z.unknown())).max(40).optional(),
  });
}

// ---------- public (hotel websites, chatbot widget) ----------

/** lenient: websites send all sorts of values, and nexon never refused a lead for them */
const loose = (max: number) =>
  z
    .union([z.string(), z.number()])
    .nullish()
    .transform((value) => (value === null || value === undefined ? null : String(value).trim().slice(0, max) || null));

export class PublicEazbotQueryDto extends BaseDto {
  static override readonly schema = z.object({ ndid: z.string().trim().min(1).max(64), hid });
}

export class PublicLeadDto extends BaseDto {
  static override readonly schema = z
    .object({
      ndid: loose(64).meta({ description: "the account (the chatbot widget sends ndid + hid)" }),
      hid: loose(32),
      domain: loose(120).meta({ description: "or the website's Eazotel domain (Zucks_profile.domain), as sites send it" }),
      name: loose(200),
      phone: loose(40),
      email: loose(200),
      subject: loose(300),
      message: loose(5000),
      checkIn: loose(40),
      checkOut: loose(40),
      guests: loose(20),
      source: loose(60).meta({ description: "webform, eazbot, landing page ... (mapped like nexon)" }),
      sourceUrl: loose(1000),
      location: z.unknown().optional(),
      status: loose(40),
    })
    .refine((lead) => lead.ndid || lead.domain, { message: "Send ndid or domain", path: ["domain"] })
    .refine((lead) => lead.name || lead.phone || lead.email, { message: "Send a name, phone or email", path: ["name"] });
}

export class PublicApplicationDto extends BaseDto {
  static override readonly schema = z
    .object({
      ndid: loose(64).meta({ description: "the account" }),
      hid: loose(32),
      domain: loose(120).meta({ description: "or the website's Eazotel domain (Zucks_profile.domain), as sites send it" }),
      name: loose(200),
      email: loose(200),
      phone: loose(40),
      jobTitle: loose(200),
      linkedin: loose(500),
      resumeUrl: loose(1000).meta({ description: "a link to the resume (Google Drive and the like)" }),
      experience: loose(500),
      skills: loose(1000),
      portfolio: loose(500),
      coverLetter: loose(5000),
      address: loose(500),
      expectedSalary: loose(100),
      availability: loose(200),
      github: loose(500),
      sourceUrl: loose(1000),
    })
    .refine((app) => app.ndid || app.domain, { message: "Send ndid or domain", path: ["domain"] })
    .refine((app) => app.name, { message: "Send the applicant's name", path: ["name"] })
    .refine((app) => app.email || app.phone, { message: "Send an email or phone", path: ["email"] });
}

export class PublicLeadChangesDto extends BaseDto {
  static override readonly schema = z.object({
    name: loose(200).optional(),
    phone: loose(40).optional(),
    email: loose(200).optional(),
    subject: loose(300).optional(),
    message: loose(5000).optional(),
    checkIn: loose(40).optional(),
    checkOut: loose(40).optional(),
    guests: loose(20).optional(),
    status: loose(40).optional(),
  });
}

export class GuestIdParamsDto extends BaseDto {
  static override readonly schema = z.object({ guestId: z.string().trim().min(8).max(64) });
}

// ---- lead webhooks: Google Ads lead forms, WordPress and Webflow forms ----
export class GoogleLeadDto extends BaseDto {
  static override readonly schema = z
    .object({
      google_key: z.string().trim().min(1, "Set the webhook key in Google Ads").max(80).meta({ description: "the Eazotel account id (ndid), or a gak_… key of a linked Google Ads account" }),
      lead_id: z.union([z.string(), z.number()]).optional(),
      user_column_data: z.array(z.object({ column_id: z.string().optional(), string_value: z.unknown().optional(), value: z.unknown().optional() }).loose()).max(100).optional(),
    })
    .loose();
}

export class WebhookAccountParamsDto extends BaseDto {
  static override readonly schema = z.object({ ndid: z.string().trim().min(1).max(64) });
}

export class WebhookHidQueryDto extends BaseDto {
  static override readonly schema = z.object({ hid: z.string().trim().max(32).optional() });
}

export class WebhookKindParamsDto extends BaseDto {
  static override readonly schema = z.object({ kind: z.enum(WEBHOOK_KINDS) });
}

export class WebhookMovedDto extends BaseDto {
  static override readonly schema = z.object({ hid: z.string().trim().min(1).max(32), moved: z.boolean() }).strict();
}

export class WebhookFormDto extends BaseDto {
  static override readonly schema = z.record(z.string(), z.unknown()).meta({ description: "the form as the platform sends it (JSON or a form post)" });
}
