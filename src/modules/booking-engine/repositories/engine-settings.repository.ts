import mongoose from "mongoose";

import type { OwnEngineSettings, SettingsActor } from "../types/engine-settings.types.js";

export const ENGINE_SETTINGS_COLLECTION = "booking_engine_settings";

export interface StoredEngineSettings {
  settings: Partial<OwnEngineSettings>;
  updatedAt: Date | null;
  updatedBy: SettingsActor | null;
}

/** Where the settings pages write. Tests use the Mongo one on a throwaway database. */
export interface EngineSettingsStore {
  own(ndid: string, hid: string): Promise<StoredEngineSettings | null>;
  saveOwn(ndid: string, hid: string, fields: Partial<OwnEngineSettings>, by: SettingsActor, at: Date): Promise<void>;
  /**
   * Sets fields of the property's nexon settings (names inside Details, dotted: "Gateway.API_KEY").
   * The property's own BookingEngineData document, else its override in another one
   * (hotels.<hid>, multi-location). False when the property has neither.
   */
  saveNexon(ndid: string, hid: string, fields: Record<string, unknown>): Promise<boolean>;
  /** Marks who changed the nexon fields, when nothing of the engine's own changed. */
  touch(ndid: string, hid: string, by: SettingsActor, at: Date): Promise<void>;
}

/**
 * `booking_engine_settings` ({ ndid, hid, settings, updatedAt, updatedBy }), owned by gian-new,
 * plus the fields of nexon's BookingEngineData the old engine also reads (payment switches,
 * tax, Razorpay keys, colour, banner, map, policies), so both engines always agree.
 */
export class EngineSettingsRepository implements EngineSettingsStore {
  private get db() {
    return mongoose.connection;
  }

  async ensureIndexes(): Promise<void> {
    await this.db.collection(ENGINE_SETTINGS_COLLECTION).createIndex({ ndid: 1, hid: 1 }, { unique: true });
  }

  async own(ndid: string, hid: string): Promise<StoredEngineSettings | null> {
    const doc = await this.db.collection(ENGINE_SETTINGS_COLLECTION).findOne({ ndid, hid });
    if (!doc) return null;
    return {
      settings: (doc.settings ?? {}) as Partial<OwnEngineSettings>,
      updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt : null,
      updatedBy: (doc.updatedBy ?? null) as SettingsActor | null,
    };
  }

  async saveOwn(ndid: string, hid: string, fields: Partial<OwnEngineSettings>, by: SettingsActor, at: Date): Promise<void> {
    const set: Record<string, unknown> = { updatedAt: at, updatedBy: by };
    for (const [k, v] of Object.entries(fields)) set[`settings.${k}`] = v;
    await this.db
      .collection(ENGINE_SETTINGS_COLLECTION)
      .updateOne({ ndid, hid }, { $set: set, $setOnInsert: { ndid, hid, createdAt: at } }, { upsert: true });
  }

  async touch(ndid: string, hid: string, by: SettingsActor, at: Date): Promise<void> {
    await this.saveOwn(ndid, hid, {}, by, at);
  }

  async saveNexon(ndid: string, hid: string, fields: Record<string, unknown>): Promise<boolean> {
    if (Object.keys(fields).length === 0) return true;
    const engines = this.db.collection("BookingEngineData");
    const prefixed = (prefix: string) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [`${prefix}.${k}`, v]));
    const own = await engines.updateOne({ ndid, hId: hid }, { $set: prefixed("Details") });
    if (own.matchedCount > 0) return true;
    const override = await engines.updateOne({ ndid, [`hotels.${hid}`]: { $exists: true } }, { $set: prefixed(`hotels.${hid}`) });
    return override.matchedCount > 0;
  }
}
