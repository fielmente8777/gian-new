// Public API of the guest-requests (GRM) module. Other modules import from here only.
export { GuestRequestsModule, type GuestRequestsModuleDeps } from "./guest-requests.module.js";
export { guestRequestsConfig, type GuestRequestsConfig } from "./config/guest-requests.config.js";
export type { GuestRequestsStore } from "./types/guest-requests.types.js";
