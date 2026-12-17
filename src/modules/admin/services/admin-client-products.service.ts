import type { ProfileRecord } from "../../profiles/index.js";
import type { SubscriptionsPort } from "../../subscriptions/index.js";
import { CLIENT_PRODUCTS, type ClientProductKey } from "../constants/client-products.js";
import type { ClientProductsRecord, ClientProductsStore } from "../repositories/client-products.repository.js";
import type { AdminRecord } from "../types/admin.types.js";
import type { AdminAuditService } from "./admin-audit.service.js";
import type { AdminClientsService } from "./admin-clients.service.js";
import type { ListKind } from "./admin-test-accounts.js";

const PAGE = 100;
const MAX_CLIENTS = 2000;

/** One client on the Products screen. */
export interface ClientProductsRow {
  ndid: string;
  hotelName: string | null;
  properties: { hid: string; name: string | null }[];
  plan: string | null;
  /** ACTIVE, TRIAL, EXPIRED, CANCELLED; null = no subscription */
  status: string | null;
  /** add-on app codes on the subscription that have not ended */
  paidApps: string[];
  /** what staff ticked */
  products: ClientProductKey[];
  note: string;
  updatedAt: Date | null;
  updatedBy: string | null;
}

export interface ClientProductsPage {
  products: typeof CLIENT_PRODUCTS;
  clients: ClientProductsRow[];
}

/**
 * The console's Products screen: which Eazotel products each client really uses, ticked by
 * staff. A record only. It never turns anything on or off for the hotel; the plan and add-on
 * apps keep doing that. Next to the ticks the screen shows the plan and paid add-ons, so staff
 * see "Enterprise, but not using the booking engine" at a glance.
 *
 * Same scope as the Clients screen: real clients by default, test accounts under `test`, only
 * the clients someone holds, never the trash.
 */
export class AdminClientProductsService {
  constructor(
    private readonly clients: Pick<AdminClientsService, "list" | "get">,
    private readonly subscriptions: Pick<SubscriptionsPort, "list">,
    private readonly store: ClientProductsStore,
    private readonly audit: AdminAuditService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(admin: AdminRecord, kind: ListKind): Promise<ClientProductsPage> {
    const profiles: ProfileRecord[] = [];
    let after: string | undefined;
    do {
      const page = await this.clients.list(admin, { kind, limit: PAGE, ...(after ? { after } : {}) });
      profiles.push(...page.items);
      after = page.nextCursor ?? undefined;
    } while (after && profiles.length < MAX_CLIENTS);

    const ndids = profiles.map((p) => p.ndid);
    const [records, subs] = await Promise.all([
      this.store.find(ndids),
      ndids.length
        ? this.subscriptions.list({ page: 1, pageSize: ndids.length, sort: "hotel", order: "asc", ndids })
        : Promise.resolve({ items: [] }),
    ]);
    const recordOf = new Map(records.map((r) => [r.ndid, r]));
    const subOf = new Map(subs.items.map((s) => [s.ndid, s]));
    const now = this.now();

    const clients = profiles.map((p): ClientProductsRow => {
      const rec = recordOf.get(p.ndid);
      const sub = subOf.get(p.ndid);
      return {
        ndid: p.ndid,
        hotelName: p.hotelName,
        properties: p.properties.map((x) => ({ hid: x.hid, name: x.name })),
        plan: sub?.plan?.name ?? p.plan?.name ?? null,
        status: sub?.status ?? null,
        paidApps: [...new Set((sub?.apps ?? []).filter((a) => a.code && a.endDate > now).map((a) => a.code!))],
        products: rec?.products ?? [],
        note: rec?.note ?? "",
        updatedAt: rec?.updatedAt ?? null,
        updatedBy: rec?.updatedBy ?? null,
      };
    });
    clients.sort((a, b) => (a.hotelName ?? "").localeCompare(b.hotelName ?? "", "en", { sensitivity: "base" }));
    return { products: CLIENT_PRODUCTS, clients };
  }

  async save(
    admin: AdminRecord,
    ndid: string,
    input: { products: ClientProductKey[]; note: string },
    ip?: string,
  ): Promise<ClientProductsRecord> {
    // the same "not found" as every client screen when the client is outside someone's properties
    const { profile } = await this.clients.get(admin, ndid);
    const [before] = await this.store.find([profile.ndid]);
    const products = CLIENT_PRODUCTS.map((p) => p.key).filter((k) => input.products.includes(k));
    const note = input.note.trim();
    const saved = await this.store.save(profile.ndid, products, note, admin.email, this.now());

    const added = products.filter((k) => !(before?.products ?? []).includes(k));
    const removed = (before?.products ?? []).filter((k) => !products.includes(k));
    const noteChanged = (before?.note ?? "") !== note;
    if (added.length || removed.length || noteChanged) {
      await this.audit.record({
        action: "client.products_changed",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: profile.ndid,
        targetEmail: profile.hotelEmail,
        changes: {
          products: { from: before?.products ?? [], to: products },
          ...(noteChanged ? { note: { from: before?.note ?? "", to: note } } : {}),
        },
        details: { hotelName: profile.hotelName, added, removed },
        ip,
      });
    }
    return saved;
  }
}
