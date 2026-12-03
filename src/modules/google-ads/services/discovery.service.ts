import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { DirectoryEntry, DirectoryStore, StoredConnection } from "../types/google-ads.types.js";
import { Gaql } from "./gaql.js";
import type { GoogleAccess } from "./google-access.js";

/** a Google login that opens more than this many accounts directly is cut off here */
const MAX_TOP_LEVEL = 100;
/** a short pause between Google calls of one check, to stay far under Google's per-minute limits */
const PAUSE_MS = 250;

export interface DiscoveryResult {
  /** non-manager accounts this sign-in reaches */
  accounts: number;
  managers: number;
  added: number;
  /** accounts Google no longer lists for this sign-in (kept, marked missing) */
  missing: number;
  /** top-level accounts Google refused to describe, with the reason */
  skipped: { customerId: string; reason: string }[];
}

type Entry = Omit<DirectoryEntry, "connectionId" | "missing" | "seenAt">;

/**
 * "Check accounts": asks Google which Google Ads accounts a sign-in can reach and saves the list
 * in google_ads_directory. A manager account is opened once and lists everything under it (any
 * depth) in one query; those accounts are reached through it (login-customer-id). Calls go one
 * after another with a short pause, so even an agency login stays well under Google's limits.
 */
export class DiscoveryService {
  constructor(
    private readonly google: GoogleAccess,
    private readonly directory: DirectoryStore,
    private readonly markChecked: (connectionId: string, accountCount: number) => Promise<void>,
    private readonly logger: Logger,
    private readonly pause: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async discover(connection: StoredConnection): Promise<DiscoveryResult> {
    const topLevel = (
      await this.google.use(connection, null, (api, auth) => api.accessibleCustomers(auth.accessToken))
    ).slice(0, MAX_TOP_LEVEL);

    const found = new Map<string, Entry>();
    const skipped: { customerId: string; reason: string }[] = [];
    const errors: unknown[] = [];

    for (const id of topLevel) {
      try {
        const [row] = await this.google.use(connection, id, (api, auth) => api.search(auth, id, Gaql.customer));
        const manager = Gaql.bool(Gaql.get(row, "customer.manager"));
        if (!manager) {
          // reached directly; a direct route wins over one through a manager
          found.set(id, DiscoveryService.entry(connection, row, "customer", id, []));
        } else {
          found.set(id, { ...DiscoveryService.entry(connection, row, "customer", id, []), manager: true });
          const clients = await this.google.use(connection, id, (api, auth) =>
            api.search(auth, id, Gaql.customerClients),
          );
          for (const client of clients) {
            const clientId = Gaql.id(Gaql.get(client, "customerClient.id"));
            if (!clientId || clientId === id) continue;
            const existing = found.get(clientId);
            if (existing && existing.loginCustomerId === clientId) continue; // already direct
            found.set(clientId, DiscoveryService.entry(connection, client, "customerClient", id, [id]));
          }
        }
      } catch (err) {
        errors.push(err);
        skipped.push({ customerId: id, reason: GoogleAdsApiError.words(err) });
        this.logger.warn(
          { connectionId: connection.id, customerId: id, err: GoogleAdsApiError.words(err) },
          "google ads: account not readable",
        );
      }
      await this.pause(PAUSE_MS);
    }

    // Google refused every account: say the reason that matters (the project's access level or
    // the sign-in before "this one account is cancelled"), keep it on the sign-in, change nothing
    if (found.size === 0 && errors.length) {
      const reason = GoogleAdsApiError.mostImportant(errors);
      if (reason instanceof GoogleAdsApiError) await this.google.record(connection, reason);
      throw reason;
    }

    const entries = [...found.values()];
    const { added, missing } = await this.directory.replaceForConnection(connection.id, entries);
    const accounts = entries.filter((e) => !e.manager).length;
    await this.markChecked(connection.id, accounts);
    return { accounts, managers: entries.length - accounts, added, missing, skipped };
  }

  private static entry(
    connection: StoredConnection,
    row: unknown,
    prefix: "customer" | "customerClient",
    loginCustomerId: string,
    managerPath: string[],
  ): Entry {
    const id = Gaql.id(Gaql.get(row, `${prefix}.id`)) ?? loginCustomerId;
    return {
      connectionKind: connection.kind,
      customerId: id,
      name: Gaql.str(Gaql.get(row, `${prefix}.descriptiveName`)),
      currency: Gaql.str(Gaql.get(row, `${prefix}.currencyCode`)),
      timeZone: Gaql.str(Gaql.get(row, `${prefix}.timeZone`)),
      manager: Gaql.bool(Gaql.get(row, `${prefix}.manager`)),
      testAccount: Gaql.bool(Gaql.get(row, `${prefix}.testAccount`)),
      status: Gaql.str(Gaql.get(row, `${prefix}.status`)),
      loginCustomerId,
      managerPath,
    };
  }
}
