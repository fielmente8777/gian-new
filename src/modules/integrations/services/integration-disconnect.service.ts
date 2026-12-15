import type { WhatsAppBusiness } from "../../../integrations/meta/whatsapp-business.client.js";
import { WhatsAppBusinessError } from "../../../integrations/meta/whatsapp-business.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import type { MetaPagesPort } from "../../meta-pages/index.js";
import {
  IntegrationNotConfiguredError,
  WhatsAppBusyError,
  WhatsAppDisconnectFailedError,
} from "../errors/integrations.errors.js";
import type {
  DisconnectBy,
  DisconnectableApp,
  DisconnectResult,
  IntegrationRecordsStore,
  PropertyRef,
} from "../types/integrations.types.js";

/** a WhatsApp disconnect left half-way (server restart) may be retried after this long, as in gian */
const WHATSAPP_CLAIM_MS = 2 * 60_000;

/**
 * Disconnecting an app really stops it, not just its flag. What each app does:
 *
 *   meta_leads        unlink every page whose leads reach the property, drop the property's own
 *                     sign-in pages nobody else uses (and ask Meta to stop their lead webhooks);
 *                     pages Eazotel linked for other clients keep their links
 *   exotel            flag off; the client's keys are deleted once no property uses them
 *                     (gian places calls with the keys, so keeping them kept calls working)
 *   gmail             the mailbox is marked disconnected, so gian's sync and push stop
 *   google_analytics  nexon's row of the hid is deleted (the same as nexon's own disconnect)
 *   whatsapp          gian's disconnect, step for step: take the number off the Cloud API (never a
 *                     coexistence number), stop the WABA's webhooks, mark the account disconnected
 *
 * Every one also sets gian's flag, so gian's own screens agree.
 */
export class IntegrationDisconnectService {
  constructor(
    private readonly records: IntegrationRecordsStore,
    private readonly metaPages: MetaPagesPort,
    /** null: META_SYSTEM_USER_TOKEN not set, WhatsApp can't be disconnected from here */
    private readonly whatsApp: WhatsAppBusiness | null,
    private readonly logger: Logger,
  ) {}

  async disconnect(property: PropertyRef, app: DisconnectableApp, by: DisconnectBy): Promise<DisconnectResult> {
    switch (app) {
      case "meta_leads":
        return this.meta(property);
      case "exotel":
        return this.exotel(property);
      case "gmail":
        return this.gmail(property);
      case "google_analytics":
        return this.googleAnalytics(property);
      case "whatsapp":
        return this.whatsapp(property, by);
    }
  }

  private async meta(property: PropertyRef): Promise<DisconnectResult> {
    const result = await this.metaPages.disconnectProperty(property);
    await this.records.setFlags(property, { meta: false });
    for (const failed of result.unsubscribeFailed) {
      this.logger.warn({ pageId: failed.pageId, reason: failed.reason }, "meta disconnect: lead webhook not stopped");
    }
    const n = result.pages.length;
    return {
      app: "meta_leads",
      changed: n > 0 || result.removedSignIn,
      message: n
        ? `Leads from ${n} page${n === 1 ? "" : "s"} no longer reach this property.`
        : "No Meta page was sending leads to this property.",
      pages: result.pages,
    };
  }

  private async exotel(property: PropertyRef): Promise<DisconnectResult> {
    const before = await this.records.exotelProperties(property.ndid);
    await this.records.setFlags(property, { exotel: false });
    const stillUsed = before.filter((hid) => hid !== property.hid);
    const keysDeleted = stillUsed.length ? false : await this.records.deleteExotelKeys(property.ndid);
    return {
      app: "exotel",
      changed: before.includes(property.hid) || keysDeleted,
      message: stillUsed.length
        ? "Exotel is off for this property. The keys stay: another property of the account still uses them."
        : "Exotel is disconnected and its keys are deleted. Calls can no longer be placed.",
    };
  }

  private async gmail(property: PropertyRef): Promise<DisconnectResult> {
    const changed = await this.records.disconnectGmail(property);
    await this.records.setFlags(property, { gmail: false });
    return {
      app: "gmail",
      changed,
      message: changed ? "Gmail is disconnected. Emails are no longer synced." : "Gmail was not connected.",
    };
  }

  private async googleAnalytics(property: PropertyRef): Promise<DisconnectResult> {
    const changed = await this.records.deleteGoogleAnalytics(property.hid);
    await this.records.setFlags(property, { google_analytics: false });
    return {
      app: "google_analytics",
      changed,
      message: changed ? "Google Analytics is disconnected." : "Google Analytics was not connected.",
    };
  }

  private async whatsapp(property: PropertyRef, by: DisconnectBy): Promise<DisconnectResult> {
    if (!this.whatsApp) throw new IntegrationNotConfiguredError("Disconnecting WhatsApp (META_SYSTEM_USER_TOKEN)");
    const account = await this.records.claimWhatsApp(property, new Date(Date.now() - WHATSAPP_CLAIM_MS));
    if (!account) {
      const { whatsapp } = await this.records.forClient(property.ndid, [property.hid]);
      if (whatsapp.some((a) => a.isConnected)) throw new WhatsAppBusyError();
      await this.records.setFlags(property, { metaWhatsapp: false });
      return { app: "whatsapp", changed: false, message: "WhatsApp was not connected." };
    }

    const coexistence = account.onboardingType === "coexistence" || account.isOnBizApp;
    try {
      if (account.phoneNumberId && !coexistence) {
        if (!(await this.records.whatsAppShared(account.id, "phone", account.phoneNumberId))) {
          await IntegrationDisconnectService.unlessGone(() => this.whatsApp!.deregister(account.phoneNumberId!));
        }
      }
      if (account.wabaId && !(await this.records.whatsAppShared(account.id, "waba", account.wabaId))) {
        await IntegrationDisconnectService.unlessGone(() => this.whatsApp!.unsubscribeWaba(account.wabaId!));
      }
    } catch (err) {
      // the account stays connected, so it can be tried again
      await this.records.releaseWhatsApp(account.id);
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.error({ err, ndid: property.ndid, hid: property.hid }, "whatsapp disconnect: Meta refused");
      throw new WhatsAppDisconnectFailedError(reason);
    }

    await this.records.markWhatsAppDisconnected(account, { source: by.source, by: by.email });
    return {
      app: "whatsapp",
      changed: true,
      message: coexistence
        ? "WhatsApp is disconnected here. The business must also disconnect in the WhatsApp Business app (Settings › Account › Business Platform)."
        : "WhatsApp is disconnected.",
      finishInApp: coexistence,
    };
  }

  private static async unlessGone(call: () => Promise<void>): Promise<void> {
    try {
      await call();
    } catch (err) {
      if (!(err instanceof WhatsAppBusinessError && err.alreadyGone)) throw err;
    }
  }
}
