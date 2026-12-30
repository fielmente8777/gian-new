import { randomUUID } from "node:crypto";

import mongoose, { type AnyBulkWriteOperation } from "mongoose";

import type { AdsItem, AdsLevel, InsightRow } from "../../../integrations/openai-ads/openai-ads-api.client.js";
import type {
  AccountLink,
  AdsDataStore,
  DateRange,
  DayNumbers,
  ItemNumbers,
  Numbers,
  NumbersFilter,
  SavedItem,
} from "../types/chatgpt-ads.types.js";

type Owner = Pick<AccountLink, "accountId" | "ndid">;

interface ItemDocument extends SavedItem {
  accountId: string;
  ndid: string;
  level: AdsLevel;
  updatedAt: Date;
}

interface NumbersDocument {
  accountId: string;
  ndid: string;
  level: AdsLevel;
  /** the item's OpenAI id */
  id: string;
  /** YYYY-MM-DD in the ad account's timezone */
  date: string;
  campaignId: string | null;
  adGroupId: string | null;
  impressions: number;
  clicks: number;
  cost: number;
  conversions: number;
  conversionsValue: number;
  /** the save that wrote this row; rows of an older save in the same dates are dropped */
  saveId: string;
}

const CHUNK = 1_000;

const SUMS = {
  impressions: { $sum: "$impressions" },
  clicks: { $sum: "$clicks" },
  cost: { $sum: "$cost" },
  conversions: { $sum: "$conversions" },
  conversionsValue: { $sum: "$conversionsValue" },
};

/**
 * chatgpt_ads_items (campaigns, ad groups, ads) and chatgpt_ads_daily (one row per item per day), the
 * copy every screen reads. Both owned by gian-new. A campaign, an ad group and an ad each have their
 * own rows: totals of an account add the campaign rows only, never all three.
 */
export class AdsDataRepository implements AdsDataStore {
  private get itemsCollection() {
    return mongoose.connection.collection<ItemDocument>("chatgpt_ads_items");
  }

  private get numbers() {
    return mongoose.connection.collection<NumbersDocument>("chatgpt_ads_daily");
  }

  async saveItems(
    owner: Owner,
    level: AdsLevel,
    items: AdsItem[],
    parent: { campaignId?: string } = {},
  ): Promise<void> {
    const updatedAt = new Date();
    await AdsDataRepository.chunks(items, (chunk) =>
      this.itemsCollection.bulkWrite(
        chunk.map((item) => ({
          updateOne: {
            filter: { accountId: owner.accountId, level, id: item.id },
            update: {
              $set: { ...item, ...parent, ndid: owner.ndid, updatedAt },
              $setOnInsert: {
                ...(parent.campaignId ? {} : { campaignId: level === "campaign" ? item.id : null }),
                adGroupId: level === "ad_group" ? item.id : null,
              },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      ),
    );
    await this.itemsCollection.updateMany(
      { accountId: owner.accountId, level, ...parent, id: { $nin: items.map((i) => i.id) } },
      { $set: { status: "removed", updatedAt } },
    );
  }

  async placeItems(owner: Owner, level: AdsLevel, rows: InsightRow[]): Promise<void> {
    // rows are per day: one write per item, the newest day's name last
    const byId = new Map(rows.map((r) => [r.id, r]));
    const updatedAt = new Date();
    await AdsDataRepository.chunks([...byId.values()], (chunk) =>
      this.itemsCollection.bulkWrite(
        chunk.map((r) => ({
          updateOne: {
            filter: { accountId: owner.accountId, level, id: r.id },
            update: {
              $set: {
                ndid: owner.ndid,
                updatedAt,
                ...(r.campaignId ? { campaignId: r.campaignId } : {}),
                ...(r.adGroupId ? { adGroupId: r.adGroupId } : {}),
              },
              // the lists know better; this is for items they no longer return
              $setOnInsert: { name: r.name, status: "removed", title: null, url: null },
            },
            upsert: true,
          },
        })),
        { ordered: false },
      ),
    );
  }

  async saveNumbers(owner: Owner, level: AdsLevel, range: DateRange, rows: InsightRow[]): Promise<number> {
    const saveId = randomUUID();
    // write first, then drop what this save didn't write: the screens never see an empty period
    await AdsDataRepository.chunks(rows, (chunk) =>
      this.numbers.bulkWrite(
        chunk.map((r): AnyBulkWriteOperation<NumbersDocument> => ({
          replaceOne: {
            filter: { accountId: owner.accountId, level, id: r.id, date: r.date },
            replacement: {
              accountId: owner.accountId,
              ndid: owner.ndid,
              level,
              id: r.id,
              date: r.date,
              campaignId: r.campaignId,
              adGroupId: r.adGroupId,
              impressions: r.impressions ?? 0,
              clicks: r.clicks ?? 0,
              cost: r.spend ?? 0,
              conversions: r.conversions ?? 0,
              conversionsValue: r.conversionsValue ?? 0,
              saveId,
            },
            upsert: true,
          },
        })) as never,
        { ordered: false },
      ),
    );
    await this.numbers.deleteMany({
      accountId: owner.accountId,
      level,
      date: { $gte: range.start, $lte: range.end },
      saveId: { $ne: saveId },
    });
    return rows.length;
  }

  async daily(filter: NumbersFilter, range: DateRange): Promise<DayNumbers[]> {
    const rows = await this.numbers
      .aggregate<Numbers & { _id: string }>([
        { $match: AdsDataRepository.match(filter, range) },
        { $group: { _id: "$date", ...SUMS } },
        { $sort: { _id: 1 } },
      ])
      .toArray();
    return rows.map(({ _id, ...numbers }) => ({ date: _id, ...numbers }));
  }

  async perItem(filter: NumbersFilter, range: DateRange): Promise<ItemNumbers[]> {
    const rows = await this.numbers
      .aggregate<Numbers & { _id: string }>([
        { $match: AdsDataRepository.match(filter, range) },
        { $group: { _id: "$id", ...SUMS } },
      ])
      .toArray();
    return rows.map(({ _id, ...numbers }) => ({ id: _id, ...numbers }));
  }

  async items(filter: NumbersFilter): Promise<SavedItem[]> {
    return this.itemsCollection
      .find(filter, { projection: { _id: 0, accountId: 0, ndid: 0, level: 0, updatedAt: 0 } })
      .limit(2_000)
      .toArray() as Promise<SavedItem[]>;
  }

  async lastActivity(filter: NumbersFilter): Promise<string | null> {
    const row = await this.numbers.findOne(
      { ...filter, $or: [{ impressions: { $gt: 0 } }, { clicks: { $gt: 0 } }] },
      { sort: { date: -1 }, projection: { date: 1 } },
    );
    return row?.date ?? null;
  }

  async purge(accountId: string): Promise<void> {
    await Promise.all([this.itemsCollection.deleteMany({ accountId }), this.numbers.deleteMany({ accountId })]);
  }

  async ensureIndexes(): Promise<void> {
    await this.itemsCollection.createIndex({ accountId: 1, level: 1, id: 1 }, { unique: true });
    await this.numbers.createIndex({ accountId: 1, level: 1, id: 1, date: 1 }, { unique: true });
    await this.numbers.createIndex({ accountId: 1, level: 1, date: 1 });
    // deleting a client looks for its records by ndid
    await this.itemsCollection.createIndex({ ndid: 1 });
    await this.numbers.createIndex({ ndid: 1 });
  }

  private static match(filter: NumbersFilter, range: DateRange) {
    return { ...filter, date: { $gte: range.start, $lte: range.end } };
  }

  private static async chunks<T>(list: T[], write: (chunk: T[]) => Promise<unknown>): Promise<void> {
    for (let i = 0; i < list.length; i += CHUNK) await write(list.slice(i, i + CHUNK));
  }
}
