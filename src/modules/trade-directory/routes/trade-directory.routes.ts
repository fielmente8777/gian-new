import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AuthenticateMiddleware } from "../../auth/index.js";
import type { TradeDirectoryController } from "../controllers/trade-directory.controller.js";
import {
  AccessRequestDto,
  BulkDeleteDto,
  ClientListQueryDto,
  ClientPoolQueryDto,
  CreateOutreachDto,
  DirectoryEditDto,
  HideContactsDto,
  ImportParamsDto,
  ImportRowsDto,
  OutreachParamsDto,
  OutreachPreviewDto,
  PartnerBodyDto,
  PartnerParamsDto,
  StartImportDto,
  WhatsappContactsQueryDto,
} from "../dtos/trade-directory.dto.js";

/** /api/v1/trade-directory/*: the hotel dashboard's Trade Directory page. */
export class TradeDirectoryRoutes extends BaseRoutes {
  constructor(c: TradeDirectoryController, auth: AuthenticateMiddleware) {
    super("/trade-directory", { tag: "Trade Directory" });
    const signedIn = auth.require();

    this.get("/access", { summary: "This client's access to Eazotel's directory (none / pending / approved …)" }, signedIn, c.access);
    this.post(
      "/access/request",
      {
        summary: "Ask for access to Eazotel's directory",
        description: "Approved at once when TRADE_DIRECTORY_AUTO_APPROVE is on; otherwise staff approve it in the console.",
        body: AccessRequestDto,
      },
      signedIn,
      c.requestAccess,
    );

    this.get(
      "/partners",
      {
        summary: "A page of contacts (cursor paging)",
        description:
          "pool=directory: Eazotel's list, contacts masked (needs approved access). pool=mine: the client's own " +
          "contacts in full. Pass `nextCursor` as `after` for the next page; `total` comes on the first page only.",
        query: ClientListQueryDto,
        errors: { 403: "DIRECTORY_ACCESS_REQUIRED" },
      },
      signedIn,
      c.list,
    );
    this.get(
      "/whatsapp-contacts",
      {
        summary: "The client's own contacts WhatsApp can reach (name + number), for its WhatsApp campaign",
        description:
          "Only the client's own list (never Eazotel's directory), only Indian mobiles, not opted out. At most 10,000. " +
          "?segments=travel_agent,yoga_retreat narrows it.",
        query: WhatsappContactsQueryDto,
      },
      signedIn,
      c.whatsappContacts,
    );
    this.get("/categories", { summary: "The categories (label, colour, icon), in their order" }, signedIn, c.categories);
    this.get("/facets", { summary: "Counts by category, state, city and channel", query: ClientPoolQueryDto }, signedIn, c.facets);
    this.get(
      "/partners/:id",
      { summary: "One contact (masked when it is from Eazotel's directory)", params: PartnerParamsDto, errors: { 404: "PARTNER_NOT_FOUND" } },
      signedIn,
      c.get,
    );
    this.post(
      "/partners",
      {
        summary: "Add one contact to the client's own list",
        description: "If it is the same partner as a saved one (same email, phone, or agency + city), it is merged instead.",
        body: PartnerBodyDto,
        response: { status: 201 },
        errors: { 400: "PARTNER_EMPTY" },
      },
      signedIn,
      c.add,
    );
    this.patch(
      "/partners/:id",
      { summary: "Edit one of the client's own contacts", params: PartnerParamsDto, body: PartnerBodyDto, errors: { 404: "PARTNER_NOT_FOUND" } },
      signedIn,
      c.edit,
    );
    this.patch(
      "/directory/:id",
      {
        summary: "Correct a contact of Eazotel's directory",
        description:
          "Names, place, category; numbers and emails can only be added. Live for everyone at once; the contact goes " +
          "to staff review with who changed it (hotel and person).",
        params: PartnerParamsDto,
        body: DirectoryEditDto,
        errors: { 403: "DIRECTORY_ACCESS_REQUIRED, DIRECTORY_EDIT_OFF (TRADE_DIRECTORY_CLIENT_EDIT is off)", 404: "PARTNER_NOT_FOUND" },
      },
      signedIn,
      c.editDirectory,
    );
    this.delete(
      "/partners/:id",
      {
        summary: "Delete one of the client's own contacts (for this client only)",
        description: "The row is kept and only hidden from this client; Eazotel staff see who deleted it and delete it for good.",
        params: PartnerParamsDto,
        response: { status: 204 },
      },
      signedIn,
      c.remove,
    );
    this.post(
      "/partners/bulk-delete",
      { summary: "Delete many of the client's own contacts (hidden from this client; staff delete for good)", body: BulkDeleteDto },
      signedIn,
      c.removeMany,
    );
    this.post(
      "/partners/hide",
      { summary: "Hide contacts from this client's lists (Eazotel's directory or its own); other clients are not affected", body: HideContactsDto },
      signedIn,
      c.hide,
    );
    this.post("/partners/unhide", { summary: "Show again directory contacts this client hid", body: HideContactsDto }, signedIn, c.unhide);

    this.get("/imports", { summary: "The client's recent imports" }, signedIn, c.listImports);
    this.post(
      "/imports",
      {
        summary: "Start an import into the client's own contacts",
        description:
          "kind=file: then send the rows with POST /imports/:id/rows (the browser reads the Excel / CSV). " +
          "kind=link: a Google Sheet shared as \"Anyone with the link\" or a .csv link, read by the server; poll GET /imports/:id.",
        body: StartImportDto,
        response: { status: 201 },
        errors: { 400: "BAD_SHEET_LINK", 409: "IMPORT_BUSY", 429: "IMPORT_SERVER_BUSY" },
      },
      signedIn,
      c.startImport,
    );
    this.post(
      "/imports/:importId/rows",
      {
        summary: "Send up to 500 rows of a file import",
        description: "`headers` = the sheet's first row; `last: true` on the final batch.",
        params: ImportParamsDto,
        body: ImportRowsDto,
        errors: { 404: "IMPORT_NOT_FOUND", 409: "IMPORT_CLOSED" },
      },
      signedIn,
      c.importRows,
    );
    this.get("/imports/:importId", { summary: "An import's progress and counts", params: ImportParamsDto }, signedIn, c.getImport);
    this.post("/imports/:importId/cancel", { summary: "Stop an import", params: ImportParamsDto }, signedIn, c.cancelImport);

    this.get("/outreach/options", { summary: "Which channels work, their credit cost, WhatsApp templates" }, signedIn, c.outreachOptions);
    this.post(
      "/outreach/preview",
      { summary: "How many of the picked contacts a channel reaches, and the credits", body: OutreachPreviewDto },
      signedIn,
      c.preview,
    );
    this.post(
      "/outreach",
      {
        summary: "Send an email or WhatsApp to the picked contacts",
        description:
          "Credits are taken now; messages go out in the background, paced, and what can't be sent is refunded. " +
          "Placeholders: {{agency}}, {{person}}, {{hotel}}.",
        body: CreateOutreachDto,
        response: { status: 201 },
        errors: { 403: "DIRECTORY_ACCESS_REQUIRED", 422: "CHANNEL_NOT_READY, NO_RECIPIENTS, NOT_ENOUGH_CREDITS", 429: "OUTREACH_BUSY" },
      },
      signedIn,
      c.createOutreach,
    );
    this.get("/outreach", { summary: "The client's campaigns, newest first" }, signedIn, c.listOutreach);
    this.post(
      "/outreach/:campaignId/cancel",
      { summary: "Stop a campaign; credits for the unsent part come back", params: OutreachParamsDto, errors: { 404: "OUTREACH_NOT_FOUND" } },
      signedIn,
      c.cancelOutreach,
    );
  }
}
