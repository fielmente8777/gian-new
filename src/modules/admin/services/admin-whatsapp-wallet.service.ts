import { ConflictError, NotFoundError, UnprocessableError } from "../../../shared/errors/http-errors.js";
import type { ProfileRecord, ProfilesPort } from "../../profiles/index.js";
import type { AdjustWalletBody } from "../dtos/admin-whatsapp-wallet.dto.js";
import { ClientNotFoundError } from "../errors/admin.errors.js";
import type { AdminRecord } from "../types/admin.types.js";
import type {
  WalletAdjustment,
  WalletChannel,
  WalletHistoryLine,
  WhatsappWalletAccount,
  WhatsappWalletStore,
} from "../types/whatsapp-wallet.types.js";
import { AdminPermissions } from "./admin-permissions.service.js";
import type { AdminAuditService } from "./admin-audit.service.js";

const LIST_LIMIT = 500;
const HISTORY_LIMIT = 30;

export interface WalletAccountView extends WhatsappWalletAccount {
  hotelName: string | null;
  propertyName: string | null;
  /** at or below the number's low-balance mark: gian warns the hotel there */
  low: boolean;
}

export interface ClientWalletView {
  ndid: string;
  hotelName: string | null;
  accounts: WalletAccountView[];
  history: WalletHistoryLine[];
}

export interface AdjustWalletView {
  adjustment: WalletAdjustment;
  replayed: boolean;
  account: WalletAccountView | null;
}

/**
 * Staff add to or take from a client's WhatsApp balance, from the admin console or from the hotel
 * dashboard while switched into the client. Needs `whatsapp.wallet`; admins who see only their
 * assigned properties can change only those clients (anyone else gets "not found"). Every change
 * is in the activity log with the balance before and after.
 */
export class AdminWhatsappWalletService {
  constructor(
    private readonly store: WhatsappWalletStore,
    private readonly profiles: ProfilesPort,
    private readonly audit: AdminAuditService,
  ) {}

  /** every WhatsApp number this person may see, lowest balance first */
  async list(admin: AdminRecord): Promise<{ items: WalletAccountView[] }> {
    const scope = AdminPermissions.propertyScope(admin);
    const accounts = await this.store.accounts(scope ? [...scope.keys()] : null, LIST_LIMIT);
    const names = await this.names([...new Set(accounts.map((a) => a.ndid))]);
    return { items: accounts.map((a) => AdminWhatsappWalletService.view(a, names.get(a.ndid) ?? null)) };
  }

  async client(admin: AdminRecord, ndid: string): Promise<ClientWalletView> {
    const profile = await this.visible(admin, ndid);
    const [accounts, history] = await Promise.all([
      this.store.accountsOf(profile.ndid),
      this.store.history(profile.ndid, HISTORY_LIMIT),
    ]);
    return {
      ndid: profile.ndid,
      hotelName: profile.hotelName,
      accounts: accounts.map((a) => AdminWhatsappWalletService.view(a, profile)),
      history,
    };
  }

  async adjust(
    admin: AdminRecord,
    ndid: string,
    body: AdjustWalletBody,
    via: WalletChannel,
    ip?: string,
  ): Promise<AdjustWalletView> {
    const profile = await this.visible(admin, ndid);
    const result = await this.store.adjust({
      key: body.idempotencyKey,
      ndid: profile.ndid,
      accountId: body.accountId,
      direction: body.direction,
      amount: body.amount,
      reason: body.reason,
      by: { id: admin.id, email: admin.email },
      via,
    });

    switch (result.status) {
      case "no_account":
        throw new NotFoundError("This client has no such WhatsApp number", { code: "WHATSAPP_ACCOUNT_NOT_FOUND" });
      case "not_enough":
        throw new UnprocessableError(`The balance is only ₹${result.balance}: it can't go below zero`, {
          code: "WHATSAPP_BALANCE_TOO_LOW",
        });
      case "busy":
        throw new ConflictError("This change is being saved. Refresh in a moment.", { code: "DUPLICATE_REQUEST" });
      case "key_reused":
        throw new ConflictError("This request key was used for another change", { code: "DUPLICATE_REQUEST" });
    }

    const { adjustment } = result;
    if (result.status === "applied") {
      await this.audit.record({
        action: adjustment.direction === "add" ? "whatsapp.wallet_added" : "whatsapp.wallet_removed",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        targetEmail: profile.hotelEmail ?? null,
        changes: { balance: { from: adjustment.balanceBefore, to: adjustment.balanceAfter } },
        details: {
          hotelName: profile.hotelName,
          hid: adjustment.hid,
          phone: adjustment.phone,
          amount: adjustment.amount,
          reason: adjustment.reason,
          via,
          adjustmentId: adjustment.id,
        },
        ip: ip ?? null,
      });
    }
    const account = (await this.store.accountsOf(profile.ndid)).find((a) => a.accountId === body.accountId);
    return {
      adjustment,
      replayed: result.status === "replayed",
      account: account ? AdminWhatsappWalletService.view(account, profile) : null,
    };
  }

  /** the client, if this person may see it; otherwise the same "not found" as a missing one */
  private async visible(admin: AdminRecord, ndid: string): Promise<ProfileRecord> {
    const profile = await this.profiles.findByNdid(ndid);
    const scope = AdminPermissions.propertyScope(admin);
    if (!profile || (scope && !scope.has(profile.ndid))) throw new ClientNotFoundError();
    return profile;
  }

  private async names(ndids: string[]): Promise<Map<string, ProfileRecord>> {
    if (ndids.length === 0) return new Map();
    const page = await this.profiles.list({ ndids, limit: ndids.length });
    return new Map(page.items.map((p) => [p.ndid, p]));
  }

  private static view(account: WhatsappWalletAccount, profile: ProfileRecord | null): WalletAccountView {
    return {
      ...account,
      hotelName: profile?.hotelName ?? null,
      propertyName: profile?.properties.find((p) => p.hid === account.hid)?.name ?? null,
      low: account.wallet.balance <= account.wallet.lowBalanceThreshold,
    };
  }
}
