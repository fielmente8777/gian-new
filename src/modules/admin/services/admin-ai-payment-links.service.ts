import type { AiPaymentLinkService, LinkContacts, PaymentLinkRecord, SendResult } from "../../billing/index.js";
import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import type {
  CreatePaymentLinkBody,
  PaymentLinkListQuery,
  SendPaymentLinkBody,
} from "../dtos/admin-ai-credits.dto.js";
import { ClientNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

/**
 * The console's AI wallet payment links (credits.manage). Staff see and make links only for
 * their assigned clients, like every other client action; a link for anyone else is "not found".
 * Making, sending and cancelling are written to admin_audit_logs (the Activity screen).
 */
export class AdminAiPaymentLinksService {
  constructor(
    private readonly links: AiPaymentLinkService,
    private readonly profiles: ProfilesPort,
    private readonly audit: AdminAuditService,
  ) {}

  async list(admin: AdminRecord, query: PaymentLinkListQuery) {
    const scope = AdminPermissions.propertyScope(admin);
    if (query.ndid) await this.visible(admin, query.ndid);
    const page = await this.links.list({
      limit: query.limit,
      ...(query.ndid ? { ndid: query.ndid } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.before ? { before: query.before } : {}),
    });
    return {
      items: scope ? page.items.filter((l) => scope.has(l.ndid)) : page.items,
      nextCursor: page.nextCursor,
      configured: this.links.configured,
      whatsappReady: this.links.whatsappReady,
    };
  }

  async contacts(admin: AdminRecord, ndid: string): Promise<LinkContacts> {
    const profile = await this.visible(admin, ndid);
    return this.links.contacts(profile.ndid);
  }

  async create(admin: AdminRecord, body: CreatePaymentLinkBody, ip?: string): Promise<PaymentLinkRecord> {
    const profile = await this.visible(admin, body.ndid);
    const link = await this.links.create({
      ndid: profile.ndid,
      ...(body.packageId ? { packageId: body.packageId } : { amount: body.amount! }),
      expiresInDays: body.expiresInDays,
      ...(body.note ? { note: body.note } : {}),
      by: admin.email,
    });
    await this.record(admin, "credits.payment_link_created", profile, {
      linkId: link.linkId,
      packageName: link.packageName,
      credits: link.credits,
      totalPaise: link.totalPaise,
    }, ip);
    return link;
  }

  async send(admin: AdminRecord, id: string, body: SendPaymentLinkBody, ip?: string): Promise<{ results: SendResult[]; link: PaymentLinkRecord }> {
    const link = await this.owned(admin, id);
    const results = await this.links.send(link.id, body.channel, body.to, admin.email);
    const profile = await this.profiles.findByNdid(link.ndid);
    await this.record(admin, "credits.payment_link_sent", profile, {
      linkId: link.linkId,
      channel: body.channel,
      sent: results.filter((r) => r.ok).map((r) => r.to),
      failed: results.filter((r) => !r.ok).map((r) => r.to),
    }, ip);
    return { results, link: await this.links.get(link.id) };
  }

  async refresh(admin: AdminRecord, id: string): Promise<PaymentLinkRecord> {
    const link = await this.owned(admin, id);
    return this.links.refresh(link.id);
  }

  async cancel(admin: AdminRecord, id: string, ip?: string): Promise<PaymentLinkRecord> {
    const link = await this.owned(admin, id);
    const after = await this.links.cancel(link.id);
    if (after.status === "cancelled") {
      await this.record(admin, "credits.payment_link_cancelled", await this.profiles.findByNdid(link.ndid), { linkId: link.linkId }, ip);
    }
    return after;
  }

  private async owned(admin: AdminRecord, id: string): Promise<PaymentLinkRecord> {
    const link = await this.links.get(id);
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(link.ndid)) throw new ClientNotFoundError();
    return link;
  }

  private async visible(admin: AdminRecord, ndid: string): Promise<ProfileRecord> {
    const profile = await this.profiles.findByNdid(ndid);
    const scope = AdminPermissions.propertyScope(admin);
    if (!profile || (scope && !scope.has(profile.ndid))) throw new ClientNotFoundError();
    return profile;
  }

  private record(
    admin: AdminRecord,
    action: Parameters<AdminAuditService["record"]>[0]["action"],
    client: ProfileRecord | null,
    details: Record<string, unknown>,
    ip?: string,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: admin.id,
      actorEmail: admin.email,
      targetId: client?.ndid ?? null,
      targetEmail: client?.hotelEmail ?? null,
      changes: null,
      details: client ? { hotelName: client.hotelName, ...details } : details,
      ip: ip ?? null,
    });
  }
}
