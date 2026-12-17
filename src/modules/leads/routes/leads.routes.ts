import type { RequestHandler } from "express";
import { z } from "zod";

import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { LeadsController } from "../controllers/leads.controller.js";
import {
  ContactChangesDto,
  DeleteEnquiriesDto,
  docSchema,
  EazbotDto,
  FormIdParamsDto,
  GoogleLeadDto,
  GuestIdParamsDto,
  HidQueryDto,
  IdParamsDto,
  LeadFormChangesDto,
  NewContactDto,
  NewEnquiryDto,
  NewLeadFormDto,
  newEnquirySchema,
  PublicApplicationDto,
  PublicEazbotQueryDto,
  PublicLeadChangesDto,
  PublicLeadDto,
  ServiceRequestDto,
  WebhookAccountParamsDto,
  WebhookFormDto,
  WebhookKindParamsDto,
  WebhookMovedDto,
  WebhookHidQueryDto,
} from "../dtos/leads.dto.js";

const READ = { 403: "PROPERTY_ACCESS_DENIED" };
const WRITE = { 403: "PROPERTY_ACCESS_DENIED | PERMISSION_DENIED" };

/** The dashboard's leads, lead forms, chatbot, contacts and job applications (were nexon's). */
export class LeadsRoutes extends BaseRoutes {
  constructor(
    c: LeadsController,
    auth: AuthenticateMiddleware,
    writeLimit: RequestHandler,
    publicReadLimit: RequestHandler,
    publicWriteLimit: RequestHandler,
  ) {
    super("/", { tag: "Leads" });
    const signedIn = auth.require();

    // ---- enquiries (ContactUs) ----
    this.get(
      "/leads/enquiries",
      {
        summary: "Every enquiry of a property, newest first (for the analytics page)",
        description: "Replaces nexon /eazotel/get-all-contact-queries. At most 50,000; chat history and request details left out.",
        query: HidQueryDto,
        response: { schema: z.array(docSchema) },
        errors: READ,
      },
      signedIn,
      c.listEnquiries,
    );
    this.post(
      "/leads/enquiries",
      {
        summary: "Add a lead by hand",
        description:
          "Replaces nexon /eazotel/addcontacts for the dashboard. Saved in nexon's ContactUs shape with the stage, notes, " +
          "campaign and guests given; also added to Contacts (with an email), and sent to gian for the WhatsApp " +
          "auto-reply and the hotel's alerts, as nexon does. `id` is the lead's guest_id.",
        body: NewEnquiryDto,
        response: { status: 201, schema: newEnquirySchema },
        errors: { ...WRITE, 404: "PROPERTY_NOT_FOUND" },
      },
      writeLimit,
      signedIn,
      c.addEnquiry,
    );
    this.delete(
      "/leads/enquiries",
      {
        summary: "Delete enquiries (up to 100)",
        description: "Replaces nexon /eazotel/delete-multiple-contact-queries.",
        body: DeleteEnquiriesDto,
        response: { schema: z.object({ deleted: z.number() }) },
        errors: { 403: "PERMISSION_DENIED", 404: "ENQUIRY_NOT_FOUND" },
      },
      signedIn,
      c.deleteEnquiries,
    );
    this.post(
      "/leads/service-requests",
      {
        summary: "Tell Eazotel which services the hotel is interested in",
        description:
          "A lead in Eazotel's own account (LEADS_REQUESTS_DOMAIN) with the hotel's name, phone and email from its profile. " +
          "Replaces the dashboard posting to nexon /eazotel/addcontacts with Eazotel's domain.",
        body: ServiceRequestDto,
        response: { status: 201, schema: newEnquirySchema },
        errors: { 503: "REQUESTS_ACCOUNT_MISSING" },
      },
      writeLimit,
      signedIn,
      c.serviceRequest,
    );

    // ---- lead forms (LeadGenForm) ----
    this.get(
      "/lead-forms",
      {
        summary: "The lead capture forms of a property",
        description: "Replaces nexon /leadgen/get-lead-gen-form.",
        query: HidQueryDto,
        response: { schema: z.array(docSchema) },
        errors: READ,
      },
      signedIn,
      c.listForms,
    );
    this.get(
      "/lead-forms/field-types",
      {
        summary: "The kinds of field a form can use",
        description: "Replaces nexon /leadgen/get-global-form-fields.",
        response: { schema: z.array(z.unknown()) },
      },
      signedIn,
      c.fieldTypes,
    );
    this.post(
      "/lead-forms",
      {
        summary: "Make a lead form (default fields and look, a public forms.eazotel.com link)",
        description: "Replaces nexon /leadgen/create-lead-gen-form. The title is saved in lower case, as nexon does.",
        body: NewLeadFormDto,
        response: { status: 201, schema: docSchema },
        errors: { ...WRITE, 404: "PROPERTY_NOT_FOUND" },
      },
      writeLimit,
      signedIn,
      c.createForm,
    );
    this.put(
      "/lead-forms/:formId",
      {
        summary: "Save a whole lead form (texts, look, fields)",
        description: "Replaces nexon /leadgen/edit-lead-gen-form. A new title changes the link's name part; its id stays.",
        params: FormIdParamsDto,
        body: LeadFormChangesDto,
        response: { schema: docSchema },
        errors: { ...WRITE, 404: "LEAD_FORM_NOT_FOUND" },
      },
      writeLimit,
      signedIn,
      c.updateForm,
    );
    this.delete(
      "/lead-forms/:formId",
      {
        summary: "Delete a lead form",
        description: "Replaces nexon /leadgen/delete-lead-gen-form.",
        params: FormIdParamsDto,
        response: { schema: z.object({ deleted: z.literal(true) }) },
        errors: { ...WRITE, 404: "LEAD_FORM_NOT_FOUND" },
      },
      signedIn,
      c.deleteForm,
    );

    // ---- website chatbot (Eazbot) ----
    this.get(
      "/eazbot",
      {
        summary: "The property's website chatbot; null when it has none",
        description: "Replaces nexon /leadeazbot/get/dashboard. time_interval is in seconds.",
        query: HidQueryDto,
        response: { schema: docSchema.nullable() },
        errors: READ,
      },
      signedIn,
      c.eazbot,
    );
    this.put(
      "/eazbot",
      {
        summary: "Make the property's chatbot, or save its settings",
        description:
          "Replaces nexon /leadeazbot/create. Colours are sent flat and saved under `theme`; time_interval in seconds " +
          "(saved in milliseconds, as the widget reads it). 201 when the bot was made.",
        query: HidQueryDto,
        body: EazbotDto,
        response: { schema: docSchema },
        errors: { ...WRITE, 404: "PROPERTY_NOT_FOUND" },
      },
      writeLimit,
      signedIn,
      c.saveEazbot,
    );

    // ---- contacts (Contact) and job applications (Careers) ----
    this.post(
      "/contacts",
      {
        summary: "Add a contact",
        description: "Replaces nexon POST /contact. The list itself is gian's /api/v1/contacts.",
        body: NewContactDto,
        response: { status: 201, schema: docSchema },
      },
      writeLimit,
      signedIn,
      c.addContact,
    );
    this.put(
      "/contacts/:id",
      {
        summary: "Change a contact",
        description: "Replaces nexon PUT /contact/:id.",
        params: IdParamsDto,
        body: ContactChangesDto,
        response: { schema: z.object({ id: z.string() }) },
        errors: { 400: "NOTHING_TO_CHANGE", 404: "CONTACT_NOT_FOUND" },
      },
      writeLimit,
      signedIn,
      c.updateContact,
    );
    this.delete(
      "/contacts/:id",
      {
        summary: "Delete a contact",
        description: "Replaces nexon DELETE /contact/:id.",
        params: IdParamsDto,
        response: { schema: z.object({ deleted: z.literal(true) }) },
        errors: { 404: "CONTACT_NOT_FOUND" },
      },
      signedIn,
      c.deleteContact,
    );
    this.get(
      "/careers/applications",
      {
        summary: "Job applications sent from the hotel's website, newest first",
        description: "Replaces nexon /career/get-applications.",
        response: { schema: z.array(docSchema) },
      },
      signedIn,
      c.applications,
    );

    // ---- public: hotel websites and the chatbot widget (no sign-in, any website) ----
    this.get(
      "/public/eazbot",
      {
        summary: "A property's published chatbot, for the website widget; null when it has none",
        description: "Replaces nexon /leadeazbot/get/dashboard. time_interval is in seconds.",
        query: PublicEazbotQueryDto,
        response: { schema: docSchema.nullable() },
      },
      publicReadLimit,
      c.publicEazbot,
    );
    this.post(
      "/public/leads",
      {
        summary: "A lead from a hotel's website (contact form, lead form, chatbot)",
        description:
          "Replaces nexon /eazotel/addcontacts. The account comes from ndid (+ hid) or the website's domain. Saved in " +
          "nexon's ContactUs shape, added to Contacts (name + email + phone), and handed to gian for the WhatsApp " +
          "auto-reply and the hotel's alerts when it has a name and a phone. `id` is the lead's guest_id: the " +
          "chatbot widget updates the lead with it.",
        body: PublicLeadDto,
        response: { status: 201, schema: z.object({ id: z.string() }) },
        errors: { 404: "LEAD_ACCOUNT_NOT_FOUND" },
      },
      publicWriteLimit,
      c.publicCreateLead,
    );
    this.patch(
      "/public/leads/:guestId",
      {
        summary: "Update a website lead (the chatbot widget, after each answer)",
        description:
          "Replaces nexon /eazotel/edit-lead. Only the fields sent change. Once the lead has a phone and an email it is " +
          "handed to gian (once).",
        params: GuestIdParamsDto,
        body: PublicLeadChangesDto,
        response: { schema: z.object({ id: z.string() }) },
        errors: { 404: "LEAD_NOT_FOUND" },
      },
      publicWriteLimit,
      c.publicUpdateLead,
    );
    this.post(
      "/public/careers",
      {
        summary: "A job application from a hotel's website careers form",
        description:
          "Replaces nexon /career/create. The account comes from ndid or the website's domain. Saved in nexon's Careers " +
          "shape (the dashboard's Human resources pages), and the hotel is emailed the applicant's details. The same " +
          "email or phone applying again for the same job is refused.",
        body: PublicApplicationDto,
        response: { status: 201, schema: z.object({ id: z.string() }) },
        errors: { 404: "LEAD_ACCOUNT_NOT_FOUND", 409: "APPLICATION_EXISTS" },
      },
      publicWriteLimit,
      c.publicApply,
    );
 
    // ---- lead webhooks: which old links the hotel still has to move ----
    this.get(
      "/leads/webhooks",
      {
        summary: "Per lead webhook (google, wordpress, webflow): did the old gian link bring leads, and did the hotel move to the new one",
        description: "The dashboard shows a webhook's old link only while usedOld and movedAt is null.",
        query: HidQueryDto,
        errors: READ,
      },
      signedIn,
      c.webhookStatus,
    );
    this.put(
      "/leads/webhooks/:kind",
      {
        summary: "The hotel moved this webhook to the new link (moved: true), or not yet (false)",
        params: WebhookKindParamsDto,
        body: WebhookMovedDto,
        errors: WRITE,
      },
      writeLimit,
      signedIn,
      c.webhookMoved,
    );

    // ---- public: lead webhooks of other platforms (no sign-in; the key or link names the account) ----
    const saved = { schema: z.object({ id: z.string() }) };
    this.post(
      "/public/lead-webhooks/google",
      {
        summary: "Google Ads lead form webhook",
        description:
          "Replaces gian /api/v1/lead-webhook/create. In Google Ads → the lead form → Webhook: this link, and as Key the " +
          "Eazotel account id (ndid) or the gak_… key of a linked Google Ads account. Saved as a google_ads lead and handed " +
          "to gian for the auto-reply and the hotel's alerts.",
        body: GoogleLeadDto,
        response: saved,
        errors: { 404: "LEAD_ACCOUNT_NOT_FOUND" },
      },
      publicWriteLimit,
      c.googleLead,
    );
    this.post(
      "/public/lead-webhooks/wordpress/:ndid",
      {
        summary: "WordPress form webhook (Elementor Pro, Contact Form 7, WPForms webhook add-ons)",
        description:
          "Replaces gian /api/v1/lead-webhook/wordpress/:ndid/create. JSON or a form post; Elementor's advanced data " +
          "(fields[id][title|value]) or plain label: value pairs. Name, email and phone are found by their labels; every " +
          "other answer is kept in other_details. A phone or email the account has had before marks it Duplicate.",
        params: WebhookAccountParamsDto,
        query: WebhookHidQueryDto,
        body: WebhookFormDto,
        response: saved,
        errors: { 404: "LEAD_ACCOUNT_NOT_FOUND" },
      },
      publicWriteLimit,
      c.wordpressLead,
    );
    this.post(
      "/public/lead-webhooks/webflow/:ndid",
      {
        summary: "Webflow form submission webhook",
        description:
          "Replaces gian /api/v1/lead-webhook/webflow/:ndid/create. Webflow → Site settings → Apps & integrations → " +
          "Webhooks → Form submission, with this link. ?hid= picks the property (else the first).",
        params: WebhookAccountParamsDto,
        query: WebhookHidQueryDto,
        body: WebhookFormDto,
        response: saved,
        errors: { 404: "LEAD_ACCOUNT_NOT_FOUND" },
      },
      publicWriteLimit,
      c.webflowLead,
    );
  }
}
