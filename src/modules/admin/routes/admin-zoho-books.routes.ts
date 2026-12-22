import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminZohoBooksController } from "../controllers/admin-zoho-books.controller.js";
import {
  BooksInvoiceParamsDto,
  BooksInvoicesQueryDto,
  booksItemSchema,
  BooksOverviewQueryDto,
  booksPageSchema,
  BooksPaymentsQueryDto,
  BooksQuoteDto,
  BooksReasonDto,
  BooksRecordPaymentDto,
  BooksRefreshDto,
  booksStatusSchema,
} from "../dtos/admin-zoho-books.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

const NOT_READY = { 503: "ZOHO_NOT_CONFIGURED", 409: "ZOHO_NOT_CONNECTED, ZOHO_BUSY" };
const ACTION_ERRORS = {
  404: "CLIENT_NOT_FOUND",
  409: "ZOHO_ACTION_NOT_ALLOWED, ZOHO_BUSY, ZOHO_NOT_CONNECTED",
  422: "ZOHO_REJECTED (Zoho's own message)",
  429: "ZOHO_RATE_LIMITED",
  503: "ZOHO_NOT_CONFIGURED",
};

/**
 * /api/v1/admin/zoho/books/*: the Zoho Books dashboard. billing.view sees the figures, invoices,
 * payments and the calculator; billing.manage refreshes the copy and acts on invoices (logged).
 */
export class AdminZohoBooksRoutes extends BaseRoutes {
  constructor(c: AdminZohoBooksController, auth: AdminAuthenticateMiddleware) {
    super("/admin/zoho/books", { tag: "Admin Zoho Books dashboard" });
    const view = auth.require("billing.view");
    const manage = auth.require("billing.manage");

    this.get(
      "/status",
      { summary: "How fresh the local copy of Zoho Books is", response: { schema: booksStatusSchema } },
      view,
      c.status,
    );
    this.post(
      "/refresh",
      {
        summary: "Read Zoho Books again now",
        description:
          "Runs in the background and answers at once; poll /status. Also runs by itself every 30 minutes (everything once a day). One at a time.",
        body: BooksRefreshDto,
        response: { schema: booksStatusSchema },
        errors: NOT_READY,
      },
      manage,
      c.refresh,
    );
    this.get(
      "/overview",
      {
        summary: "Invoiced, collected, outstanding, overdue, GST, monthly, aging, top customers",
        description: "From the local copy. Outstanding, overdue and aging are as of today; the rest are for from–to.",
        query: BooksOverviewQueryDto,
        response: { schema: booksPageSchema },
      },
      view,
      c.overview,
    );
    this.get(
      "/invoices",
      { summary: "Every Zoho invoice, filtered", query: BooksInvoicesQueryDto, response: { schema: booksPageSchema } },
      view,
      c.invoices,
    );
    this.get(
      "/payments",
      { summary: "Every Zoho customer payment, filtered", query: BooksPaymentsQueryDto, response: { schema: booksPageSchema } },
      view,
      c.payments,
    );
    this.post(
      "/invoices/:invoiceId/remind",
      {
        summary: "Send Zoho's payment reminder email",
        description: "To the customer's contacts in Zoho, with Zoho's reminder text. Once per invoice per 12 hours. Logged.",
        params: BooksInvoiceParamsDto,
        response: { schema: booksItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.remind,
    );
    this.post(
      "/invoices/:invoiceId/mark-sent",
      {
        summary: "Mark a draft as sent",
        params: BooksInvoiceParamsDto,
        response: { schema: booksItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.markSent,
    );
    this.post(
      "/invoices/:invoiceId/void",
      {
        summary: "Void an invoice nothing was paid on",
        description: "Needs a reason. Logged.",
        params: BooksInvoiceParamsDto,
        body: BooksReasonDto,
        response: { schema: booksItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.void,
    );
    this.post(
      "/invoices/:invoiceId/write-off",
      {
        summary: "Write off what is still due",
        description: "Needs a reason. Logged.",
        params: BooksInvoiceParamsDto,
        body: BooksReasonDto,
        response: { schema: booksItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.writeOff,
    );
    this.post(
      "/invoices/:invoiceId/payments",
      {
        summary: "Record money received for an invoice",
        description:
          "At most what is still due, not in the future. When the invoice is then paid and is a plan invoice, the plan renews. Logged.",
        params: BooksInvoiceParamsDto,
        body: BooksRecordPaymentDto,
        response: { status: 201, schema: booksItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.recordPayment,
    );
    this.post(
      "/quote",
      {
        summary: "Billing calculator: the dashboard's exact price",
        description: "For a client (their renewal, change credit and offers count) or, with ndid null, a new hotel. Nothing is saved.",
        body: BooksQuoteDto,
        response: { schema: booksItemSchema },
        errors: { 404: "CLIENT_NOT_FOUND", 400: "PLAN_NOT_AVAILABLE" },
      },
      view,
      c.quote,
    );
  }
}
