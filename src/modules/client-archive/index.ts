// Public API of the client-archive module. Other modules import from here only.
export { ClientArchiveModule } from "./client-archive.module.js";
export type {
  ArchivedClient,
  ArchivedCollection,
  ArchivedProperty,
  DeletionList,
  DeletionListFilter,
  DeletionListItem,
  ClientArchivePort,
  ClientTrashPort,
  TrashedClient,
  CollectionCount,
  DeletionMeta,
  DeletionPreview,
  DeletionResult,
} from "./types/client-archive.types.js";
