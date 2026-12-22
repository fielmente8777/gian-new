import { BaseRoutes } from "../../../shared/http/base-routes.js";
import type { AdminZohoBooksExtrasController } from "../controllers/admin-zoho-books-extras.controller.js";
import {
  BooksApplyCreditDto,
  BooksCreditNoteParamsDto,
  BooksCreditNotesQueryDto,
  BooksExpenseParamsDto,
  BooksExpensesQueryDto,
  BooksExtrasReasonDto,
  BooksNewCreditNoteDto,
  BooksNewExpenseDto,
  BooksRangeQueryDto,
  BooksRecurringParamsDto,
  BooksRecurringQueryDto,
  BooksRefundDto,
  extrasItemSchema,
  extrasPageSchema,
} from "../dtos/admin-zoho-books-extras.dto.js";
import type { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";

const ACTION_ERRORS = {
  404: "CLIENT_NOT_FOUND (not one of your clients)",
  409: "ZOHO_ACTION_NOT_ALLOWED, ZOHO_BUSY, ZOHO_NOT_CONNECTED",
  422: "ZOHO_REJECTED (Zoho's own message)",
  429: "ZOHO_RATE_LIMITED",
  503: "ZOHO_NOT_CONFIGURED",
};
const EXPENSE_ERRORS = { ...ACTION_ERRORS, 403: "COMPANY_WIDE_ONLY (staff limited to some clients)" };

/**
 * /api/v1/admin/zoho/books/*: credit notes, recurring invoices and expenses. billing.view sees
 * them; billing.manage acts (logged). Expenses only for staff who see every client.
 */
export class AdminZohoBooksExtrasRoutes extends BaseRoutes {
  constructor(c: AdminZohoBooksExtrasController, auth: AdminAuthenticateMiddleware) {
    super("/admin/zoho/books", { tag: "Admin Zoho Books dashboard" });
    const view = auth.require("billing.view");
    const manage = auth.require("billing.manage");

    this.get(
      "/extras/status",
      { summary: "When credit notes, recurring invoices and expenses were last read from Zoho", response: { schema: extrasItemSchema } },
      view,
      c.state,
    );

    // ─── credit notes
    this.get(
      "/credit-notes",
      {
        summary: "Credit notes, filtered, with open credit totals",
        query: BooksCreditNotesQueryDto,
        response: { schema: extrasPageSchema },
      },
      view,
      c.creditNotes,
    );
    this.post(
      "/credit-notes",
      {
        summary: "Make a credit note in Zoho",
        description:
          "For a customer, one line per reason, GST optional. With applyToInvoiceId, the credit pays that invoice " +
          "straight away (as much as both allow); if that step fails the credit note stays and applyError says why. Logged.",
        body: BooksNewCreditNoteDto,
        response: { status: 201, schema: extrasItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.createCreditNote,
    );
    this.post(
      "/credit-notes/:creditNoteId/apply",
      {
        summary: "Use credit on an invoice of the same customer",
        description: "At most the credit left and what is due. A plan invoice that becomes paid renews the plan. Logged.",
        params: BooksCreditNoteParamsDto,
        body: BooksApplyCreditDto,
        response: { schema: extrasItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.applyCreditNote,
    );
    this.post(
      "/credit-notes/:creditNoteId/refunds",
      {
        summary: "Pay credit back to the customer",
        description: "From a bank or cash account (GET /refund-accounts). At most the credit left. Logged.",
        params: BooksCreditNoteParamsDto,
        body: BooksRefundDto,
        response: { status: 201, schema: extrasItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.refundCreditNote,
    );
    this.post(
      "/credit-notes/:creditNoteId/void",
      {
        summary: "Void a credit note none of which was used",
        params: BooksCreditNoteParamsDto,
        body: BooksExtrasReasonDto,
        response: { schema: extrasItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.voidCreditNote,
    );
    this.get(
      "/refund-accounts",
      { summary: "Bank and cash accounts a refund can be paid from", response: { schema: extrasItemSchema }, errors: ACTION_ERRORS },
      manage,
      c.refundAccounts,
    );

    // ─── recurring invoices
    this.get(
      "/recurring",
      {
        summary: "Recurring invoices, with what they bill a month and what goes out next",
        query: BooksRecurringQueryDto,
        response: { schema: extrasPageSchema },
      },
      view,
      c.recurring,
    );
    this.post(
      "/recurring/:recurringId/stop",
      {
        summary: "Stop a recurring invoice",
        description: "No more invoices from it until resumed. Needs a reason. Logged.",
        params: BooksRecurringParamsDto,
        body: BooksExtrasReasonDto,
        response: { schema: extrasItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.stopRecurring,
    );
    this.post(
      "/recurring/:recurringId/resume",
      {
        summary: "Resume a stopped recurring invoice",
        params: BooksRecurringParamsDto,
        response: { schema: extrasItemSchema },
        errors: ACTION_ERRORS,
      },
      manage,
      c.resumeRecurring,
    );

    // ─── expenses
    this.get(
      "/expenses",
      { summary: "Expenses, filtered", query: BooksExpensesQueryDto, response: { schema: extrasPageSchema }, errors: EXPENSE_ERRORS },
      view,
      c.expenses,
    );
    this.get(
      "/expenses/summary",
      {
        summary: "Spent against received: by category, and by month for the 12 months ending with `to`",
        query: BooksRangeQueryDto,
        response: { schema: extrasItemSchema },
        errors: EXPENSE_ERRORS,
      },
      view,
      c.expenseSummary,
    );
    this.get(
      "/expenses/options",
      {
        summary: "Expense categories, paid-from accounts and taxes for the Add expense form",
        response: { schema: extrasItemSchema },
        errors: EXPENSE_ERRORS,
      },
      manage,
      c.expenseOptions,
    );
    this.post(
      "/expenses",
      {
        summary: "Add an expense in Zoho",
        description: "Not in the future. Logged.",
        body: BooksNewExpenseDto,
        response: { status: 201, schema: extrasItemSchema },
        errors: EXPENSE_ERRORS,
      },
      manage,
      c.createExpense,
    );
    this.post(
      "/expenses/:expenseId/delete",
      {
        summary: "Delete an expense in Zoho",
        description: "Not one already billed to a customer. Needs a reason. Logged.",
        params: BooksExpenseParamsDto,
        body: BooksExtrasReasonDto,
        response: { schema: extrasItemSchema },
        errors: EXPENSE_ERRORS,
      },
      manage,
      c.deleteExpense,
    );
  }
}
