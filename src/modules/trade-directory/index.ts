// Public API of the trade-directory module. Other modules import from here only.
export { TradeDirectoryModule, type TradeDirectoryModuleDeps, type TradeDirectoryPort } from "./trade-directory.module.js";
export { tradeDirectoryConfig, type TradeDirectoryConfig } from "./config/trade-directory.config.js";
export * from "./dtos/trade-directory.dto.js";
export * from "./errors/trade-directory.errors.js";
export type { PoolQuery, Selection, BulkAction } from "./repositories/partner.repository.js";
export type { NewCategory } from "./services/category-catalog.js";
export type { OutreachCredits, HotelLookup } from "./services/outreach.service.js";
export { PartnerView } from "./services/partner-view.js";
export * from "./types/trade-directory.types.js";
