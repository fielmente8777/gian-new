import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import { AuthContext } from "../../auth/index.js";
import type { ContactsService, ContactInput } from "../services/contacts.service.js";
import type { EnquiriesService, NewEnquiryInput } from "../services/enquiries.service.js";
import type { EazbotInput, LeadFormChanges, LeadToolsService } from "../services/lead-tools.service.js";
import type { PublicApplicationInput, PublicCareersService } from "../services/public-careers.service.js";
import type { LeadWebhooksService } from "../services/lead-webhooks.service.js";
import type { PublicLeadChanges, PublicLeadInput, PublicLeadsService } from "../services/public-leads.service.js";
import type { Doc, RequestInfo, WebhookKind } from "../types/leads.types.js";

/** /api/v1/leads/*, /lead-forms, /eazbot, /contacts, /careers. HTTP only. */
export class LeadsController extends BaseController {
  constructor(
    private readonly enquiries: EnquiriesService,
    private readonly tools: LeadToolsService,
    private readonly contacts: ContactsService,
    private readonly publicLeads: PublicLeadsService,
    private readonly publicCareers: PublicCareersService,
    private readonly webhooks: LeadWebhooksService,
  ) {
    super();
  }

  private static requestInfo(req: Request): RequestInfo {
    const header = (name: string) => req.get(name) ?? null;
    return {
      ip: req.ip ?? null,
      userAgent: header("user-agent"),
      referer: header("referer"),
      origin: header("origin"),
      host: header("host"),
      acceptLanguage: header("accept-language"),
    };
  }

  private static hid(req: Request): string {
    return (req.validated?.query as { hid: string }).hid;
  }

  // enquiries
  async listEnquiries(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.enquiries.list(AuthContext.of(req), LeadsController.hid(req)));
  }

  async addEnquiry(req: Request, res: Response): Promise<void> {
    this.created(res, await this.enquiries.add(AuthContext.of(req), req.body as NewEnquiryInput, LeadsController.requestInfo(req)));
  }

  async deleteEnquiries(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.enquiries.remove(AuthContext.of(req), (req.body as { ids: string[] }).ids));
  }

  async serviceRequest(req: Request, res: Response): Promise<void> {
    const { services } = req.body as { services: string[] };
    this.created(res, await this.enquiries.serviceRequest(AuthContext.of(req), services, LeadsController.requestInfo(req)));
  }

  // lead forms
  async listForms(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.tools.forms(AuthContext.of(req), LeadsController.hid(req)));
  }

  async fieldTypes(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.tools.fieldTypes());
  }

  async createForm(req: Request, res: Response): Promise<void> {
    const { hid, title } = req.body as { hid: string; title: string };
    this.created(res, await this.tools.createForm(AuthContext.of(req), hid, title));
  }

  async updateForm(req: Request, res: Response): Promise<void> {
    const { formId } = req.validated?.params as { formId: string };
    this.ok(res, await this.tools.updateForm(AuthContext.of(req), formId, req.body as LeadFormChanges));
  }

  async deleteForm(req: Request, res: Response): Promise<void> {
    const { formId } = req.validated?.params as { formId: string };
    this.ok(res, await this.tools.deleteForm(AuthContext.of(req), formId));
  }

  // Eazbot
  async eazbot(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.tools.eazbot(AuthContext.of(req), LeadsController.hid(req)));
  }

  async saveEazbot(req: Request, res: Response): Promise<void> {
    const { bot, created } = await this.tools.saveEazbot(AuthContext.of(req), LeadsController.hid(req), req.body as EazbotInput);
    if (created) this.created(res, bot);
    else this.ok(res, bot);
  }

  // contacts and careers
  async addContact(req: Request, res: Response): Promise<void> {
    this.created(res, await this.contacts.add(AuthContext.of(req), req.body as ContactInput));
  }

  async updateContact(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as { id: string };
    this.ok(res, await this.contacts.update(AuthContext.of(req), id, req.body as Partial<ContactInput>));
  }

  async deleteContact(req: Request, res: Response): Promise<void> {
    const { id } = req.validated?.params as { id: string };
    this.ok(res, await this.contacts.remove(AuthContext.of(req), id));
  }

  async applications(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.contacts.applications(AuthContext.of(req)));
  }

  // public: hotel websites and the chatbot widget
  async publicEazbot(req: Request, res: Response): Promise<void> {
    const { ndid, hid } = req.validated?.query as { ndid: string; hid: string };
    this.ok(res, await this.publicLeads.eazbot(ndid, hid));
  }

  async publicCreateLead(req: Request, res: Response): Promise<void> {
    this.created(res, await this.publicLeads.create(req.body as PublicLeadInput, LeadsController.requestInfo(req)));
  }

  async publicUpdateLead(req: Request, res: Response): Promise<void> {
    const { guestId } = req.validated?.params as { guestId: string };
    this.ok(res, await this.publicLeads.update(guestId, req.body as PublicLeadChanges));
  }

  async publicApply(req: Request, res: Response): Promise<void> {
    this.created(res, await this.publicCareers.apply(req.body as PublicApplicationInput, LeadsController.requestInfo(req)));
  }

  // lead webhooks (other platforms post here; no sign-in, the link or key names the account)
  async webhookStatus(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.webhooks.status(AuthContext.of(req), LeadsController.hid(req)));
  }

  async webhookMoved(req: Request, res: Response): Promise<void> {
    const { kind } = req.validated?.params as { kind: WebhookKind };
    const { hid, moved } = req.body as { hid: string; moved: boolean };
    this.ok(res, await this.webhooks.setMoved(AuthContext.of(req), hid, kind, moved));
  }

  async googleLead(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.webhooks.google(req.body as Doc, LeadsController.requestInfo(req)));
  }

  async wordpressLead(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as { ndid: string };
    const { hid } = (req.validated?.query ?? {}) as { hid?: string };
    this.ok(res, await this.webhooks.wordpress(ndid, hid ?? null, req.body as Doc, LeadsController.requestInfo(req)));
  }

  async webflowLead(req: Request, res: Response): Promise<void> {
    const { ndid } = req.validated?.params as { ndid: string };
    const { hid } = (req.validated?.query ?? {}) as { hid?: string };
    this.ok(res, await this.webhooks.webflow(ndid, hid ?? null, req.body as Doc, LeadsController.requestInfo(req)));
  }
}
