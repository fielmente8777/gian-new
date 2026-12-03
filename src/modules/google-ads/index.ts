// Public API of the google-ads module. Other modules import from here only.
export { GoogleAdsModule, type GoogleAdsModuleDeps } from "./google-ads.module.js";
export {
  StaffGoogleAdsService,
  type AccountFilter,
  type StaffAccountRow,
} from "./services/staff-google-ads.service.js";
export { ManageService, type NewSearchCampaign } from "./services/manage.service.js";
export {
  newCampaign,
  customerId as customerIdSchema,
  adsId as adsIdSchema,
  listQuery as listQuerySchema,
} from "./dtos/google-ads.dto.js";
export * from "./errors/google-ads.errors.js";
export type {
  AccountLink,
  Actor,
  BreakdownLevel,
  ConnectionRecord,
  LinkTarget,
  SyncRun,
} from "./types/google-ads.types.js";
