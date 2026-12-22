import type { Request, Response } from "express";

import { BaseController } from "../../../shared/http/base-controller.js";
import type { BooksQuoteBody, BooksRecordPaymentBody } from "../dtos/admin-zoho-books.dto.js";
import { AdminAuthenticateMiddleware } from "../middlewares/admin-authenticate.middleware.js";
import type {
  AdminZohoBooksService,
  BooksInvoiceQuery,
  BooksPaymentQuery,
} from "../services/admin-zoho-books.service.js";

/** /api/v1/admin/zoho/books: the admin console's Zoho Books dashboard. */
export class AdminZohoBooksController extends BaseController {
  constructor(private readonly books: AdminZohoBooksService) {
    super();
  }

  async status(_req: Request, res: Response): Promise<void> {
    this.ok(res, await this.books.status());
  }

  async refresh(req: Request, res: Response): Promise<void> {
    const { kind } = req.body as { kind: "recent" | "full" };
    this.ok(res, await this.books.refresh(AdminAuthenticateMiddleware.of(req), kind, req.ip));
  }

  async overview(req: Request, res: Response): Promise<void> {
    const range = req.validated?.query as { from: string; to: string };
    this.ok(res, await this.books.overview(AdminAuthenticateMiddleware.of(req), range));
  }

  async invoices(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.books.invoices(AdminAuthenticateMiddleware.of(req), req.validated?.query as BooksInvoiceQuery));
  }

  async payments(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.books.payments(AdminAuthenticateMiddleware.of(req), req.validated?.query as BooksPaymentQuery));
  }

  async remind(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.books.remind(AdminAuthenticateMiddleware.of(req), this.invoiceId(req), req.ip));
  }

  async markSent(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.books.markSent(AdminAuthenticateMiddleware.of(req), this.invoiceId(req), req.ip));
  }

  async void(req: Request, res: Response): Promise<void> {
    const { reason } = req.body as { reason: string };
    this.ok(res, await this.books.void(AdminAuthenticateMiddleware.of(req), this.invoiceId(req), reason, req.ip));
  }

  async writeOff(req: Request, res: Response): Promise<void> {
    const { reason } = req.body as { reason: string };
    this.ok(res, await this.books.writeOff(AdminAuthenticateMiddleware.of(req), this.invoiceId(req), reason, req.ip));
  }

  async recordPayment(req: Request, res: Response): Promise<void> {
    this.created(
      res,
      await this.books.recordPayment(
        AdminAuthenticateMiddleware.of(req),
        this.invoiceId(req),
        req.body as BooksRecordPaymentBody,
        req.ip,
      ),
    );
  }

  async quote(req: Request, res: Response): Promise<void> {
    this.ok(res, await this.books.quote(AdminAuthenticateMiddleware.of(req), req.body as BooksQuoteBody));
  }

  private invoiceId(req: Request): string {
    return (req.validated?.params as { invoiceId: string }).invoiceId;
  }
}
