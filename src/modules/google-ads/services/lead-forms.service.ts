import { randomBytes } from "node:crypto";

import mongoose from "mongoose";

import { GoogleAdsApiError } from "../../../integrations/google-ads/google-ads-api.error.js";
import {
  GoogleAdsLeadFormNotFoundError,
  GoogleAdsNotConfiguredError,
  GoogleAdsRefusedError,
} from "../errors/google-ads.errors.js";
import type { AccountLink, ChangeLog, LinkStore } from "../types/google-ads.types.js";
import { Gaql } from "./gaql.js";
import type { ChangeBy, ManageService } from "./manage.service.js";

/** Google's lead form webhook payload version written into forms */
const PAYLOAD_SCHEMA_VERSION = "3";

export type WebhookState =
  /** sends to our webhook with this account's key (or gian's old key, the ndid) */
  | "connected"
  /** sends to another address */
  | "other"
  /** no webhook */
  | "none"
  /** Google didn't say (the field couldn't be read) */
  | "unknown";

export interface LeadFormView {
  assetId: string;
  name: string | null;
  businessName: string | null;
  headline: string | null;
  webhook: { state: WebhookState; url: string | null };
  campaigns: { campaignId: string; name: string | null; status: string | null }[];
}

/** What to paste into the form in Google Ads when the API can't change it. */
export interface ManualWebhook {
  url: string;
  key: string;
  steps: string[];
}

export interface LeadStats {
  last30Days: number | null;
  lastLeadAt: Date | null;
}

/**
 * Google lead forms of a linked account, and their webhook to us.
 *
 * Leads are received by gian's lead webhook (GOOGLE_ADS_LEAD_WEBHOOK_URL), which saves them for
 * the client and sends the alerts. A form says which client by its key (`google_key`): each
 * linked account gets a random key, stored on its link; gian finds the client (ndid and the
 * property) by it. Forms set up earlier with the client's ndid as key keep working.
 *
 * Connecting writes the webhook into the form through the API. When Google refuses (some forms
 * can't be changed that way), the answer carries the URL and key to paste in Google Ads by hand.
 */
export class LeadFormsService {
  constructor(
    private readonly manage: ManageService,
    private readonly links: LinkStore,
    private readonly log: ChangeLog,
    private readonly webhookUrl: string | null,
  ) {}

  get configured(): boolean {
    return this.webhookUrl !== null;
  }

  async list(
    link: AccountLink,
  ): Promise<{ forms: LeadFormView[]; manual: ManualWebhook | null; stats: LeadStats; deliveryReadable: boolean }> {
    const key = link.leadKey;
    const { forms, deliveryReadable } = await this.read(link);
    return {
      forms,
      manual: key && this.webhookUrl ? LeadFormsService.manual(this.webhookUrl, key) : null,
      stats: await LeadFormsService.stats(link.ndid),
      deliveryReadable,
    };
  }

  /** A key for this account (made once, then kept: forms already sending it keep working). */
  async ensureKey(link: AccountLink): Promise<string> {
    if (link.leadKey) return link.leadKey;
    await this.links.setLeadKey(link.customerId, `gak_${randomBytes(18).toString("base64url")}`);
    const saved = await this.links.find(link.customerId);
    if (!saved?.leadKey) throw new Error("lead key was not saved");
    return saved.leadKey;
  }

  async connect(
    link: AccountLink,
    assetId: string,
    by: ChangeBy,
  ): Promise<{ connected: boolean; manual: ManualWebhook; reason: string | null }> {
    if (!this.webhookUrl) throw new GoogleAdsNotConfiguredError("GOOGLE_ADS_LEAD_WEBHOOK_URL");
    const { forms } = await this.read(link);
    if (!forms.some((f) => f.assetId === assetId)) throw new GoogleAdsLeadFormNotFoundError();
    const key = await this.ensureKey(link);
    const manual = LeadFormsService.manual(this.webhookUrl, key);
    try {
      await this.manage.call(link, (api, auth) =>
        api.mutate(auth, link.customerId, [
          {
            assetOperation: {
              update: {
                resourceName: `customers/${link.customerId}/assets/${assetId}`,
                leadFormAsset: {
                  deliveryMethods: [
                    {
                      webhook: {
                        advertiserWebhookUrl: this.webhookUrl,
                        googleSecret: key,
                        payloadSchemaVersion: PAYLOAD_SCHEMA_VERSION,
                      },
                    },
                  ],
                },
              },
              updateMask: "leadFormAsset.deliveryMethods",
            },
          },
        ]),
      );
      await this.log.add({
        ndid: link.ndid,
        accountId: link.customerId,
        by: by.email,
        via: by.via,
        action: "lead_webhook",
        level: "lead_form",
        ids: [assetId],
        ok: true,
      });
      return { connected: true, manual, reason: null };
    } catch (err) {
      const reason =
        err instanceof GoogleAdsRefusedError || err instanceof GoogleAdsApiError ? err.message : String(err);
      await this.log.add({
        ndid: link.ndid,
        accountId: link.customerId,
        by: by.email,
        via: by.via,
        action: "lead_webhook",
        level: "lead_form",
        ids: [assetId],
        ok: false,
        error: reason,
      });
      // the sign-in or the access level is the problem: the same would fail by hand, so say it
      if (
        err instanceof GoogleAdsRefusedError &&
        ["ACCESS_LEVEL_TEST_ONLY", "SIGN_IN_EXPIRED", "SIGN_IN_REJECTED"].includes(err.details?.[0]?.field ?? "")
      )
        throw err;
      return { connected: false, manual, reason };
    }
  }

  private async read(link: AccountLink): Promise<{ forms: LeadFormView[]; deliveryReadable: boolean }> {
    let deliveryReadable = true;
    const rows = await this.manage
      .call(link, (api, auth) => api.search(auth, link.customerId, Gaql.leadForms(true), { maxRows: 500 }))
      .catch(async (err) => {
        // older API versions can't select the delivery methods: read the forms without them
        if (!(err instanceof GoogleAdsRefusedError) || err.details?.[0]?.field !== "INVALID_REQUEST") throw err;
        deliveryReadable = false;
        return this.manage.call(link, (api, auth) =>
          api.search(auth, link.customerId, Gaql.leadForms(false), { maxRows: 500 }),
        );
      });
    const usage = await this.manage
      .call(link, (api, auth) => api.search(auth, link.customerId, Gaql.leadFormCampaigns, { maxRows: 2_000 }))
      .catch(() => []);
    const byAsset = new Map<string, LeadFormView["campaigns"]>();
    for (const u of usage) {
      const assetId = Gaql.id(Gaql.get(u, "asset.id"));
      const campaignId = Gaql.id(Gaql.get(u, "campaign.id"));
      if (!assetId || !campaignId) continue;
      const list = byAsset.get(assetId) ?? [];
      list.push({
        campaignId,
        name: Gaql.str(Gaql.get(u, "campaign.name")),
        status: Gaql.str(Gaql.get(u, "campaign.status")),
      });
      byAsset.set(assetId, list);
    }
    const forms = rows
      .map((r): LeadFormView | null => {
        const assetId = Gaql.id(Gaql.get(r, "asset.id"));
        if (!assetId) return null;
        return {
          assetId,
          name: Gaql.str(Gaql.get(r, "asset.name")),
          businessName: Gaql.str(Gaql.get(r, "asset.leadFormAsset.businessName")),
          headline: Gaql.str(Gaql.get(r, "asset.leadFormAsset.headline")),
          webhook: deliveryReadable
            ? this.webhookOf(Gaql.get(r, "asset.leadFormAsset.deliveryMethods"), link)
            : { state: "unknown", url: null },
          campaigns: byAsset.get(assetId) ?? [],
        };
      })
      .filter((f): f is LeadFormView => f !== null);
    return { forms, deliveryReadable };
  }

  private webhookOf(methods: unknown, link: AccountLink): LeadFormView["webhook"] {
    const hook = Array.isArray(methods)
      ? (methods
          .map((m) => (m as { webhook?: { advertiserWebhookUrl?: string; googleSecret?: string } }).webhook)
          .find(Boolean) ?? null)
      : null;
    if (!hook?.advertiserWebhookUrl) return { state: "none", url: null };
    const ours = this.webhookUrl && LeadFormsService.sameUrl(hook.advertiserWebhookUrl, this.webhookUrl);
    const keyOk =
      hook.googleSecret === undefined || hook.googleSecret === link.leadKey || hook.googleSecret === link.ndid;
    return { state: ours && keyOk ? "connected" : "other", url: hook.advertiserWebhookUrl };
  }

  /** Leads Google lead forms brought this client (gian saves them in ContactUs). Never fails the screen. */
  static async stats(ndid: string): Promise<LeadStats> {
    try {
      const col = mongoose.connection.collection("ContactUs");
      const filter = { ndid, created_from: "google_ads" };
      const since = new Date(Date.now() - 30 * 86_400_000);
      const [last30Days, last] = await Promise.all([
        col.countDocuments({ ...filter, Created_at: { $gte: since } }, { maxTimeMS: 5_000 }),
        col.findOne(filter, { sort: { Created_at: -1 }, projection: { Created_at: 1 }, maxTimeMS: 5_000 }),
      ]);
      return { last30Days, lastLeadAt: (last?.Created_at as Date | undefined) ?? null };
    } catch {
      return { last30Days: null, lastLeadAt: null };
    }
  }

  static manual(url: string, key: string): ManualWebhook {
    return {
      url,
      key,
      steps: [
        "In Google Ads, open the account and go to Assets → Lead forms, then open the form.",
        'Under "Lead delivery option" (or "Export leads from Google Ads"), choose Webhook integration.',
        "Paste the webhook URL and the key below, then Save.",
        'Click "Send test data": the test lead appears in the client\'s Leads within a minute.',
      ],
    };
  }

  private static sameUrl(a: string, b: string): boolean {
    const norm = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
    return norm(a) === norm(b);
  }
}
