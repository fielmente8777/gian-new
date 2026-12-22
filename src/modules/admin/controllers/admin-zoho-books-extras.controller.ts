import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type {
  BooksNewCreditNoteBody,
  BooksNewExpenseBody,
  BooksRefundBodyDto,
} from "../dtos/admin-zoho-books-extras.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type {
  AdminZohoBooksExtrasService,
  BooksCreditNoteQuery,
  BooksExpenseQuery,
  BooksRecurringQuery,
} from "../services/admin-zoho-books-extras.service.js";

/** /api/v1/admin/zoho/books: credit notes, recurring invoices and expenses. */
export class AdminZohoBooksExtrasController extends BaseController {
  constructor(private readonly extras: AdminZohoBooksExtrasService) {
    super();
  }

  async state(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.extras.state());
  }

  // credit notes
  async creditNotes(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.extras.creditNotes(this.admin(req), req.validated?.query as BooksCreditNoteQuery));
  }

  async createCreditNote(req: Request, res: Response): Promise<void> {
    this.created(res, await this.extras.createCreditNote(this.admin(req), req.body as BooksNewCreditNoteBody, req.ip));
  }

  async applyCreditNote(req: Request, res: Response): Promise<void> {
    const { invoiceId, amountPaise } = req.body as { invoiceId: string; amountPaise: number };
    this.ok(res, await this.extras.applyCreditNote(this.admin(req), this.param(req, "creditNoteId"), invoiceId, amountPaise, req.ip));
  }

  async refundCreditNote(req: Request, res: Response): Promise<void> {
    this.created(
      res,
      await this.extras.refundCreditNote(this.admin(req), this.param(req, "creditNoteId"), req.body as BooksRefundBodyDto, req.ip),
    );
  }

  async voidCreditNote(req: Request, res: Response): Promise<void> {
    const { reason } = req.body as { reason: string };
    this.ok(res, await this.extras.voidCreditNote(this.admin(req), this.param(req, "creditNoteId"), reason, req.ip));
  }

  async refundAccounts(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.extras.refundAccounts());
  }

  // recurring invoices
  async recurring(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.extras.recurring(this.admin(req), req.validated?.query as BooksRecurringQuery));
  }

  async stopRecurring(req: Request, res: Response): Promise<void> {
    const { reason } = req.body as { reason: string };
    this.ok(res, await this.extras.stopRecurring(this.admin(req), this.param(req, "recurringId"), reason, req.ip));
  }

  async resumeRecurring(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.extras.resumeRecurring(this.admin(req), this.param(req, "recurringId"), req.ip));
  }

  // expenses
  async expenses(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.extras.expenses(this.admin(req), req.validated?.query as BooksExpenseQuery));
  }

  async expenseSummary(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.extras.expenseSummary(this.admin(req), req.validated?.query as { from: string; to: string }));
  }

  async expenseOptions(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.extras.expenseOptions(this.admin(req)));
  }

  async createExpense(req: Request, res: Response): Promise<void> {
    this.created(res, await this.extras.createExpense(this.admin(req), req.body as BooksNewExpenseBody, req.ip));
  }

  async deleteExpense(req: Request, res: Response): Promise<void> {
    const { reason } = req.body as { reason: string };
    this.ok(res, await this.extras.deleteExpense(this.admin(req), this.param(req, "expenseId"), reason, req.ip));
  }

  private admin(req: Request) {
    return AdminAuthenticateMiddleware.of(req);
  }

  private param(req: Request, name: "creditNoteId" | "recurringId" | "expenseId"): string {
    return (req.validated?.params as Record<string, string>)[name]!;
  }
}
