// Public API of the meta-pages module. Other modules import from here only.
export { MetaPagesModule } from "./meta-pages.module.js";
export { MetaPagesService, type LeadgenUnsubscriber } from "./services/meta-pages.service.js";
export { MetaPageOwnership, type PropertyPage, type MetaDisconnectPlan, type MetaSignInPlan } from "./services/meta-page-ownership.js";
export { MetaSyncFailedError, MetaTokenMissingError } from "./errors/meta-pages.errors.js";
export type {
  GraphPage,
  MetaConnectionRecord,
  MetaDisconnectResult,
  MetaSignIn,
  MetaSignInResult,
  MetaGraph,
  MetaPageRecord,
  MetaPagesPort,
  PageConnectionDocumentView,
  PageConnectionStore,
  PageInConnection,
  PageLink,
  StoredPage,
  SyncResult,
} from "./types/meta-pages.types.js";
