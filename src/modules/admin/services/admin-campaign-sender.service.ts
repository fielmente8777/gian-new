import { UnprocessableError } from "../../../shared/errors/http-errors.js";
import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import { ClientNotFoundError, PropertyNotFoundError } from "../errors/admin.errors.js";
import type { CampaignSenderRepository, SesSenderRecord } from "../repositories/campaign-sender.repository.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import { AdminPermissions } from "./admin-permissions.service.js";

/**
 * Who a property's email campaigns come from. gian picks the sender in this order
 * (utils/sendCampaignMail.ts CampaignMailer): a verified Amazon sender, else the hotel's
 * own mailbox, else "Hotel via Eazotel" <support@eazotel.com>.
 */
export interface CampaignSender {
  hid: string;
  name: string | null;
  via: "ses" | "mailbox" | "eazotel";
  /** the address guests see in From */
  fromEmail: string;
  displayName: string | null;
  status: string | null;
  /**
   * Addresses the From can change to without a new verification: any address @domain when
   * Amazon has the whole domain. null = it cannot be changed here (mailbox: its login; an
   * address whose domain is not verified: only that address).
   */
  changeableDomain: string | null;
}

const EMAIL = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/;

/** The From address of a client's email campaigns, per property, and changing it (Amazon senders). */
export class AdminCampaignSenderService {
  constructor(
    private readonly senders: CampaignSenderRepository,
    private readonly profiles: Pick<ProfilesPort, "findByNdid">,
    private readonly audit: AdminAuditService,
  ) {}

  async list(admin: AdminRecord, ndid: string): Promise<CampaignSender[]> {
    const { profile, properties } = await this.findVisible(admin, ndid);
    const hids = properties.map((p) => p.hid);
    const [ses, mailboxes] = await Promise.all([this.senders.ses(profile.ndid, hids), this.senders.mailboxes(profile.ndid, hids)]);

    return properties.map(({ hid, name }) => {
      const amazon = ses.find((s) => s.hid === hid && s.status === "verified");
      if (amazon) {
        return {
          hid,
          name,
          via: "ses",
          fromEmail: amazon.fromEmail,
          displayName: amazon.displayName || null,
          status: amazon.status,
          changeableDomain: AdminCampaignSenderService.verifiedDomain(amazon),
        };
      }
      const mailbox = mailboxes.find((m) => m.hid === hid);
      if (mailbox) {
        return {
          hid,
          name,
          via: "mailbox",
          fromEmail: mailbox.email,
          displayName: mailbox.displayName || null,
          status: mailbox.status || null,
          changeableDomain: null,
        };
      }
      return { hid, name, via: "eazotel", fromEmail: "support@eazotel.com", displayName: null, status: null, changeableDomain: null };
    });
  }

  /** Changes the From address (and name) of a property's verified Amazon sender. Logged. */
  async change(
    admin: AdminRecord,
    ndid: string,
    hid: string,
    input: { fromEmail: string; displayName?: string | undefined },
    ip?: string,
  ): Promise<CampaignSender[]> {
    const { profile, properties } = await this.findVisible(admin, ndid);
    if (!properties.some((p) => p.hid === hid)) throw new PropertyNotFoundError();

    const [sender] = await this.senders.ses(profile.ndid, [hid]);
    if (!sender || sender.status !== "verified") {
      throw new UnprocessableError(
        "This property does not send through Amazon. Its campaigns come from its own mailbox or from Eazotel; the hotel changes that on its dashboard.",
        { code: "NO_AMAZON_SENDER" },
      );
    }

    const fromEmail = input.fromEmail.trim().toLowerCase();
    if (!EMAIL.test(fromEmail)) throw new UnprocessableError("Enter a valid email address.", { code: "INVALID_EMAIL" });
    const domain = AdminCampaignSenderService.verifiedDomain(sender);
    if (fromEmail !== sender.fromEmail && !(domain && AdminCampaignSenderService.onDomain(fromEmail, domain))) {
      throw new UnprocessableError(
        domain
          ? `The From address must end with @${domain}.`
          : `Amazon has only verified ${sender.identity}. To send from another address, the hotel verifies it (or its domain) on its dashboard.`,
        { code: "FROM_NOT_VERIFIED" },
      );
    }

    const displayName = input.displayName === undefined ? undefined : input.displayName.trim().slice(0, 120);
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (fromEmail !== sender.fromEmail) changes.fromEmail = { from: sender.fromEmail, to: fromEmail };
    if (displayName !== undefined && displayName !== sender.displayName) changes.displayName = { from: sender.displayName, to: displayName };

    if (Object.keys(changes).length) {
      await this.senders.setSesFrom(profile.ndid, hid, {
        fromEmail,
        ...(displayName !== undefined ? { displayName } : {}),
      });
      await this.audit.record({
        action: "client.campaign_sender_changed",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        targetEmail: profile.hotelEmail,
        changes,
        details: { hotelName: profile.hotelName, hid, property: properties.find((p) => p.hid === hid)?.name ?? null },
        ip: ip ?? null,
      });
    }
    return this.list(admin, ndid);
  }

  /** The domain Amazon has verified as a whole for this sender, or null when only one address is. */
  static verifiedDomain(sender: Pick<SesSenderRecord, "kind" | "identity" | "status" | "dkimStatus">): string | null {
    if (sender.status !== "verified") return null;
    if (sender.kind === "domain") return sender.identity || null;
    // an address: gian also added its domain to Amazon; DKIM SUCCESS means the domain is verified too
    return sender.dkimStatus === "SUCCESS" ? sender.identity.split("@")[1] || null : null;
  }

  static onDomain(email: string, domain: string): boolean {
    const at = email.split("@")[1] ?? "";
    return at === domain || at.endsWith("." + domain);
  }

  private async findVisible(admin: AdminRecord, ndid: string): Promise<{ profile: ProfileRecord; properties: { hid: string; name: string | null }[] }> {
    const scope = AdminPermissions.propertyScope(admin);
    if (scope && !scope.has(ndid)) throw new ClientNotFoundError();
    const profile = await this.profiles.findByNdid(ndid);
    if (!profile) throw new ClientNotFoundError();
    const allowed = scope?.get(ndid);
    const properties = profile.properties
      .filter((p) => !allowed || allowed.has(p.hid))
      .map((p) => ({ hid: p.hid, name: p.name }));
    return { profile, properties };
  }
}
