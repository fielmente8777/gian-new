import type { HomeLayoutRecord, HomeLayoutStore } from "../types/home-layout.types.js";

/** home_layouts in memory. */
export class InMemoryHomeLayouts implements HomeLayoutStore {
  rows: HomeLayoutRecord[] = [];

  async find(ndid: string, hid: string) {
    return this.rows.find((r) => r.ndid === ndid && r.hid === hid) ?? null;
  }
  async save(record: HomeLayoutRecord) {
    await this.remove(record.ndid, record.hid);
    this.rows.push(structuredClone(record));
    return record;
  }
  async remove(ndid: string, hid: string) {
    this.rows = this.rows.filter((r) => !(r.ndid === ndid && r.hid === hid));
  }
}
