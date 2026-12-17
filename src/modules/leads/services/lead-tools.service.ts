import { randomUUID } from "node:crypto";

import { NotFoundError } from "../../../shared/errors/http-errors.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { AuthContext } from "../../auth/index.js";
import type { LeadsConfig } from "../config/leads.config.js";
import { DEFAULT_CHAT_FLOW, DEFAULT_FORM_CMS, DEFAULT_FORM_FIELDS, EAZBOT_DEFAULTS, FORM_CMS_KEYS } from "../constants/lead-defaults.js";
import type { Doc, LeadsStore } from "../types/leads.types.js";
import { LEAD_PERMISSIONS, LeadAccess } from "./lead-access.js";
import { LeadValues } from "./lead-values.js";

export interface LeadFormChanges {
  hid: string;
  title: string;
  description: string | null;
  status: string;
  emailId: string | null;
  contact: string | null;
  form_cms: Record<string, string | null>;
  form_fields: unknown[];
}

/** The bot as the dashboard's Eazbot page sends it: colours flat, `time_interval` in seconds. */
export interface EazbotInput {
  bot_name: string;
  email: string;
  contact: string;
  description: string | null;
  avatar_url: string | null;
  welcome_message?: string;
  fallback_message?: string;
  chat_terminate_message?: string;
  bg_color?: string;
  text_color?: string;
  button_color?: string;
  button_text_color?: string;
  redirection_url?: string;
  active: boolean;
  enable_live_chat: boolean;
  show_typing_indicator: boolean;
  show_eazotel_branding: boolean;
  bot_type: string;
  time_interval: number;
  chat_flow?: unknown[];
}

/** Lead capture forms (LeadGenForm) and the website chatbot (Eazbot), in nexon's shapes. */
export class LeadToolsService {
  constructor(
    private readonly store: LeadsStore,
    private readonly config: LeadsConfig,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  // ---------- lead forms ----------

  async forms(ctx: AuthContext, hid: string): Promise<Doc[]> {
    LeadAccess.read(ctx, hid);
    return this.store.leadForms(ctx.ndid, hid);
  }

  fieldTypes(): Promise<unknown[]> {
    return this.store.fieldTypes();
  }

  /** nexon create_lead_gen_form: title in lower case, the default fields and look, a public link. */
  async createForm(ctx: AuthContext, hid: string, title: string): Promise<Doc> {
    LeadAccess.write(ctx, hid, LEAD_PERMISSIONS.leadForms);
    const profile = await LeadAccess.ownProperty(this.store, ctx.ndid, hid);
    const formId = randomUUID();
    const lower = title.toLowerCase();
    const now = this.now();
    const form: Doc = {
      ndid: ctx.ndid,
      hId: hid,
      form_id: formId,
      title: lower,
      description: "Lead Gen Form",
      status: "active",
      emailId: "lead@eazotel.com",
      contact: "1234567890",
      form_url: this.formUrl(profile.domain ?? "", hid, lower, formId),
      form_cms: { ...DEFAULT_FORM_CMS },
      form_fields: structuredClone(DEFAULT_FORM_FIELDS),
      updated_at: now,
      created_at: now,
    };
    await this.store.insertLeadForm(form);
    return form;
  }

  /** nexon edit_lead_gen_form: the whole form; the public link follows a new title, keeping its id. */
  async updateForm(ctx: AuthContext, formId: string, changes: LeadFormChanges): Promise<Doc> {
    LeadAccess.write(ctx, changes.hid, LEAD_PERMISSIONS.leadForms);
    const form = await this.store.leadForm(ctx.ndid, formId);
    if (!form || form.hId !== changes.hid) throw new NotFoundError("No such form", { code: "LEAD_FORM_NOT_FOUND" });
    // the domain and property stay as in the saved link (nexon reads them back from it)
    const parts = String(form.form_url ?? "").split("/");
    const domain = parts.length >= 4 ? parts[parts.length - 4] : ((await this.store.profile(ctx.ndid))?.domain ?? "");
    const set: Doc = {
      title: changes.title,
      description: changes.description,
      status: changes.status,
      emailId: changes.emailId,
      contact: changes.contact,
      form_url: this.formUrl(domain ?? "", changes.hid, changes.title, formId),
      form_cms: Object.fromEntries(FORM_CMS_KEYS.map((key) => [key, changes.form_cms[key] ?? null])),
      form_id: formId,
      form_fields: changes.form_fields,
      updated_at: this.now(),
    };
    await this.store.updateLeadForm(ctx.ndid, formId, set);
    return { ...form, ...set };
  }

  async deleteForm(ctx: AuthContext, formId: string): Promise<{ deleted: true }> {
    const form = await this.store.leadForm(ctx.ndid, formId);
    if (!form) throw new NotFoundError("No such form", { code: "LEAD_FORM_NOT_FOUND" });
    LeadAccess.write(ctx, String(form.hId), LEAD_PERMISSIONS.leadForms);
    await this.store.deleteLeadForm(ctx.ndid, formId);
    return { deleted: true };
  }

  private formUrl(domain: string, hid: string, title: string, formId: string): string {
    return `${this.config.LEADS_FORMS_URL.replace(/\/+$/, "")}/${domain}/${hid}/${LeadValues.slug(title)}/${formId}`;
  }

  // ---------- Eazbot ----------

  /** The property's bot, `time_interval` in seconds as the dashboard edits it; null when it has none. */
  async eazbot(ctx: AuthContext, hid: string): Promise<Doc | null> {
    LeadAccess.read(ctx, hid);
    const bot = await this.store.eazbot(ctx.ndid, hid);
    return bot ? LeadToolsService.forDashboard(bot) : null;
  }

  /** nexon create_lead_eazbot: makes the bot, or replaces its settings (its id and creation date stay). */
  async saveEazbot(ctx: AuthContext, hid: string, input: EazbotInput): Promise<{ bot: Doc; created: boolean }> {
    LeadAccess.write(ctx, hid, LEAD_PERMISSIONS.eazbot);
    const profile = await LeadAccess.ownProperty(this.store, ctx.ndid, hid);
    const now = this.now();
    const chatFlow = input.chat_flow?.length ? input.chat_flow : null;
    const settings: Doc = {
      bot_name: input.bot_name,
      email: input.email,
      contact: input.contact,
      description: input.description,
      welcome_message: input.welcome_message || EAZBOT_DEFAULTS.welcome_message,
      fallback_message: input.fallback_message || EAZBOT_DEFAULTS.fallback_message,
      chat_terminate_message: input.chat_terminate_message || EAZBOT_DEFAULTS.chat_terminate_message,
      theme: {
        bg_color: input.bg_color || EAZBOT_DEFAULTS.bg_color,
        text_color: input.text_color || EAZBOT_DEFAULTS.text_color,
        button_color: input.button_color || EAZBOT_DEFAULTS.button_color,
        button_text_color: input.button_text_color || EAZBOT_DEFAULTS.button_text_color,
      },
      redirection_url: input.redirection_url || "thank-you",
      active: input.active,
      avatar_url: input.avatar_url,
      enable_live_chat: input.enable_live_chat,
      show_typing_indicator: input.show_typing_indicator,
      time_interval: Math.round(input.time_interval * 1000),
      show_eazotel_branding: input.show_eazotel_branding,
      bot_type: input.bot_type,
      updatedAt: now,
    };

    const existing = await this.store.eazbot(ctx.ndid, hid);
    if (existing) {
      await this.store.updateEazbot(ctx.ndid, hid, chatFlow ? { ...settings, chat_flow: chatFlow } : settings);
      this.logger.info({ ndid: ctx.ndid, hid, by: ctx.email }, "eazbot updated");
      return { bot: LeadToolsService.forDashboard({ ...existing, ...settings, ...(chatFlow && { chat_flow: chatFlow }) }), created: false };
    }
    const bot: Doc = {
      ndid: ctx.ndid,
      hid,
      bot_id: randomUUID(),
      domain: profile.domain,
      ...settings,
      createdAt: now,
      chat_flow: chatFlow ?? structuredClone(DEFAULT_CHAT_FLOW),
    };
    await this.store.insertEazbot(bot);
    this.logger.info({ ndid: ctx.ndid, hid, by: ctx.email }, "eazbot created");
    return { bot: LeadToolsService.forDashboard(bot), created: true };
  }

  /** nexon's get_eazbot answer: stored milliseconds shown as seconds */
  private static forDashboard(bot: Doc): Doc {
    const ms = Number(bot.time_interval);
    return { ...bot, time_interval: Number.isFinite(ms) ? Math.trunc(ms / 1000) : bot.time_interval };
  }
}
