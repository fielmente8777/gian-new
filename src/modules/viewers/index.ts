// Public API of the viewers module. Other modules import from here only.
export { ViewersModule, type ViewersModuleDeps } from "./viewers.module.js";
export { viewersConfig, type ViewersConfig } from "./config/viewers.config.js";
export {
  VIEWER_EMAIL_DOMAIN,
  MAX_VIEWERS_PER_CLIENT,
  MAX_VIEWERS_PER_ADD,
  LOGIN_ID_MAX,
} from "./constants/viewer-login.js";
export type {
  AddViewersResult,
  NewViewerInput,
  ViewerAccess,
  ViewerActor,
  ViewersPage,
  ViewersPort,
  ViewerView,
  ViewerWithPassword,
} from "./types/viewers.types.js";
export { VIEWER_AREA_IDS, VIEWER_AREAS, type ViewerAreaId } from "./constants/viewer-areas.js";
