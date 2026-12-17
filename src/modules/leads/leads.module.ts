import type { Router } from "express";

import type { Mailer } from "../../integrations/mail/mailer.js";
import type { Logger } from "../../shared/logger/logger.js";
import { RateLimiter } from "../../shared/middlewares/rate-limit.middleware.js";
import type { AppModule } from "../../shared/module/app-module.js";
import type { AuthenticateMiddleware } from "../auth/index.js";
import type { LeadsConfig } from "./config/leads.config.js";
import { LeadsController } from "./controllers/leads.controller.js";
import { LeadsRepository } from "./repositories/leads.repository.js";
import { LeadsRoutes } from "./routes/leads.routes.js";
import { ContactsService } from "./services/contacts.service.js";
import { EnquiriesService } from "./services/enquiries.service.js";
import { GianLeadNotifier } from "./services/gian-lead-notifier.js";
import { JobApplicationMailer } from "./services/job-application.mailer.js";
import { LeadToolsService } from "./services/lead-tools.service.js";
import { LeadWebhooksService } from "./services/lead-webhooks.service.js";
import { PublicCareersService } from "./services/public-careers.service.js";
import { PublicLeadsService } from "./services/public-leads.service.js";
import type { ApplicationNotifier, LeadNotifier, LeadsStore } from "./types/leads.types.js";

export interface LeadsModuleDeps {
  config: LeadsConfig;
  logger: Logger;
  auth: AuthenticateMiddleware;
  /** emails the hotel each job application from its website */
  mailer: Mailer;
  overrides?: { store?: LeadsStore; notifier?: LeadNotifier; applicationNotifier?: ApplicationNotifier; now?: () => Date };
}

/**
 * The dashboard's leads, lead forms, website chatbot, contacts and job applications, over
 * nexon's collections (ContactUs, Contact, LeadGenForm, GlobalFormFields, Eazbot, Careers).
 * Owns no collection. See README.md.
 */
export class LeadsModule implements AppModule {
  readonly name = "leads";
  readonly router: Router;

  constructor({ config, logger, auth, mailer, overrides = {} }: LeadsModuleDeps) {
    const store = overrides.store ?? new LeadsRepository();
    const notifier = overrides.notifier ?? new GianLeadNotifier(config.LEADS_GIAN_AUTOREPLY_URL, logger);
    const enquiries = new EnquiriesService(store, notifier, config, logger, overrides.now);
    const controller = new LeadsController(
      enquiries,
      new LeadToolsService(store, config, logger, overrides.now),
      new ContactsService(store, overrides.now),
      new PublicLeadsService(store, enquiries, notifier, logger, overrides.now),
      new PublicCareersService(store, overrides.applicationNotifier ?? new JobApplicationMailer(mailer), logger, overrides.now),
      new LeadWebhooksService(store, enquiries),
    );
    // a person saving things by hand; plenty, but stops a runaway script
    const writeLimit = RateLimiter.create({ windowMs: 60_000, limit: 60 });
    // per visitor address: the widget loads its bot once a page; a visitor answers a few questions
    const publicReadLimit = RateLimiter.create({ windowMs: 60_000, limit: 120 });
    const publicWriteLimit = RateLimiter.create({ windowMs: 60_000, limit: 30 });
    this.router = new LeadsRoutes(controller, auth, writeLimit, publicReadLimit, publicWriteLimit).router;
  }
}
