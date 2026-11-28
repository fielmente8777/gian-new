import type { BillingPort } from "../../billing/index.js";
import { ClientNotFoundError } from "../errors/admin.errors.js";
import type { AdminAuditEntry, AdminAuditStore, AdminRecord, SubscriptionRenewal } from "../types/admin.types.js";
import { AdminPermissions } from "./admin-permissions.service.js";

/** Renewals shown on the client page; older ones are rarely needed there. */
const LIMIT = 50;

type PaymentItem = Awaited<ReturnType<BillingPort["reports"]["payments"]>>["items"][number];

/**
 * When a client's subscription was renewed, and for which period. The subscription itself keeps
 * only the current end date (and its first start), so the history is put together from:
 *   - staff renewals: the activity log's `subscription.renewed` lines (old and new end date; since
 *     2026-11-28 also the exact period and months);
 *   - paid purchases and renewals: the payments, which carry their own period.
 */
export class AdminSubscriptionHistoryService {
  constructor(
    private readonly auditLog: AdminAuditStore,
    private readonly billing: BillingPort,
  ) {}

  async renewals(admin: AdminRecord, ndid: string): Promise<SubscriptionRenewal[]> {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(ndid)) throw new ClientNotFoundError();

    const [lines, payments] = await Promise.all([
      this.auditLog.listForTarget(ndid, ["subscription.renewed"], LIMIT),
      this.billing.reports.payments({ page: 1, pageSize: LIMIT, ndid, status: "SUCCESS" }),
    ]);
    return [
      ...lines.map((line) => AdminSubscriptionHistoryService.fromStaff(line)),
      ...payments.items.map((payment) => AdminSubscriptionHistoryService.fromPayment(payment)),
    ]
      .sort((a, b) => b.at.getTime() - a.at.getTime())
      .slice(0, LIMIT);
  }

  private static fromStaff(line: AdminAuditEntry): SubscriptionRenewal {
    const details = line.details ?? {};
    const end = line.changes?.endDate;
    const previousEnd = AdminSubscriptionHistoryService.date(end?.from);
    // lines before 2026-11-28 have only the end dates: the period then started at the old end,
    // or on the day of the renewal when it had already ended
    const periodStart =
      AdminSubscriptionHistoryService.date(details.periodStart) ??
      (previousEnd && previousEnd > line.at ? previousEnd : line.at);
    return {
      at: line.at,
      source: "staff",
      kind: "renew",
      by: line.actorEmail,
      periodStart,
      periodEnd: AdminSubscriptionHistoryService.date(details.periodEnd) ?? AdminSubscriptionHistoryService.date(end?.to),
      previousEnd,
      plan: typeof line.changes?.plan?.to === "string" ? line.changes.plan.to : null,
      months: typeof details.months === "number" ? details.months : null,
      note: typeof details.note === "string" && details.note.trim() ? details.note : null,
      orderId: null,
    };
  }

  private static fromPayment(p: PaymentItem): SubscriptionRenewal {
    return {
      at: p.appliedAt ?? p.paidAt ?? p.createdAt,
      source: "payment",
      kind: p.kind,
      by: p.createdBy,
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      previousEnd: null,
      plan: p.quote?.plan.name ?? p.terms?.planCode ?? null,
      months: p.terms?.cycleMonths ?? null,
      note: null,
      orderId: p.orderId,
    };
  }

  /** ISO dates and the log's "YYYY-MM-DD" days; anything else is null. */
  private static date(value: unknown): Date | null {
    if (value instanceof Date) return value;
    if (typeof value !== "string" || Number.isNaN(Date.parse(value))) return null;
    return new Date(value);
  }
}
