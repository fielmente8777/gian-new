import type { ZohoPaymentMode } from "../../../integrations/zoho/zoho-books.client.js";
import type { BillingPort, ZohoBooksInvoiceFilter, ZohoBooksInvoiceSort } from "../../billing/index.js";
import type { ProfilesPort } from "../../profiles/index.js";
import { ClientNotFoundError } from "../errors/admin.errors.js";
import type { AdminAuditAction, AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

type Books = BillingPort["zoho"]["books"];

/** A brand-new hotel for the calculator: no subscription, no payments, only public plans. */
const NEW_HOTEL = "__calculator_new_hotel__";

export interface BooksInvoiceQuery {
  status: ZohoBooksInvoiceFilter;
  search: string | null;
  from: string | null;
  to: string | null;
  customerId: string | null;
  sort: ZohoBooksInvoiceSort;
  order: "asc" | "desc";
  page: number;
  pageSize: number;
}

export interface BooksPaymentQuery {
  mode: string | null;
  search: string | null;
  from: string | null;
  to: string | null;
  customerId: string | null;
  page: number;
  pageSize: number;
}

export interface CalculatorChoice {
  /** null = price it for a new hotel */
  ndid: string | null;
  planId: string;
  cycleMonths: number;
  addonCodes: string[];
  seats: number;
  frontDeskSeats: number;
  offerCode: string | null;
}

/**
 * Billing → Zoho Books dashboard in the admin console: figures, invoices and payments from the
 * local copy of Zoho Books, the invoice actions (remind, mark sent, void, write off, record a
 * payment) and the price calculator.
 *
 * Who sees what: staff limited to some properties see only the Zoho customers linked to those
 * clients; everyone else sees the whole organisation. Every money action is logged.
 */
export class AdminZohoBooksService {
  constructor(
    private readonly billing: BillingPort,
    private readonly profiles: ProfilesPort,
    private readonly audit: AdminAuditService,
  ) {}

  private get books(): Books {
    return this.billing.zoho.books;
  }

  status() {
    return this.books.status();
  }

  async refresh(admin: AdminRecord, kind: "recent" | "full", ip?: string) {
    const status = await this.books.startRefresh(kind);
    await this.log(admin, "zoho.books_refreshed", null, { kind }, ip);
    return status;
  }

  async overview(admin: AdminRecord, range: { from: string; to: string }) {
    const customerIds = await this.customerScope(admin);
    const overview = await this.books.overview(range, customerIds);
    const names = await this.hotelsOf(overview.topCustomers.map((c) => c.customerId));
    return {
      ...overview,
      topCustomers: overview.topCustomers.map((c) => ({ ...c, client: names.get(c.customerId) ?? null })),
      status: await this.books.status(),
    };
  }

  async invoices(admin: AdminRecord, query: BooksInvoiceQuery) {
    const page = await this.books.invoices({ ...query, customerIds: await this.customerScope(admin) });
    const names = await this.hotelsOf(page.items.map((i) => i.customerId));
    return {
      total: page.total,
      page: query.page,
      pageSize: query.pageSize,
      items: page.items.map((i) => ({ ...i, client: names.get(i.customerId) ?? null })),
    };
  }

  async payments(admin: AdminRecord, query: BooksPaymentQuery) {
    const [page, modes] = await Promise.all([
      this.books.payments({ ...query, customerIds: await this.customerScope(admin) }),
      this.books.paymentModes(),
    ]);
    const names = await this.hotelsOf(page.items.map((p) => p.customerId));
    return {
      total: page.total,
      page: query.page,
      pageSize: query.pageSize,
      modes,
      items: page.items.map((p) => ({ ...p, client: names.get(p.customerId) ?? null })),
    };
  }

  async remind(admin: AdminRecord, invoiceId: string, ip?: string) {
    await this.visibleInvoice(admin, invoiceId);
    const result = await this.books.remind(invoiceId);
    await this.logInvoice(admin, "zoho.invoice_reminded", result.invoice, { to: result.to }, ip);
    return result;
  }

  async markSent(admin: AdminRecord, invoiceId: string, ip?: string) {
    await this.visibleInvoice(admin, invoiceId);
    const result = await this.books.markSent(invoiceId);
    await this.logInvoice(admin, "zoho.invoice_marked_sent", result.invoice, null, ip);
    return result;
  }

  async void(admin: AdminRecord, invoiceId: string, reason: string, ip?: string) {
    await this.visibleInvoice(admin, invoiceId);
    const result = await this.books.void(invoiceId);
    await this.logInvoice(admin, "zoho.invoice_voided", result.invoice, { reason, totalPaise: result.invoice.totalPaise }, ip);
    return result;
  }

  async writeOff(admin: AdminRecord, invoiceId: string, reason: string, ip?: string) {
    await this.visibleInvoice(admin, invoiceId);
    const result = await this.books.writeOff(invoiceId);
    await this.logInvoice(admin, "zoho.invoice_written_off", result.invoice, { reason, amountPaise: result.amountPaise }, ip);
    return result;
  }

  async recordPayment(
    admin: AdminRecord,
    invoiceId: string,
    input: { amountPaise: number; date: string; mode: ZohoPaymentMode; referenceNumber: string; note: string },
    ip?: string,
  ) {
    await this.visibleInvoice(admin, invoiceId);
    const result = await this.books.recordPayment(invoiceId, {
      amountPaise: input.amountPaise,
      date: input.date,
      mode: input.mode,
      referenceNumber: input.referenceNumber,
      description: input.note || `Recorded from the Eazotel admin console by ${admin.email}`,
    });
    await this.logInvoice(
      admin,
      "zoho.payment_recorded",
      result.invoice,
      { amountPaise: input.amountPaise, date: input.date, mode: input.mode, reference: input.referenceNumber, paymentId: result.paymentId },
      ip,
    );
    return result;
  }

  /**
   * The billing calculator: the exact price the dashboard would charge, for a client (their
   * renewal, plan change credit and offers count) or for a new hotel.
   */
  async quote(admin: AdminRecord, choice: CalculatorChoice) {
    const ndid = choice.ndid ? (await this.visibleClient(admin, choice.ndid)).ndid : NEW_HOTEL;
    return this.billing.checkout.quote(
      { ndid, email: admin.email, isAdmin: false, staffEmail: admin.email },
      {
        planId: choice.planId,
        cycleMonths: choice.cycleMonths,
        addonCodes: choice.addonCodes,
        seats: choice.seats,
        frontDeskSeats: choice.frontDeskSeats,
        offerCode: choice.offerCode,
      },
    );
  }

  /** null = every customer; otherwise the Zoho customers linked to the clients this person holds */
  private async customerScope(admin: AdminRecord): Promise<string[] | null> {
    const scope = AdminPermissions.propertyScope(admin);
    if (!scope) return null;
    const links = await this.billing.zoho.customers.links();
    return links.filter((l) => scope.has(l.ndid)).map((l) => l.contactId);
  }

  /** Zoho customer → the client it is linked to, with the hotel's name */
  private async hotelsOf(customerIds: string[]): Promise<Map<string, { ndid: string; hotelName: string | null }>> {
    const wanted = new Set(customerIds.filter(Boolean));
    const out = new Map<string, { ndid: string; hotelName: string | null }>();
    if (!wanted.size) return out;
    const links = (await this.billing.zoho.customers.links()).filter((l) => wanted.has(l.contactId));
    for (const link of links) {
      const profile = await this.profiles.findByNdid(link.ndid);
      out.set(link.contactId, { ndid: link.ndid, hotelName: profile?.hotelName ?? link.contactName });
    }
    return out;
  }

  /** a scoped staff member may act only on invoices of their own clients (else: not found) */
  private async visibleInvoice(admin: AdminRecord, invoiceId: string): Promise<void> {
    const customerIds = await this.customerScope(admin);
    if (!customerIds) return;
    const invoice = await this.books.invoice(invoiceId);
    if (!invoice || !customerIds.includes(invoice.customerId)) throw new ClientNotFoundError();
  }

  private async visibleClient(admin: AdminRecord, ndid: string) {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(ndid)) throw new ClientNotFoundError();
    const profile = await this.profiles.findByNdid(ndid);
    if (!profile) throw new ClientNotFoundError();
    return profile;
  }

  private async logInvoice(
    admin: AdminRecord,
    action: AdminAuditAction,
    invoice: { invoiceId: string; number: string; customerId: string; customerName: string },
    details: Record<string, unknown> | null,
    ip?: string,
  ) {
    const client = (await this.hotelsOf([invoice.customerId])).get(invoice.customerId);
    await this.log(
      admin,
      action,
      client?.ndid ?? null,
      { invoice: invoice.number, invoiceId: invoice.invoiceId, zohoCustomer: invoice.customerName, ...details },
      ip,
    );
  }

  private log(
    admin: AdminRecord,
    action: AdminAuditAction,
    ndid: string | null,
    details: Record<string, unknown> | null,
    ip?: string,
  ) {
    return this.audit.record({ action, actorId: admin.id, actorEmail: admin.email, targetId: ndid, details, ip });
  }
}
