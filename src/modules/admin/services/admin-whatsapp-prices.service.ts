import type { ProfilesPort } from "../../profiles/index.js";
import type { SavePricesBody } from "../dtos/admin-whatsapp-prices.dto.js";
import type { AdminRecord } from "../types/admin.types.js";
import {
  PRICE_CATEGORIES,
  type PriceCategory,
  type PriceSheet,
  type PriceTable,
  type WhatsappPricesStore,
} from "../types/whatsapp-prices.types.js";
import { AdminPermissions } from "./admin-permissions.service.js";
import type { AdminAuditService } from "./admin-audit.service.js";

const round = (n: number) => Math.round(n * 100) / 100 + 0;
const round4 = (n: number) => Math.round(n * 10_000) / 10_000 + 0;

export interface PriceLine {
  category: PriceCategory;
  client: number;
  meta: number;
  /** rupees Eazotel keeps per message */
  margin: number;
  /** margin as a share of Meta's price (50 = 50%); null when Meta charges nothing */
  marginPct: number | null;
}

export interface UsageClientLine {
  ndid: string;
  hotelName: string | null;
  messages: number;
  charged: number;
  metaCost: number;
  margin: number;
  byType: { category: string; messages: number; charged: number; metaCost: number }[];
}

/**
 * The console's WhatsApp prices: the sheet with each type's margin, saving new prices (logged),
 * and a month's charges against Meta's cost per client. Admins limited to their assigned
 * properties see only those clients in the report.
 */
export class AdminWhatsappPricesService {
  /** Meta's India rates in rupees; the same defaults as gian's WhatsappPrices */
  static readonly META_DEFAULT: PriceTable = {
    marketing: 0.7846,
    utility: 0.115,
    authentication: 0.115,
    authentication_international: 0.115,
    service: 0.145,
  };
  static readonly DEFAULT_MARKUP = 1.5;
  static readonly CLIENT_DEFAULT: PriceTable = {
    ...(Object.fromEntries(
      PRICE_CATEGORIES.map((c) => [c, round(AdminWhatsappPricesService.META_DEFAULT[c] * AdminWhatsappPricesService.DEFAULT_MARKUP)]),
    ) as PriceTable),
    marketing: 1,
  };
  /** gian reads the sheet with this cache: a change reaches sending within it */
  static readonly APPLIES_WITHIN_SECONDS = 60;

  constructor(
    private readonly store: WhatsappPricesStore,
    private readonly profiles: ProfilesPort,
    private readonly audit: AdminAuditService,
  ) {}

  static fill(saved: Partial<PriceTable> | undefined, fallback: PriceTable): PriceTable {
    return Object.fromEntries(
      PRICE_CATEGORIES.map((c) => {
        const v = saved?.[c];
        return [c, typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback[c]];
      }),
    ) as PriceTable;
  }

  static lines(sheet: PriceSheet): PriceLine[] {
    return PRICE_CATEGORIES.map((category) => {
      const client = sheet.client[category];
      const meta = sheet.meta[category];
      return {
        category,
        client,
        meta,
        margin: round4(client - meta),
        marginPct: meta > 0 ? Math.round(((client - meta) / meta) * 1000) / 10 : null,
      };
    });
  }

  async sheet(): Promise<PriceSheet> {
    const saved = await this.store.read();
    return {
      client: AdminWhatsappPricesService.fill(saved?.client, AdminWhatsappPricesService.CLIENT_DEFAULT),
      meta: AdminWhatsappPricesService.fill(saved?.meta, AdminWhatsappPricesService.META_DEFAULT),
      updatedAt: saved?.updatedAt ?? null,
      updatedBy: saved?.updatedBy ?? null,
      isDefault: !saved,
    };
  }

  async view() {
    const sheet = await this.sheet();
    return {
      ...sheet,
      lines: AdminWhatsappPricesService.lines(sheet),
      defaults: { client: AdminWhatsappPricesService.CLIENT_DEFAULT, meta: AdminWhatsappPricesService.META_DEFAULT },
      appliesWithinSeconds: AdminWhatsappPricesService.APPLIES_WITHIN_SECONDS,
    };
  }

  /** New prices; types left out keep what they had. Logged with what changed. */
  async save(admin: AdminRecord, body: SavePricesBody, ip?: string) {
    const before = await this.sheet();
    const client = { ...before.client, ...(body.client ?? {}) } as PriceTable;
    const meta = { ...before.meta, ...(body.meta ?? {}) } as PriceTable;
    await this.store.save(client, meta, admin.email);

    const changes: Record<string, { from: number; to: number }> = {};
    for (const c of PRICE_CATEGORIES) {
      if (client[c] !== before.client[c]) changes[`client.${c}`] = { from: before.client[c], to: client[c] };
      if (meta[c] !== before.meta[c]) changes[`meta.${c}`] = { from: before.meta[c], to: meta[c] };
    }
    if (Object.keys(changes).length) {
      await this.audit.record({
        action: "whatsapp.prices_changed",
        actorId: admin.id,
        actorEmail: admin.email,
        targetId: null,
        targetEmail: null,
        changes,
        details: { note: body.note ?? null },
        ip: ip ?? null,
      });
    }
    return this.view();
  }

  /** One month ("YYYY-MM", India time) of charges per client, most charged first, with totals. */
  async usage(admin: AdminRecord, month: string) {
    const scope = AdminPermissions.propertyScope(admin);
    const rows = await this.store.usage(month, scope ? [...scope.keys()] : null);
    const byClient = new Map<string, UsageClientLine>();
    for (const r of rows) {
      const line =
        byClient.get(r.ndid) ??
        ({ ndid: r.ndid, hotelName: null, messages: 0, charged: 0, metaCost: 0, margin: 0, byType: [] } as UsageClientLine);
      line.messages += r.messages;
      line.charged += r.charged;
      line.metaCost += r.metaCost;
      line.byType.push({ category: r.category, messages: r.messages, charged: round(r.charged), metaCost: round(r.metaCost) });
      byClient.set(r.ndid, line);
    }
    const ndids = [...byClient.keys()];
    if (ndids.length) {
      const page = await this.profiles.list({ ndids, limit: ndids.length });
      for (const p of page.items) {
        const line = byClient.get(p.ndid);
        if (line) line.hotelName = p.hotelName;
      }
    }
    const clients = [...byClient.values()]
      .map((l) => ({ ...l, charged: round(l.charged), metaCost: round(l.metaCost), margin: round(l.charged - l.metaCost) }))
      .sort((a, b) => b.charged - a.charged);
    const totals = clients.reduce(
      (t, l) => ({ messages: t.messages + l.messages, charged: t.charged + l.charged, metaCost: t.metaCost + l.metaCost }),
      { messages: 0, charged: 0, metaCost: 0 },
    );
    return {
      month,
      totals: { messages: totals.messages, charged: round(totals.charged), metaCost: round(totals.metaCost), margin: round(totals.charged - totals.metaCost) },
      clients,
    };
  }
}
