import { BaseRoutes } from "../../../shared/http/base-routes.js";
import {
  AccessBulkDecisionDto,
  AccessDecisionDto,
  AccessSegmentsDto,
  AnalyzeImportDto,
  CategoryParamsDto,
  CreateCategoryDto,
  UpdateCategoryDto,
  AccessListQueryDto,
  AccessParamsDto,
  AdminBulkDto,
  AdminExportDto,
  AdminListQueryDto,
  AdminPoolQueryDto,
  BulkDeleteDto,
  ImportParamsDto,
  ImportRowsDto,
  MergePartnerDto,
  OutreachListQueryDto,
  OutreachParamsDto,
  PartnerBodyDto,
  PartnerParamsDto,
  PartnerStatusDto,
  StartImportDto,
} from "../../trade-directory/index.js";
import type { AdminTradeDirectoryController } from "../controllers/admin-trade-directory.controller.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

/**
 * /api/v1/admin/trade-directory/*. Every route needs `trade_directory.manage` (advanced; super
 * admins have it). `pool`: shared (Eazotel's list), clients (every client's own), client (one
 * client's, with `ndid`), all.
 */
export class AdminTradeDirectoryRoutes extends BaseRoutes {
  constructor(c: AdminTradeDirectoryController, auth: AdminAuthenticateMiddleware) {
    super("/admin/trade-directory", { tag: "Admin Trade Directory" });
    const manage = auth.require("trade_directory.manage");

    this.get("/partners", { summary: "A page of contacts, in full (cursor paging)", query: AdminListQueryDto }, manage, c.list);
    this.get("/facets", { summary: "Counts by category, state, city and channel", query: AdminPoolQueryDto }, manage, c.facets);
    this.get("/partners/:id", { summary: "One contact, with who added it", params: PartnerParamsDto }, manage, c.get);
    this.post(
      "/partners",
      {
        summary: "Add one contact (to the shared list, or to a client's list with pool=client&ndid=)",
        description: "Merged into a saved partner when it is the same one. Logged.",
        query: AdminPoolQueryDto,
        body: PartnerBodyDto,
        response: { status: 201 },
      },
      manage,
      c.add,
    );
    this.patch("/partners/:id", { summary: "Edit a contact. Logged.", params: PartnerParamsDto, body: PartnerBodyDto }, manage, c.edit);
    this.get(
      "/partners/:id/related",
      {
        summary: "The contacts in the same list sharing a phone, email or agency name (review screen)",
        params: PartnerParamsDto,
      },
      manage,
      c.related,
    );
    this.post(
      "/partners/:id/merge",
      {
        summary: "Fold this contact into another of the same list (fills gaps, adds phones/emails), then delete it. Logged.",
        params: PartnerParamsDto,
        body: MergePartnerDto,
        errors: { 400: "MERGE_NOT_ALLOWED", 404: "PARTNER_NOT_FOUND" },
      },
      manage,
      c.merge,
    );
    this.put(
      "/partners/:id/status",
      { summary: "active / review / hidden (hidden: clients never see it). Logged.", params: PartnerParamsDto, body: PartnerStatusDto },
      manage,
      c.setStatus,
    );
    this.delete("/partners/:id", { summary: "Delete a contact. Logged.", params: PartnerParamsDto, response: { status: 204 } }, manage, c.remove);
    this.post("/partners/bulk-delete", { summary: "Delete many contacts. Logged.", query: AdminPoolQueryDto, body: BulkDeleteDto }, manage, c.removeMany);

    this.post(
      "/partners/bulk",
      {
        summary: "A bulk action on the ticked contacts (ids) or everything matching a filter. Logged.",
        description:
          "approve (contacts under review only: active, review reasons cleared), hide / show (to clients), restore (undo clients' " +
          "hide / delete), delete (for good). At most 60,000 rows per call.",
        query: AdminPoolQueryDto,
        body: AdminBulkDto,
        errors: { 422: "TOO_MANY_SELECTED" },
      },
      manage,
      c.bulk,
    );
    this.post(
      "/partners/export",
      {
        summary: "A page (≤ 1,000) of contacts in full, to export as Excel / CSV / PDF. Logged on the first page.",
        description: "Ticked ids or a filter; pass `nextCursor` as `after` for the next page.",
        query: AdminPoolQueryDto,
        body: AdminExportDto,
      },
      manage,
      c.exportPage,
    );

    this.get("/categories", { summary: "Every category, with its detection words" }, manage, c.categories);
    this.post(
      "/categories",
      { summary: "Add a category (or get the one with that name). Logged.", body: CreateCategoryDto, response: { status: 201 } },
      manage,
      c.createCategory,
    );
    this.patch("/categories/:key", { summary: "Rename a category, change its words, colour or icon. Logged.", params: CategoryParamsDto, body: UpdateCategoryDto }, manage, c.updateCategory);
    this.post(
      "/imports/analyze",
      {
        summary: "What a sheet is: its category (or a new kind) and what each column holds",
        description: "The import AI (OPENAI_API_KEY) on the header and up to 8 rows, phones and emails masked; without the key, the header rules.",
        body: AnalyzeImportDto,
      },
      manage,
      c.analyzeImport,
    );

    this.get("/imports", { summary: "Recent imports, every list" }, manage, c.listImports);
    this.post(
      "/imports",
      { summary: "Start a file or link import. Logged.", query: AdminPoolQueryDto, body: StartImportDto, response: { status: 201 } },
      manage,
      c.startImport,
    );
    this.post("/imports/:importId/rows", { summary: "Send up to 500 rows of a file import", params: ImportParamsDto, body: ImportRowsDto }, manage, c.importRows);
    this.get("/imports/:importId", { summary: "An import's progress", params: ImportParamsDto }, manage, c.getImport);
    this.post("/imports/:importId/cancel", { summary: "Stop an import", params: ImportParamsDto }, manage, c.cancelImport);

    this.get("/access", { summary: "Clients' access requests, with the pending count", query: AccessListQueryDto }, manage, c.access);
    // before /access/:ndid so "bulk" is not read as an ndid
    this.post(
      "/access/bulk",
      {
        summary: "Approve, reject or revoke many clients' access at once (up to 500). Logged per client.",
        description: "Only clients already on the access list; ones already in that state are skipped.",
        body: AccessBulkDecisionDto,
      },
      manage,
      c.decideAccessMany,
    );
    this.get(
      "/access/:ndid",
      {
        summary: "One client's access (status none when it never asked), for the client page",
        params: AccessParamsDto,
      },
      manage,
      c.accessOf,
    );
    this.put(
      "/access/:ndid",
      {
        summary: "Approve, reject or revoke a client's access. Logged.",
        description:
          "With approved, `segments` limits the client to those categories (e.g. only travel agents). Works for a client " +
          "that never asked (staff give access on request of its POC or manager); `note` says why.",
        params: AccessParamsDto,
        body: AccessDecisionDto,
      },
      manage,
      c.decideAccess,
    );
    this.put(
      "/access/:ndid/categories",
      {
        summary: "Change which categories of the directory a client may use. Logged.",
        description: "null or [] = every category. Their lists and campaigns change at once.",
        params: AccessParamsDto,
        body: AccessSegmentsDto,
        errors: { 404: "ACCESS_NOT_FOUND" },
      },
      manage,
      c.setAccessCategories,
    );

    this.get("/outreach", { summary: "Every client's campaigns, newest first", query: OutreachListQueryDto }, manage, c.outreach);
    this.post(
      "/outreach/:campaignId/cancel",
      { summary: "Stop a client's campaign; unsent credits go back. Logged.", params: OutreachParamsDto },
      manage,
      c.cancelOutreach,
    );
  }
}
