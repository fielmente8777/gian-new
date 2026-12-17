// Public API of the accounts module. Other modules import from here only.
export { AccountsModule, type AccountsModuleDeps } from "./accounts.module.js";
export { accountsConfig, type AccountsConfig } from "./config/accounts.config.js";
export type { AccountResult, AccountStore, NewAccountInput, NewPropertyInput } from "./types/accounts.types.js";
