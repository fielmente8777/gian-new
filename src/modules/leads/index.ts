// Public API of the leads module. Other modules import from here only.
export { LeadsModule, type LeadsModuleDeps } from "./leads.module.js";
export { leadsConfig, type LeadsConfig } from "./config/leads.config.js";
export type { LeadNotifier, LeadsStore } from "./types/leads.types.js";
export { LeadListModule, type LeadListModuleDeps } from "./lead-list.module.js";
export type { LeadView, LeadPage } from "./types/lead-list.types.js";
