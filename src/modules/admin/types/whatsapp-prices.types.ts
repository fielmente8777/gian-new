/**
 * WhatsApp prices (owner, 2026-12-24): what a hotel pays Eazotel per message type, set by staff,
 * and what Meta charges for it. gian charges the hotel's wallet at the client price for every
 * billable message (services/whatsappPrices) and stores Meta's cost on the usage row, so the
 * console can show the margin. Hotels never see Meta's price.
 *
 * One document in `whatsapp_prices` (_id "default"); gian reads it with a one-minute cache.
 * The defaults here must match gian's WhatsappPrices.
 */
export const PRICE_CATEGORIES = ["marketing", "utility", "authentication", "authentication_international", "service"] as const;
export type PriceCategory = (typeof PRICE_CATEGORIES)[number];
export type PriceTable = Record<PriceCategory, number>;

export interface PriceSheet {
  /** rupees the hotel's WhatsApp wallet is charged per message */
  client: PriceTable;
  /** rupees Meta charges per message (India) */
  meta: PriceTable;
  updatedAt: Date | null;
  updatedBy: string | null;
  /** true until staff save prices once: the defaults are in use */
  isDefault: boolean;
}

/** One client's billable messages in a month, by type. */
export interface PriceUsageRow {
  ndid: string;
  category: string;
  messages: number;
  /** rupees taken from the hotel's wallet */
  charged: number;
  /** rupees Meta charges for them (older rows, saved before Meta's cost was stored, count their charge) */
  metaCost: number;
}

export interface WhatsappPricesStore {
  /** the saved document's fields, or null when staff never saved prices */
  read(): Promise<{ client: Partial<PriceTable>; meta: Partial<PriceTable>; updatedAt: Date | null; updatedBy: string | null } | null>;
  save(client: PriceTable, meta: PriceTable, by: string): Promise<void>;
  /** billable, not refunded messages of one month ("YYYY-MM"), per client and type */
  usage(month: string, ndids: string[] | null): Promise<PriceUsageRow[]>;
}
