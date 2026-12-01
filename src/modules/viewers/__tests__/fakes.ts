import { randomUUID } from "node:crypto";

import { LoginIdTakenError } from "../errors/viewers.errors.js";
import type { ViewerAccount, ViewerAccountStore, HotelLookup } from "../types/viewers.types.js";

/** Same rules as ViewerAccountRepository (unique Login ID, scoped by ndid), in memory. */
export class InMemoryViewerAccounts implements ViewerAccountStore {
  readonly rows = new Map<string, ViewerAccount>();

  async create(doc: Omit<ViewerAccount, "id">) {
    if ([...this.rows.values()].some((r) => r.loginId === doc.loginId)) throw new LoginIdTakenError(doc.loginId);
    const id = randomUUID().replace(/-/g, "").slice(0, 24);
    const row = { ...doc, id };
    this.rows.set(id, row);
    return { ...row };
  }

  async findById(id: string) {
    const row = this.rows.get(id);
    return row ? { ...row } : null;
  }

  async findByLoginId(loginId: string) {
    const row = [...this.rows.values()].find((r) => r.loginId === loginId);
    return row ? { ...row } : null;
  }

  async listByNdid(ndid: string) {
    return [...this.rows.values()].filter((r) => r.ndid === ndid).map((r) => ({ ...r }));
  }

  async loginIdsTaken(loginIds: string[]) {
    return [...this.rows.values()].map((r) => r.loginId).filter((id) => loginIds.includes(id));
  }

  async update(id: string, ndid: string, set: Partial<ViewerAccount>, options: { bumpVersion?: boolean } = {}) {
    const row = this.rows.get(id);
    if (!row || row.ndid !== ndid) return null;
    const next = { ...row, ...set, tokenVersion: row.tokenVersion + (options.bumpVersion ? 1 : 0) };
    this.rows.set(id, next);
    return { ...next };
  }

  async remove(id: string, ndid: string) {
    const row = this.rows.get(id);
    if (!row || row.ndid !== ndid) return false;
    return this.rows.delete(id);
  }
}

/** Fast stand-in for bcrypt. */
export const plainPasswords = {
  hash: async (plain: string) => `hashed:${plain}`,
  verify: async (plain: string, hash: string) => hash === `hashed:${plain}`,
  burn: async () => undefined,
};

export const NDID = "tenant-north";
export const hotels: HotelLookup = async (ndid) =>
  ndid === NDID
    ? {
        hotelName: "North Wellness",
        properties: [
          { hid: "11111111", name: "North Wellness Resort" },
          { hid: "22222222", name: "North Wellness Spa" },
        ],
      }
    : null;
