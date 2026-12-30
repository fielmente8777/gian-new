import mongoose, { Types } from "mongoose";

import type {
  ClientIntegrationRecords,
  IntegrationFlags,
  IntegrationRecordsStore,
  OtpLessKeys,
  PropertyRef,
  WhatsAppAccountRow,
} from "../types/integrations.types.js";

type Doc = Record<string, unknown> & { _id: Types.ObjectId };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const date = (value: unknown): Date | null => (value instanceof Date ? value : null);

/**
 * The raw collections gian and nexon keep for each app. gian and nexon own their schemas; this
 * reads them and writes only the fields their own connect and disconnect code writes:
 *
 *   integrations          gian: one row per ndid+hid, a flag per app (gian's own screens read them)
 *   hotelwhatsappaccounts gian: the WhatsApp number of a property (isConnected false = disconnected)
 *   whatsappverifications gian: per phone number, whether it is subscribed / verified
 *   exotels               gian: the Exotel keys of a client (encrypted), one per ndid
 *   gmailconnections      gian: the Gmail mailbox of a property (status "connected")
 *   google_analytics      nexon: the Analytics property of a hid (property_id)
 *   google_ads_links      gian-new: Google Ads accounts linked to a property
 *   chatgpt_ads_links     gian-new: ChatGPT Ads accounts connected to a property
 *   gbplocations          gian: Google Business Profile listings of a client
 *   sender_mailboxes, ses_senders  gian: the property's own sending address
 */
export class IntegrationRecordsRepository implements IntegrationRecordsStore {
  private collection(name: string) {
    return mongoose.connection.collection<Doc>(name);
  }

  async forClient(ndid: string, hids: string[]): Promise<ClientIntegrationRecords> {
    const [whatsapp, exotel, exotelOn, gmail, googleAnalytics, googleAds, chatgptAds, googleBusinessLocations, mailboxes, ses] =
      await Promise.all([
        this.collection("hotelwhatsappaccounts")
          .find(
            { ndid, hid: { $in: hids } },
            { projection: { accessToken: 0, wallet: 0, autoMessage: 0, notification: 0, serviceBackfill: 0 } },
          )
          .toArray(),
        this.collection("exotels").findOne({ ndid }, { projection: { _id: 1, apiKey: 1, updatedAt: 1 } }),
        this.exotelProperties(ndid),
        this.collection("gmailconnections")
          .find({ ndid, hid: { $in: hids } }, { projection: { encryptedRefreshToken: 0 } })
          .toArray(),
        this.collection("google_analytics").find({ hid: { $in: hids } }).toArray(),
        this.collection("google_ads_links").find({ ndid, hid: { $in: hids } }).toArray(),
        this.collection("chatgpt_ads_links")
          .find({ ndid, hid: { $in: hids } }, { projection: { accountId: 1, name: 1, hid: 1, status: 1, linkedAt: 1 } })
          .toArray(),
        this.collection("gbplocations").countDocuments({ ndid }, { limit: 1000 }),
        this.collection("sender_mailboxes")
          .find({ ndid, hid: { $in: hids } }, { projection: { email: 1, status: 1, hid: 1 } })
          .toArray(),
        this.collection("ses_senders")
          .find({ ndid, hid: { $in: hids } }, { projection: { fromEmail: 1, identity: 1, status: 1, hid: 1 } })
          .toArray(),
      ]);

    return {
      whatsapp: whatsapp.map(IntegrationRecordsRepository.whatsappRow),
      exotel: exotel ? { ndid, hasKeys: Boolean(text(exotel.apiKey)), updatedAt: date(exotel.updatedAt) } : null,
      exotelOn,
      gmail: gmail.map((g) => ({
        ndid,
        hid: String(g.hid),
        email: text(g.email),
        status: text(g.status),
        updatedAt: date(g.updatedAt),
      })),
      googleAnalytics: googleAnalytics.map((g) => ({
        hid: String(g.hid),
        email: text(g.email),
        propertyId: g.property_id === undefined || g.property_id === null ? null : String(g.property_id),
      })),
      googleAds: googleAds.map((l) => ({
        customerId: String(l.customerId),
        name: text(l.name),
        ndid,
        hid: String(l.hid),
        source: text(l.source),
        linkedAt: date(l.linkedAt),
      })),
      chatgptAds: chatgptAds.map((l) => ({
        accountId: String(l.accountId),
        name: text(l.name),
        hid: String(l.hid),
        broken: l.status === "broken",
        linkedAt: date(l.linkedAt),
      })),
      googleBusinessLocations,
      senders: [
        ...mailboxes.map((m) => ({ kind: "mailbox" as const, hid: String(m.hid), address: text(m.email), status: text(m.status) })),
        ...ses.map((s) => ({
          kind: "ses" as const,
          hid: String(s.hid),
          address: text(s.fromEmail) ?? text(s.identity),
          status: text(s.status),
        })),
      ],
    };
  }

  async setFlags(property: PropertyRef, flags: IntegrationFlags): Promise<void> {
    if (!Object.keys(flags).length) return;
    // only an existing row: gian creates rows on connect, a disconnect has nothing to switch off otherwise
    await this.collection("integrations").updateOne(
      { ndid: property.ndid, hid: property.hid },
      { $set: { ...flags, updatedAt: new Date() } },
    );
  }

  async exotelProperties(ndid: string): Promise<string[]> {
    const rows = await this.collection("integrations").find({ ndid, exotel: true }, { projection: { hid: 1 } }).toArray();
    return rows.map((r) => String(r.hid)).filter((h) => h && h !== "undefined");
  }

  async deleteExotelKeys(ndid: string): Promise<boolean> {
    return (await this.collection("exotels").deleteMany({ ndid })).deletedCount > 0;
  }

  async setExotelOn(property: PropertyRef): Promise<void> {
    await this.collection("integrations").updateOne(
      { ndid: property.ndid, hid: property.hid },
      { $set: { exotel: true, updatedAt: new Date() } },
      { upsert: true },
    );
  }

  async saveExotelKeys(
    ndid: string,
    encrypted: Record<"apiKey" | "authToken" | "accountSID" | "subDomain" | "virtualNumber", string>,
  ): Promise<void> {
    await this.collection("exotels").updateOne(
      { ndid },
      { $set: { ...encrypted, updatedAt: new Date() }, $setOnInsert: { ndid, createdAt: new Date() } },
      { upsert: true },
    );
  }

  async saveOtpLessKeys(property: PropertyRef, keys: OtpLessKeys): Promise<void> {
    const now = new Date();
    await this.collection("OTPLess").updateOne(
      { ndid: property.ndid },
      {
        $set: { client_id: keys.clientId, client_secret: keys.clientSecret, status: true, updatedAt: now },
        $setOnInsert: { ndid: property.ndid, createdAt: now },
      },
      { upsert: true },
    );
    await this.collection("integrations").updateOne(
      { ndid: property.ndid, hid: property.hid },
      { $set: { optless: true, updatedAt: now } },
      { upsert: true },
    );
  }

  async disconnectGmail(property: PropertyRef): Promise<boolean> {
    const result = await this.collection("gmailconnections").updateOne(
      { ndid: property.ndid, hid: property.hid, status: "connected" },
      { $set: { status: "disconnected", updatedAt: new Date() } },
    );
    return result.modifiedCount > 0;
  }

  async deleteGoogleAnalytics(hid: string): Promise<boolean> {
    // nexon's own /google/disconnect deletes the same row
    return (await this.collection("google_analytics").deleteOne({ hid })).deletedCount > 0;
  }

  async claimWhatsApp(property: PropertyRef, staleBefore: Date): Promise<WhatsAppAccountRow | null> {
    const doc = await this.collection("hotelwhatsappaccounts").findOneAndUpdate(
      {
        ndid: property.ndid,
        hid: property.hid,
        isConnected: { $ne: false },
        $or: [{ connectionStatus: { $ne: "disconnecting" } }, { disconnectingAt: { $lt: staleBefore } }],
      },
      { $set: { connectionStatus: "disconnecting", disconnectingAt: new Date() } },
      { returnDocument: "after", projection: { accessToken: 0, wallet: 0 } },
    );
    return doc ? IntegrationRecordsRepository.whatsappRow(doc) : null;
  }

  async releaseWhatsApp(accountId: string): Promise<void> {
    await this.collection("hotelwhatsappaccounts").updateOne(
      { _id: new Types.ObjectId(accountId) },
      { $set: { connectionStatus: "connected" }, $unset: { disconnectingAt: 1 } },
    );
  }

  async markWhatsAppDisconnected(account: WhatsAppAccountRow, info: { source: string; by: string | null }): Promise<void> {
    const now = new Date();
    await this.collection("hotelwhatsappaccounts").updateOne(
      { _id: new Types.ObjectId(account.id) },
      {
        $set: {
          isConnected: false,
          connectionStatus: "disconnected",
          disconnectedAt: now,
          disconnection: { ...info, at: now },
          "onboardingStatus.isSubscribed": false,
        },
        $unset: { disconnectingAt: 1 },
      },
    );
    await this.setFlags(account, { metaWhatsapp: false });
    if (account.phoneNumberId && !(await this.whatsAppShared(account.id, "phone", account.phoneNumberId))) {
      await this.collection("whatsappverifications").updateOne(
        { phoneNumberId: account.phoneNumberId },
        { $set: { isSubscribed: false, isVerified: false } },
      );
    }
  }

  async whatsAppShared(accountId: string, field: "phone" | "waba", value: string): Promise<boolean> {
    const path = field === "phone" ? "phoneNumberInfo.id" : "wabaInfo.id";
    const other = await this.collection("hotelwhatsappaccounts").findOne(
      { _id: { $ne: new Types.ObjectId(accountId) }, [path]: value, isConnected: { $ne: false } },
      { projection: { _id: 1 } },
    );
    return other !== null;
  }

  private static whatsappRow(doc: Doc): WhatsAppAccountRow {
    const phone = (doc.phoneNumberInfo ?? {}) as Record<string, unknown>;
    const waba = (doc.wabaInfo ?? {}) as Record<string, unknown>;
    return {
      id: doc._id.toHexString(),
      ndid: String(doc.ndid),
      hid: String(doc.hid),
      isConnected: doc.isConnected !== false,
      connectionStatus: text(doc.connectionStatus),
      onboardingType: text(doc.onboardingType),
      isOnBizApp: phone.isOnBizApp === true,
      phoneNumberId: text(phone.id),
      displayPhoneNumber: text(phone.displayPhoneNumber),
      verifiedName: text(phone.verifiedName),
      wabaId: text(waba.id),
      updatedAt: date(doc.updatedAt),
    };
  }
}
