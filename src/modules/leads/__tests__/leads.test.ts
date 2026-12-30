import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { AuthContext } from "../../auth/index.js";
import type { UserRecord } from "../../users/index.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { LeadsConfig } from "../config/leads.config.js";
import { ContactsService } from "../services/contacts.service.js";
import { EnquiriesService, type NewEnquiryInput } from "../services/enquiries.service.js";
import { LeadToolsService } from "../services/lead-tools.service.js";
import { FormAnswers, LeadWebhooksService } from "../services/lead-webhooks.service.js";
import { JobApplicationMailer } from "../services/job-application.mailer.js";
import { PublicCareersService, type PublicApplicationInput } from "../services/public-careers.service.js";
import { PublicLeadsService, type PublicLeadInput } from "../services/public-leads.service.js";
import type { Mailer, MailMessage } from "../../../integrations/mail/mailer.js";
import { LeadValues } from "../services/lead-values.js";
import type { ApplicationNotifier, Doc, LeadNotifier, LeadsProfile, LeadsStore, NewApplication } from "../types/leads.types.js";

/** nexon's collections in memory */
class MemoryStore implements LeadsStore {
  profiles: LeadsProfile[] = [
    { ndid: "n1", domain: "radiance", hotelName: "Hotel Radiance", hotelEmail: "stay@radiance.test", hotelPhone: "98765 43210", hids: ["h1", "h2"] },
    { ndid: "eaz", domain: "fielmente", hotelName: "Eazotel", hotelEmail: "hello@eazotel.test", hotelPhone: null, hids: ["e1"] },
  ];
  contactUs: Doc[] = [];
  contacts: Doc[] = [];
  forms: Doc[] = [];
  bots: Doc[] = [];
  careers: Doc[] = [{ _id: "c1", ndid: "n1", name: "Asha" }, { _id: "c2", ndid: "other", name: "X" }];
  private seq = 0;
  private nextId = () => (++this.seq).toString(16).padStart(24, "0");

  async profile(ndid: string) {
    return this.profiles.find((p) => p.ndid === ndid) ?? null;
  }
  async profileByDomain(domain: string) {
    return this.profiles.find((p) => p.domain === domain) ?? null;
  }
  async enquiries(ndid: string, hid: string, limit: number) {
    return this.contactUs.filter((d) => d.ndid === ndid && d.hId === hid).reverse().slice(0, limit);
  }
  async insertEnquiry(doc: Doc) {
    const _id = this.nextId();
    this.contactUs.push({ _id, ...doc });
    return _id;
  }
  async enquiryHids(ndid: string, ids: string[]) {
    return this.contactUs.filter((d) => d.ndid === ndid && ids.includes(String(d._id))).map((d) => ({ id: String(d._id), hid: (d.hId as string) ?? null }));
  }
  async deleteEnquiries(ndid: string, ids: string[]) {
    const before = this.contactUs.length;
    this.contactUs = this.contactUs.filter((d) => !(d.ndid === ndid && ids.includes(String(d._id))));
    return before - this.contactUs.length;
  }
  async enquiryByGuestId(guestId: string) {
    return this.contactUs.find((d) => d.guest_id === guestId) ?? null;
  }
  async updateEnquiryByGuestId(guestId: string, set: Doc) {
    const d = this.contactUs.find((x) => x.guest_id === guestId);
    if (d) Object.assign(d, set);
    return Boolean(d);
  }
  async updateContactByGuestId(guestId: string, set: Doc) {
    const c = this.contacts.find((x) => x.guest_id === guestId);
    if (c) Object.assign(c, set);
  }
  links: Doc[] = [{ leadKey: "gak_abc", ndid: "n1", hid: "h2" }];
  async enquiryExists(ndid: string, who: { phone: string | null; email: string | null }) {
    return this.contactUs.some((d) => d.ndid === ndid && ((who.phone && d.Contact === who.phone) || (who.email && d.Email === who.email)));
  }
  async googleLeadLink(leadKey: string) {
    const link = this.links.find((l) => l.leadKey === leadKey);
    return link ? { ndid: String(link.ndid), hid: (link.hid as string) ?? null } : null;
  }
  moves: Doc[] = [];
  async oldWebhookUse(ndid: string) {
    return {
      google: this.contactUs.some((d) => d.ndid === ndid && d.created_from === "google_ads" && !d.request_metadata),
      wordpress: this.contacts.some((d) => d.ndid === ndid && d.added_from === "wordpress"),
      webflow: this.contacts.some((d) => d.ndid === ndid && d.added_from === "webflow"),
    };
  }
  async webhookMoves(ndid: string) {
    return Object.fromEntries(this.moves.filter((m) => m.ndid === ndid).map((m) => [m.kind as string, { at: m.at as Date, by: (m.by as string) ?? null }]));
  }
  async setWebhookMove(ndid: string, kind: string, move: { at: Date; by: string | null } | null) {
    this.moves = this.moves.filter((m) => !(m.ndid === ndid && m.kind === kind));
    if (move) this.moves.push({ ndid, kind, ...move });
  }
  async insertContact(doc: Doc) {
    const _id = this.nextId();
    this.contacts.push({ _id, ...doc });
    return _id;
  }
  async updateContact(ndid: string, id: string, set: Doc) {
    const c = this.contacts.find((d) => d._id === id && d.ndid === ndid);
    if (c) Object.assign(c, set);
    return Boolean(c);
  }
  async deleteContact(ndid: string, id: string) {
    const before = this.contacts.length;
    this.contacts = this.contacts.filter((d) => !(d._id === id && d.ndid === ndid));
    return before !== this.contacts.length;
  }
  async leadForms(ndid: string, hid: string) {
    return this.forms.filter((f) => f.ndid === ndid && f.hId === hid);
  }
  async leadForm(ndid: string, formId: string) {
    return this.forms.find((f) => f.ndid === ndid && f.form_id === formId) ?? null;
  }
  async insertLeadForm(doc: Doc) {
    this.forms.push({ ...doc });
  }
  async updateLeadForm(ndid: string, formId: string, set: Doc) {
    const f = this.forms.find((d) => d.ndid === ndid && d.form_id === formId);
    if (f) Object.assign(f, set);
    return Boolean(f);
  }
  async deleteLeadForm(ndid: string, formId: string) {
    const before = this.forms.length;
    this.forms = this.forms.filter((f) => !(f.ndid === ndid && f.form_id === formId));
    return before !== this.forms.length;
  }
  async fieldTypes() {
    return [{ field_type: "text" }];
  }
  async eazbot(ndid: string, hid: string) {
    const bot = this.bots.find((b) => b.ndid === ndid && b.hid === hid);
    return bot ? { ...bot } : null;
  }
  async insertEazbot(doc: Doc) {
    this.bots.push({ ...doc });
  }
  async updateEazbot(ndid: string, hid: string, set: Doc) {
    const bot = this.bots.find((b) => b.ndid === ndid && b.hid === hid);
    if (bot) Object.assign(bot, set);
    return Boolean(bot);
  }
  async applications(ndid: string) {
    return this.careers.filter((c) => c.ndid === ndid);
  }
  async applicationExists(ndid: string, who: { email: string | null; phone: string | null; jobTitle: string }) {
    return this.careers.some(
      (c) => c.ndid === ndid && c.jobtitle === who.jobTitle && ((who.email && c.email === who.email) || (who.phone && c.contact === who.phone)),
    );
  }
  async insertApplication(doc: Doc) {
    const _id = this.nextId();
    this.careers.push({ _id, ...doc });
    return _id;
  }
}

class RecordingApplications implements ApplicationNotifier {
  sent: { to: string | null; app: NewApplication }[] = [];
  fail = false;
  async newApplication(account: LeadsProfile, app: NewApplication) {
    if (this.fail) throw new Error("smtp down");
    this.sent.push({ to: account.hotelEmail, app });
  }
}

class RecordingNotifier implements LeadNotifier {
  sent: Parameters<LeadNotifier["newLead"]>[0][] = [];
  newLead(lead: Parameters<LeadNotifier["newLead"]>[0]) {
    this.sent.push(lead);
  }
}

const config: LeadsConfig = {
  LEADS_GIAN_AUTOREPLY_URL: "https://gian.test/autoreply",
  LEADS_REQUESTS_DOMAIN: "fielmente",
  LEADS_FORMS_URL: "https://forms.eazotel.com",
};
const logger = { info() {}, warn() {}, error() {} } as unknown as Logger;
const NOW = new Date("2026-12-16T10:00:00.000Z");
const now = () => NOW;

const user = (fields: Partial<UserRecord> = {}): UserRecord => ({
  id: "u1", ndid: "n1", email: "owner@hotel.test", displayName: null, userName: null, phone: null, role: "superadmin",
  isAdmin: true, isActive: true, googleId: null, scopes: [], locations: [], onboarding: true, createdAt: null, ...fields,
});
const owner = AuthContext.fromUser(user(), "legacy", null);
/** a team member on h1 only; `scopes` are their permissions there */
const member = (scopes: string[]) =>
  AuthContext.fromUser(user({ id: "u2", email: "sales@hotel.test", isAdmin: false, role: "admin", locations: [{ hid: "h1", scopes }] }), "legacy", null);

const lead = (fields: Partial<NewEnquiryInput> = {}): NewEnquiryInput => ({
  hid: "h1", name: "Ravi", phone: "98765-43210", email: "ravi@guest.test", source: "whatsapp", stage: "Follow Up",
  campaign: "Diwali", notes: [{ activitySource: "note", message: "Wants a sea view" }], checkIn: "2026-12-20", checkOut: "2026-12-22",
  guests: "2", subject: null, message: "2 rooms please", ...fields,
});
const request = { ip: "1.2.3.4", userAgent: "test", referer: null, origin: "https://dashboard.eazotel.com", host: "gn.eazotel.com", acceptLanguage: null };

function setup() {
  const store = new MemoryStore();
  const notifier = new RecordingNotifier();
  const enquiries = new EnquiriesService(store, notifier, config, logger, now);
  return {
    store,
    notifier,
    enquiries,
    publicLeads: new PublicLeadsService(store, enquiries, notifier, logger, now),
    tools: new LeadToolsService(store, config, logger, now),
    contacts: new ContactsService(store, now),
    webhooks: new LeadWebhooksService(store, enquiries, now),
  };
}

describe("lead values (nexon's rules)", () => {
  it("maps sources like nexon, and keeps a source picked in the dashboard", () => {
    assert.equal(LeadValues.source(undefined), "webform");
    assert.equal(LeadValues.source("Chatbot"), "eazbot");
    assert.equal(LeadValues.source("landing page"), "webform");
    assert.equal(LeadValues.source("FB lead"), "facebook");
    assert.equal(LeadValues.source("Direct Call"), "phone_call");
    assert.equal(LeadValues.source("Facebook Messenger"), "messenger");
    assert.equal(LeadValues.dashboardSource("front_desk"), "front_desk");
    assert.equal(LeadValues.dashboardSource("WhatsApp"), "whatsapp");
    assert.equal(LeadValues.dashboardSource("Insta story"), "instagram");
  });

  it("writes phones as international numbers, keeping foreign ones nexon dropped", () => {
    assert.equal(LeadValues.phone("98765 43210"), "+919876543210");
    assert.equal(LeadValues.phone("919876543210"), "+919876543210");
    assert.equal(LeadValues.phone("+44 20 7946 0958"), "+442079460958");
    assert.equal(LeadValues.phone("+65 8123 4567"), "+6581234567"); // 10 digits with the country code
    assert.equal(LeadValues.phone("+4741234567"), "+4741234567");
    assert.equal(LeadValues.phone("12345"), null);
    assert.equal(LeadValues.timestamp(NOW), "2026-12-16T10:00:00.000+00:00");
  });
});

describe("enquiries", () => {
  it("adds a lead in nexon's shape with the stage, notes, campaign and guests, a contact, and the gian hand-off", async () => {
    const { store, notifier, enquiries } = setup();
    const result = await enquiries.add(owner, lead(), request);

    const saved = store.contactUs[0]!;
    assert.equal(saved._id, result.enquiryId);
    assert.equal(saved.guest_id, result.id);
    assert.equal(saved.ndid, "n1");
    assert.equal(saved.hId, "h1");
    assert.equal(saved.Contact, "+919876543210");
    assert.equal(saved.Email, "ravi@guest.test");
    assert.equal(saved.created_from, "whatsapp");
    assert.equal(saved.status, "Follow Up");
    assert.equal(saved.campaign_name, "Diwali");
    assert.equal(saved.number_of_guest, "2");
    assert.deepEqual(saved.notes, [{ activitySource: "note", message: "Wants a sea view" }]);
    assert.equal(saved.Created_at, "2026-12-16T10:00:00.000+00:00");
    assert.equal(saved.is_converted, false);
    assert.equal(saved.added_by, "owner@hotel.test");
    assert.equal((saved.request_metadata as Doc).ip, "1.2.3.4");

    assert.equal(store.contacts.length, 1);
    assert.equal(store.contacts[0]!.guest_id, result.id);
    assert.deepEqual(notifier.sent, [
      { ndid: "n1", hid: "h1", name: "Ravi", phone: "+919876543210", email: "ravi@guest.test", source: "whatsapp", sourceUrl: null, message: "2 rooms please" },
    ]);
  });

  it("without an email: no contact, still handed to gian; a bad phone: neither", async () => {
    const { store, notifier, enquiries } = setup();
    await enquiries.add(owner, lead({ email: null }), request);
    assert.equal(store.contacts.length, 0);
    assert.equal(notifier.sent.length, 1);
    await enquiries.add(owner, lead({ phone: "123" }), request);
    assert.equal(store.contactUs.length, 2);
    assert.equal(notifier.sent.length, 1);
  });

  it("checks the property and the team member's permission", async () => {
    const { enquiries } = setup();
    await enquiries.add(member(["enquiriesManagement"]), lead(), request);
    await assert.rejects(enquiries.add(member([]), lead(), request), { code: "PERMISSION_DENIED" });
    await assert.rejects(enquiries.add(member(["enquiriesManagement"]), lead({ hid: "h2" }), request), { code: "PROPERTY_ACCESS_DENIED" });
    await assert.rejects(enquiries.add(owner, lead({ hid: "not-mine" }), request), { code: "PROPERTY_NOT_FOUND" });
  });

  it("lists a property's enquiries, and deletes only what the member manages", async () => {
    const { store, enquiries } = setup();
    const a = await enquiries.add(owner, lead(), request);
    const b = await enquiries.add(owner, lead({ hid: "h2" }), request);
    assert.equal((await enquiries.list(owner, "h1")).length, 1);
    await assert.rejects(enquiries.list(member([]), "h2"), { code: "PROPERTY_ACCESS_DENIED" });

    await assert.rejects(enquiries.remove(member(["enquiriesManagement"]), [a.enquiryId, b.enquiryId]), { code: "PERMISSION_DENIED" });
    assert.deepEqual(await enquiries.remove(member(["enquiriesManagement"]), [a.enquiryId]), { deleted: 1 });
    assert.deepEqual(await enquiries.remove(owner, [b.enquiryId]), { deleted: 1 });
    assert.equal(store.contactUs.length, 0);
    await assert.rejects(enquiries.remove(owner, ["0".repeat(24)]), { code: "ENQUIRY_NOT_FOUND" });
  });

  it("files 'interested in services' in Eazotel's account, filled from the hotel's profile", async () => {
    const { store, enquiries } = setup();
    await enquiries.serviceRequest(member([]), ["SEO", "Social Media"], request);
    const saved = store.contactUs[0]!;
    assert.equal(saved.ndid, "eaz");
    assert.equal(saved.hId, "e1");
    assert.equal(saved.Name, "Hotel Radiance");
    assert.equal(saved.Contact, "+919876543210");
    assert.equal(saved.Email, "stay@radiance.test");
    assert.equal(saved.Message, "Interested Sevices: SEO,Social Media");
    assert.equal(saved.Remark, "I'm interested in services");
    assert.deepEqual(saved.requested_by, { ndid: "n1", email: "sales@hotel.test" });
  });
});

describe("lead forms", () => {
  it("makes a form in nexon's shape, renames it keeping its id, and deletes it", async () => {
    const { store, tools } = setup();
    const form = await tools.createForm(owner, "h1", "Summer Offer!");
    const id = String(form.form_id);
    assert.equal(form.title, "summer offer!");
    assert.equal(form.form_url, `https://forms.eazotel.com/radiance/h1/summer-offer/${id}`);
    assert.equal((form.form_fields as unknown[]).length, 4);
    assert.equal((form.form_cms as Doc).button_text, "Submit");

    const saved = await tools.updateForm(owner, id, {
      hid: "h1", title: "Winter Deal", description: "d", status: "active", emailId: null, contact: null,
      form_cms: { bg_color: "#000000", unknown: "x" }, form_fields: [{ field_type: "text" }],
    });
    assert.equal(saved.form_url, `https://forms.eazotel.com/radiance/h1/winter-deal/${id}`);
    assert.equal((store.forms[0]!.form_cms as Doc).bg_color, "#000000");
    assert.equal("unknown" in (store.forms[0]!.form_cms as Doc), false);

    const elsewhere = { hid: "h2", title: "x", description: null, status: "active", emailId: null, contact: null, form_cms: {}, form_fields: [] };
    await assert.rejects(tools.updateForm(owner, id, elsewhere), { code: "LEAD_FORM_NOT_FOUND" });
    await assert.rejects(tools.deleteForm(member(["enquiriesManagement"]), id), { code: "PERMISSION_DENIED" });
    assert.deepEqual(await tools.deleteForm(member(["leadgenform"]), id), { deleted: true });
    assert.equal(store.forms.length, 0);
  });
});

describe("Eazbot", () => {
  const bot = {
    bot_name: "Aria", email: "bot@radiance.test", contact: "9876543210", description: null, avatar_url: null,
    bg_color: "#4F46E5", active: true, enable_live_chat: false, show_typing_indicator: true, show_eazotel_branding: true,
    bot_type: "lead", time_interval: 40,
  };

  it("makes the bot with nexon's defaults, then saves settings keeping its id and creation date", async () => {
    const { store, tools } = setup();
    const made = await tools.saveEazbot(owner, "h1", bot);
    assert.equal(made.created, true);
    const stored = store.bots[0]!;
    assert.equal(stored.time_interval, 40_000);
    assert.equal(made.bot.time_interval, 40);
    assert.deepEqual(stored.theme, { bg_color: "#4F46E5", text_color: "#000000", button_color: "#007bff", button_text_color: "#ffffff" });
    assert.equal(stored.domain, "radiance");
    assert.equal((stored.chat_flow as Doc[]).length, 7);
    assert.equal((stored.chat_flow as Doc[]).find((q) => q.key === "services")?.active, false);
    const botId = stored.bot_id;

    const flow = [{ key: "name", question: "Your name?", type: "text", active: true }];
    const saved = await tools.saveEazbot(owner, "h1", { ...bot, bot_name: "Aria 2", time_interval: 10, chat_flow: flow });
    assert.equal(saved.created, false);
    assert.equal(store.bots.length, 1);
    assert.equal(store.bots[0]!.bot_id, botId);
    assert.equal(store.bots[0]!.createdAt, NOW);
    assert.equal(store.bots[0]!.bot_name, "Aria 2");
    assert.deepEqual(store.bots[0]!.chat_flow, flow);
    assert.equal((await tools.eazbot(owner, "h1"))?.time_interval, 10);
    assert.equal(await tools.eazbot(owner, "h2"), null);
    await assert.rejects(tools.saveEazbot(member([]), "h1", bot), { code: "PERMISSION_DENIED" });
  });
});

describe("contacts and careers", () => {
  it("adds, changes and deletes the account's contacts; lists its applications only", async () => {
    const { store, contacts } = setup();
    const made = await contacts.add(owner, { name: "Meera", email: "m@x.test", phone: "+911234567890", source: "manual" });
    const id = String(made._id);
    assert.equal(store.contacts[0]!.added_from, "manual");
    await contacts.update(owner, id, { phone: "+919999999999" });
    assert.equal(store.contacts[0]!.phone, "+919999999999");
    await assert.rejects(contacts.update(owner, id, {}), { code: "NOTHING_TO_CHANGE" });
    await assert.rejects(contacts.remove(AuthContext.fromUser(user({ ndid: "other" }), "legacy", null), id), { code: "CONTACT_NOT_FOUND" });
    await contacts.remove(owner, id);
    assert.equal(store.contacts.length, 0);
    assert.deepEqual((await contacts.applications(owner)).map((a) => a._id), ["c1"]);
  });
});

describe("public: hotel websites and the chatbot widget", () => {
  const site = (fields: Partial<PublicLeadInput> = {}): PublicLeadInput => ({
    ndid: null, hid: null, domain: "radiance", name: "Kiran", phone: "9876543210", email: "k@guest.test", subject: "Stay",
    message: "Need 2 rooms", checkIn: "20/12/2026", checkOut: "22/12/2026", guests: "2", source: "Landing Page",
    sourceUrl: "https://radiance.test/contact", location: { city: "Goa" }, status: null, ...fields,
  });

  it("a site form lead: by domain, first property, nexon's shape, contact, handed to gian once", async () => {
    const { store, notifier, publicLeads } = setup();
    const { id } = await publicLeads.create(site(), request);
    const saved = store.contactUs[0]!;
    assert.equal(saved.guest_id, id);
    assert.equal(saved.ndid, "n1");
    assert.equal(saved.hId, "h1");
    assert.equal(saved.created_from, "webform");
    assert.equal(saved.Contact, "+919876543210");
    assert.equal(saved.source_url, "https://radiance.test/contact");
    assert.deepEqual(saved.location, { city: "Goa" });
    assert.equal(saved.number_of_guest, "2");
    assert.equal(saved.status, "Open");
    assert.equal(saved.sentNotification, true);
    assert.equal(store.contacts.length, 1);
    assert.equal(notifier.sent.length, 1);
    assert.equal(notifier.sent[0]!.sourceUrl, "https://radiance.test/contact");
  });

  it("the widget: by ndid + hid, then updates; gian hears once, when phone and email are there", async () => {
    const { store, notifier, publicLeads } = setup();
    const { id } = await publicLeads.create(site({ domain: null, ndid: "n1", hid: "h2", phone: null, email: null, source: "Eazobot" }), request);
    assert.equal(store.contactUs[0]!.hId, "h2");
    assert.equal(store.contactUs[0]!.created_from, "eazbot");
    assert.equal(store.contactUs[0]!.sentNotification, false);
    assert.equal(notifier.sent.length, 0);

    await publicLeads.update(id, { phone: "98765 43210" });
    assert.equal(notifier.sent.length, 0);
    await publicLeads.update(id, { email: "k@guest.test", status: "Hot" });
    assert.equal(notifier.sent.length, 1);
    assert.equal(notifier.sent[0]!.source, "eazbot");
    assert.equal(store.contactUs[0]!.status, "Hot");
    assert.equal(store.contactUs[0]!.sentNotification, true);
    await publicLeads.update(id, { message: "late answer" });
    assert.equal(notifier.sent.length, 1);
    await assert.rejects(publicLeads.update("no-such-guest", {}), { code: "LEAD_NOT_FOUND" });
  });

  it("an unknown website or account is refused; a wrong hid falls back to the first property", async () => {
    const { store, publicLeads } = setup();
    await assert.rejects(publicLeads.create(site({ domain: "nobody" }), request), { code: "LEAD_ACCOUNT_NOT_FOUND" });
    await publicLeads.create(site({ hid: "not-theirs" }), request);
    assert.equal(store.contactUs[0]!.hId, "h1");
  });

  it("the widget's bot: seconds, null when there is none", async () => {
    const { store, publicLeads } = setup();
    store.bots.push({ ndid: "n1", hid: "h1", bot_name: "Aria", time_interval: 40_000 });
    assert.equal((await publicLeads.eazbot("n1", "h1"))?.time_interval, 40);
    assert.equal(await publicLeads.eazbot("n1", "h2"), null);
  });
});

describe("public: careers forms", () => {
  const form = (fields: Partial<PublicApplicationInput> = {}): PublicApplicationInput => ({
    ndid: null, hid: null, domain: "radiance", name: "Meera", email: "meera@job.test", phone: "9876543210", jobTitle: "Front office",
    linkedin: "https://linkedin.com/in/meera", resumeUrl: "https://drive.test/cv", experience: null, skills: null, portfolio: null,
    coverLetter: "I love hotels", address: null, expectedSalary: null, availability: null, github: null,
    sourceUrl: "https://radiance.test/careers", ...fields,
  });
  const make = () => {
    const store = new MemoryStore();
    const told = new RecordingApplications();
    return { store, told, careers: new PublicCareersService(store, told, logger, now) };
  };

  it("saves in nexon's Careers shape on the site's account, and tells the hotel", async () => {
    const { store, told, careers } = make();
    const { id } = await careers.apply(form(), request);
    const saved = store.careers.find((c) => c._id === id)!;
    assert.equal(saved.ndid, "n1");
    assert.equal(saved.hid, "h1");
    assert.equal(saved.contact, "+919876543210");
    assert.equal(saved.jobtitle, "Front office");
    assert.equal(saved.resume_url, "https://drive.test/cv");
    assert.equal(saved.cover_letter, "I love hotels");
    assert.equal(saved.status, "pending");
    assert.deepEqual(saved.created_at, NOW);
    await new Promise((done) => setImmediate(done));
    assert.equal(told.sent.length, 1);
    assert.equal(told.sent[0]!.to, "stay@radiance.test");
  });

  it("refuses the same person for the same job; another job is fine; no resume is an empty link", async () => {
    const { store, careers } = make();
    await careers.apply(form(), request);
    await assert.rejects(careers.apply(form({ email: "other@job.test" }), request), { code: "APPLICATION_EXISTS" });
    const { id } = await careers.apply(form({ jobTitle: "Chef", resumeUrl: null }), request);
    assert.equal(store.careers.find((c) => c._id === id)!.resume_url, "");
  });

  it("an unknown website is refused; a failed email never loses the application", async () => {
    const { store, told, careers } = make();
    await assert.rejects(careers.apply(form({ domain: "nobody" }), request), { code: "LEAD_ACCOUNT_NOT_FOUND" });
    told.fail = true;
    await careers.apply(form(), request);
    assert.equal(store.careers.filter((c) => c.ndid === "n1").length, 2);
  });

  it("the hotel's email: details, safe links only, replies go to the applicant", async () => {
    const sent: MailMessage[] = [];
    const mailer: Mailer = { delivers: true, send: async (m) => void sent.push(m) };
    const account = new MemoryStore().profiles[0]!;
    await new JobApplicationMailer(mailer).newApplication(account, {
      name: "Meera <b>", email: "meera@job.test", phone: "+919876543210", jobTitle: "Front office",
      linkedin: "javascript:alert(1)", resumeUrl: "https://drive.test/cv", coverLetter: null,
    });
    const mail = sent[0]!;
    assert.equal(mail.to, "stay@radiance.test");
    assert.equal(mail.replyTo, "meera@job.test");
    assert.equal(mail.subject, "New job application: Front office");
    assert.match(mail.html!, /<a href="https:\/\/drive.test\/cv">/);
    assert.doesNotMatch(mail.html!, /href="javascript/);
    assert.match(mail.html!, /Meera &lt;b&gt;/);
  });
});

describe("public: lead webhooks (Google Ads, WordPress, Webflow)", () => {
  const google = (fields: Doc = {}): Doc => ({
    google_key: "n1",
    lead_id: "L-1",
    campaign_id: 99,
    form_id: 7,
    is_test: true,
    advertiser_timestamp_micros: 1_765_880_000_000_000,
    user_column_data: [
      { column_id: "FULL_NAME", string_value: "Meera Rao" },
      { column_id: "EMAIL", string_value: "meera@guest.test" },
      { column_id: "PHONE_NUMBER", string_value: "+91 98765 43211" },
      { column_id: "CITY", string_value: "Pune" },
    ],
    ...fields,
  });

  it("Google: by ndid on the first property, or a gak_ key on its property; handed to gian as google_ads", async () => {
    const { store, notifier, webhooks } = setup();
    await webhooks.google(google(), request);
    const saved = store.contactUs[0]!;
    assert.equal(saved.ndid, "n1");
    assert.equal(saved.hId, "h1");
    assert.equal(saved.created_from, "google_ads");
    assert.equal(saved.Name, "Meera Rao");
    assert.equal(saved.Contact, "+919876543211");
    assert.equal(saved.leadId, "L-1");
    assert.equal(saved.isTest, true);
    assert.deepEqual((saved.customFields as Doc).CITY, "Pune");
    assert.ok(saved.receivedAt instanceof Date);
    assert.equal(notifier.sent[0]!.source, "google_ads");

    await webhooks.google(google({ google_key: "gak_abc", user_column_data: [{ column_id: "FIRST_NAME", string_value: "Ana" }, { column_id: "LAST_NAME", string_value: "Das" }] }), request);
    assert.equal(store.contactUs[1]!.hId, "h2");
    assert.equal(store.contactUs[1]!.Name, "Ana Das");
    await assert.rejects(webhooks.google(google({ google_key: "gak_none" }), request), { code: "LEAD_ACCOUNT_NOT_FOUND" });
    await assert.rejects(webhooks.google(google({ google_key: "nobody" }), request), { code: "LEAD_ACCOUNT_NOT_FOUND" });
  });

  it("WordPress: Elementor JSON, Elementor form post and plain labels all read; a repeat is Duplicate", async () => {
    const { store, webhooks } = setup();
    await webhooks.wordpress(
      "n1",
      null,
      {
        form: { name: "Contact us" },
        fields: {
          name: { title: "Full Name", value: "Ravi" },
          email: { title: "Email", value: "ravi@guest.test" },
          phone: { title: "Contact number", value: "9876543210" },
          dates: { title: "Travel dates", value: "20 Dec" },
        },
      },
      request,
    );
    const first = store.contactUs[0]!;
    assert.equal(first.Name, "Ravi");
    assert.equal(first.Contact, "+919876543210");
    assert.equal(first.source_url, "Contact us");
    assert.deepEqual(first.other_details, { travel_dates: "20 Dec" });
    assert.equal(first.status, "Open");
    assert.equal(first.created_from, "webform");

    await webhooks.wordpress(
      "n1",
      "h2",
      { "fields[a][title]": "Name", "fields[a][value]": "Ravi", "fields[b][title]": "Phone", "fields[b][value]": "98765 43210", "form[name]": "Popup" },
      request,
    );
    assert.equal(store.contactUs[1]!.hId, "h2");
    assert.equal(store.contactUs[1]!.status, "Duplicate");
    assert.equal(store.contactUs[1]!.source_url, "Popup");

    await webhooks.wordpress("n1", null, { "Your Name": "Zoya", "Your Email": "z@guest.test", Message: "hi" }, request);
    assert.equal(store.contactUs[2]!.Name, "Zoya");
    assert.equal(store.contactUs[2]!.Email, "z@guest.test");
    assert.equal(store.contactUs[2]!.status, "Open");
    await assert.rejects(webhooks.wordpress("nobody", null, {}, request), { code: "LEAD_ACCOUNT_NOT_FOUND" });
  });

  it("Webflow: numbered labels, mailto emails, page link, ?hid=", async () => {
    const { store, webhooks } = setup();
    await webhooks.webflow(
      "n1",
      "h2",
      {
        triggerType: "form_submission",
        payload: {
          name: "Contact Form",
          pageUrl: "https://hotel.test/",
          data: { "Name 2": "Lina", "Email 3": "[l@guest.test](mailto:l@guest.test)", "Phone Number 2": "9876500000", "Wellness Offers 2": "Spa" },
        },
      },
      request,
    );
    const saved = store.contactUs[0]!;
    assert.equal(saved.hId, "h2");
    assert.equal(saved.Name, "Lina");
    assert.equal(saved.Email, "l@guest.test");
    assert.equal(saved.Contact, "+919876500000");
    assert.equal(saved.source_url, "https://hotel.test/");
    assert.deepEqual(saved.other_details, { wellness_offers_2: "Spa" });
  });

  it("form answers: the first matching label wins; others are kept", () => {
    const p = new FormAnswers({ "Mobile Number": "1", "First choice": "x" }).person();
    assert.equal(p.phone, "1");
    assert.equal(p.name, "");
    assert.deepEqual(p.others, { first_choice: "x" });
  });

  it("status: the old link shows only where it brought leads, until the hotel ticks 'moved'", async () => {
    const { store, webhooks } = setup();
    // gian's old Google webhook (no request_metadata) and old WordPress contact; nothing from Webflow
    store.contactUs.push({ ndid: "n1", hId: "h1", created_from: "google_ads", leadId: "x" });
    store.contacts.push({ ndid: "n1", added_from: "wordpress", phone: "1" });
    // a lead through the new Google link does not count as old
    await webhooks.google(google(), request);
    const first = await webhooks.status(owner, "h1");
    assert.deepEqual(first, { google: { usedOld: true, movedAt: null }, wordpress: { usedOld: true, movedAt: null }, webflow: { usedOld: false, movedAt: null } });

    const moved = await webhooks.setMoved(owner, "h1", "google", true);
    assert.equal(moved.google.movedAt, NOW.toISOString());
    assert.equal(store.moves[0]!.by, "owner@hotel.test");
    assert.equal((await webhooks.setMoved(owner, "h1", "google", false)).google.movedAt, null);

    await assert.rejects(webhooks.setMoved(member([]), "h1", "wordpress", true), { code: "PERMISSION_DENIED" });
    assert.equal((await webhooks.setMoved(member(["enquiriesManagement"]), "h1", "wordpress", true)).wordpress.movedAt, NOW.toISOString());
    await assert.rejects(webhooks.status(member([]), "h2"), { code: "PROPERTY_ACCESS_DENIED" });
  });
});
