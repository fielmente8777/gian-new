import type { ImportStore, MatchKeys, PartnerDraft } from "../services/partner-importer.js";
import type { Creator, Pool } from "../types/trade-directory.types.js";

export const ADMIN: Creator = { kind: "admin", id: "a1", email: "staff@eazotel.com", ndid: null, name: "Staff" };
export const CLIENT: Creator = { kind: "client", id: "u1", email: "owner@hotel.com", ndid: "N1", name: null };

/** The importer's store in memory: same matching as the Mongo repository. */
export class MemoryImportStore implements ImportStore {
  readonly rows: (PartnerDraft & { pool: Pool; createdBy: Creator })[] = [];
  private seq = 0;
  writes = 0;

  private inPool(pool: Pool) {
    return this.rows.filter((r) => r.pool.scope === pool.scope && r.pool.ownerNdid === pool.ownerNdid);
  }

  async findMatches(pool: Pool, keys: MatchKeys): Promise<PartnerDraft[]> {
    return this.inPool(pool)
      .filter(
        (r) =>
          r.phoneKeys.some((k) => keys.phoneKeys.includes(k)) ||
          r.emailKeys.some((k) => keys.emailKeys.includes(k)) ||
          (r.agencyKey !== null && keys.agencyKeys.includes(r.agencyKey)),
      )
      .map((r) => structuredClone({ ...r, changed: false }));
  }

  async existingKeys(pool: Pool, keys: Pick<MatchKeys, "phoneKeys" | "emailKeys">): Promise<Set<string>> {
    const out = new Set<string>();
    for (const r of this.inPool(pool))
      for (const k of [...r.phoneKeys, ...r.emailKeys]) if (keys.phoneKeys.includes(k) || keys.emailKeys.includes(k)) out.add(k);
    return out;
  }

  async save(pool: Pool, creator: Creator, _importId: string | null, drafts: PartnerDraft[]): Promise<string[]> {
    this.writes++;
    return drafts.map((d) => {
      if (d.id === null) {
        d.id = `p${++this.seq}`;
        this.rows.push(structuredClone({ ...d, changed: false, pool, createdBy: creator }));
      } else {
        const i = this.rows.findIndex((r) => r.id === d.id);
        this.rows[i] = structuredClone({ ...this.rows[i]!, ...d, changed: false });
      }
      return d.id;
    });
  }
}
