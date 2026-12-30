import type { MetaPagesPort, PropertyPage } from "../../meta-pages/index.js";
import type {
  ClientIntegrationRecords,
  IntegrationApp,
  IntegrationRecordsStore,
  IntegrationState,
  IntegrationWarning,
  PropertyIntegrations,
} from "../types/integrations.types.js";

type Partial = Omit<IntegrationState, "app" | "level"> & { level?: IntegrationState["level"] };

const off = (): Partial => ({ connected: false, summary: null, since: null, managedBy: null, warnings: [], details: {} });

/**
 * Whether each app is connected, read from the records the app itself works from, never from
 * gian's `integrations` flags alone (those drift: a Meta disconnect used to be undone by the
 * next read, Exotel and Gmail kept working after their flag was cleared).
 *
 *   whatsapp          hotelwhatsappaccounts, isConnected not false
 *   meta_leads        pageconnections: a page whose leads reach the property
 *   exotel            the client's exotels keys and the property's flag
 *   gmail             gmailconnections, status "connected"
 *   google_ads        google_ads_links of the property
 *   chatgpt_ads       chatgpt_ads_links of the property
 *   google_analytics  nexon's google_analytics row of the hid
 *   google_business   gbplocations of the client (one listing set per account)
 *   sender_email      the property's own sending mailbox or verified SES address
 */
export class IntegrationStatusService {
  constructor(
    private readonly records: IntegrationRecordsStore,
    private readonly metaPages: MetaPagesPort,
  ) {}

  async forClient(ndid: string, hids: string[]): Promise<PropertyIntegrations[]> {
    if (!hids.length) return [];
    const [records, pages] = await Promise.all([
      this.records.forClient(ndid, hids),
      Promise.all(hids.map((hid) => this.metaPages.forProperty({ ndid, hid }))),
    ]);
    return hids.map((hid, i) => IntegrationStatusService.property(ndid, hid, records, pages[i] ?? []));
  }

  async forProperty(ndid: string, hid: string): Promise<PropertyIntegrations> {
    const [one] = await this.forClient(ndid, [hid]);
    return one!;
  }

  /** Pure: every app of one property. */
  static property(ndid: string, hid: string, r: ClientIntegrationRecords, pages: PropertyPage[]): PropertyIntegrations {
    const build: Record<IntegrationApp, Partial> = {
      whatsapp: IntegrationStatusService.whatsapp(hid, r),
      meta_leads: IntegrationStatusService.meta(pages),
      exotel: IntegrationStatusService.exotel(hid, r),
      gmail: IntegrationStatusService.gmail(hid, r),
      google_ads: IntegrationStatusService.googleAds(hid, r),
      chatgpt_ads: IntegrationStatusService.chatgptAds(hid, r),
      google_analytics: IntegrationStatusService.googleAnalytics(hid, r),
      google_business: IntegrationStatusService.googleBusiness(r),
      sender_email: IntegrationStatusService.sender(hid, r),
    };
    const apps = Object.fromEntries(
      (Object.keys(build) as IntegrationApp[]).map((app) => {
        const { level = "property", ...rest } = build[app];
        return [app, { app, level, ...rest } satisfies IntegrationState];
      }),
    ) as Record<IntegrationApp, IntegrationState>;
    return { ndid, hid, apps };
  }

  private static whatsapp(hid: string, r: ClientIntegrationRecords): Partial {
    const account = r.whatsapp.find((a) => a.hid === hid && a.isConnected);
    if (!account) return off();
    const warnings: IntegrationWarning[] = [];
    if (account.connectionStatus === "disconnecting") {
      warnings.push({ code: "DISCONNECTING", message: "A disconnect is in progress." });
    }
    return {
      connected: true,
      summary: [account.displayPhoneNumber, account.verifiedName].filter(Boolean).join(" · ") || null,
      since: account.updatedAt,
      managedBy: "hotel",
      warnings,
      details: {
        accountId: account.id,
        phoneNumberId: account.phoneNumberId,
        displayPhoneNumber: account.displayPhoneNumber,
        verifiedName: account.verifiedName,
        wabaId: account.wabaId,
        coexistence: account.isOnBizApp || account.onboardingType === "coexistence",
      },
    };
  }

  private static meta(pages: PropertyPage[]): Partial {
    const arriving = pages.filter((p) => p.leadsArrive);
    const stranded = pages.filter((p) => !p.leadsArrive);
    const warnings: IntegrationWarning[] = [];
    if (stranded.length) {
      warnings.push({
        code: "PAGES_NOT_LINKED",
        message: `${stranded.length} page${stranded.length === 1 ? " is" : "s are"} not linked to this property, so ${
          stranded.length === 1 ? "its" : "their"
        } leads are not saved. Eazotel can link ${stranded.length === 1 ? "it" : "them"}.`,
      });
    }
    if (!arriving.length) return { ...off(), warnings, details: { pages } };
    return {
      connected: true,
      summary: arriving.map((p) => p.name ?? p.pageId).join(", "),
      since: null,
      managedBy: arriving.some((p) => p.via === "own") ? "hotel" : "eazotel",
      warnings,
      details: { pages },
    };
  }

  private static exotel(hid: string, r: ClientIntegrationRecords): Partial {
    const flagOn = r.exotelOn.includes(hid);
    const keys = r.exotel?.hasKeys ?? false;
    if (!flagOn || !keys) {
      // keys but no flag on this property: another property of the client uses them
      return { ...off(), details: { keysSaved: keys } };
    }
    return {
      connected: true,
      summary: "Exotel account connected",
      since: r.exotel?.updatedAt ?? null,
      managedBy: "hotel",
      warnings: [],
      details: { keysSaved: true, sharedWith: r.exotelOn.filter((h) => h !== hid) },
    };
  }

  private static gmail(hid: string, r: ClientIntegrationRecords): Partial {
    const row = r.gmail.find((g) => g.hid === hid && g.status === "connected");
    if (!row) return off();
    return { connected: true, summary: row.email, since: row.updatedAt, managedBy: "hotel", warnings: [], details: {} };
  }

  private static googleAds(hid: string, r: ClientIntegrationRecords): Partial {
    const links = r.googleAds.filter((l) => l.hid === hid);
    if (!links.length) return off();
    return {
      connected: true,
      summary: links.map((l) => l.name ?? l.customerId).join(", "),
      since: links.map((l) => l.linkedAt).find(Boolean) ?? null,
      managedBy: links.every((l) => l.source === "agency") ? "eazotel" : "hotel",
      warnings: [],
      details: { accounts: links.map((l) => ({ customerId: l.customerId, name: l.name, source: l.source })) },
    };
  }

  private static chatgptAds(hid: string, r: ClientIntegrationRecords): Partial {
    const links = r.chatgptAds.filter((l) => l.hid === hid);
    if (!links.length) return off();
    return {
      connected: true,
      summary: links.map((l) => l.name ?? l.accountId).join(", "),
      since: links.map((l) => l.linkedAt).find(Boolean) ?? null,
      managedBy: "hotel",
      warnings: links.some((l) => l.broken)
        ? [{ code: "KEY_BROKEN", message: "OpenAI no longer accepts the saved key. Paste a new one." }]
        : [],
      details: { accounts: links.map((l) => ({ accountId: l.accountId, name: l.name })) },
    };
  }

  private static googleAnalytics(hid: string, r: ClientIntegrationRecords): Partial {
    const row = r.googleAnalytics.find((g) => g.hid === hid && g.propertyId);
    if (!row) return off();
    return {
      connected: true,
      summary: row.email ? `${row.email} · property ${row.propertyId}` : `Property ${row.propertyId}`,
      since: null,
      managedBy: "hotel",
      warnings: [],
      details: { propertyId: row.propertyId, email: row.email },
    };
  }

  private static googleBusiness(r: ClientIntegrationRecords): Partial {
    if (!r.googleBusinessLocations) return { ...off(), level: "account" };
    return {
      level: "account",
      connected: true,
      summary: `${r.googleBusinessLocations} listing${r.googleBusinessLocations === 1 ? "" : "s"}`,
      since: null,
      managedBy: "hotel",
      warnings: [],
      details: { locations: r.googleBusinessLocations },
    };
  }

  private static sender(hid: string, r: ClientIntegrationRecords): Partial {
    const mine = r.senders.filter((s) => s.hid === hid);
    const ready =
      mine.find((s) => s.kind === "mailbox" && s.status === "connected") ??
      mine.find((s) => s.kind === "ses" && s.status === "verified");
    if (!ready) {
      const pending = mine.find((s) => s.kind === "ses");
      return pending
        ? {
            ...off(),
            warnings: [{ code: "SENDER_NOT_VERIFIED", message: `${pending.address ?? "The address"} is not verified yet.` }],
          }
        : off();
    }
    return {
      connected: true,
      summary: ready.address,
      since: null,
      managedBy: "hotel",
      warnings: [],
      details: { kind: ready.kind },
    };
  }
}
