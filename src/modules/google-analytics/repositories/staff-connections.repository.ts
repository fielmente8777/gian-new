import mongoose from "mongoose";

/** One hotel property's Google Analytics connection, as the admin console lists them. */
export interface StaffAnalyticsConnection {
  /** null: an old nexon row whose hid no client has any more */
  ndid: string | null;
  hid: string;
  hotelName: string | null;
  propertyName: string | null;
  /** the Google login that reads it */
  googleEmail: string | null;
  /** the Analytics property id */
  propertyId: string | null;
}

interface ConnectionDocument {
  hid: string;
  ndid?: string;
  email?: string | null;
  property_id?: string | number | null;
}

interface ProfileDocument {
  ndid: string;
  hotelName?: string | null;
  hotels?: Record<string, { local?: unknown; location?: unknown } | null>;
}

/**
 * Every Analytics connection, for staff (read only). nexon's rows have no ndid: the client is
 * the profile that holds the hid (`hotels.<hid>`); when two profiles hold it, the row stays
 * unmatched rather than guessed. One query per collection, whatever the number of rows.
 */
export class StaffAnalyticsConnectionsRepository {
  async listAll(): Promise<StaffAnalyticsConnection[]> {
    const db = mongoose.connection;
    const rows = await db
      .collection<ConnectionDocument>("google_analytics")
      .find({ property_id: { $nin: [null, ""] } }, { projection: { _id: 0, hid: 1, ndid: 1, email: 1, property_id: 1 } })
      .toArray();
    if (rows.length === 0) return [];

    const ndids = [...new Set(rows.flatMap((r) => (r.ndid ? [r.ndid] : [])))];
    const orphanHids = [...new Set(rows.filter((r) => !r.ndid).map((r) => r.hid))];
    const profiles = await db
      .collection<ProfileDocument>("Zucks_profile")
      .find(
        {
          $or: [
            ...(ndids.length ? [{ ndid: { $in: ndids } }] : []),
            ...orphanHids.map((hid) => ({ [`hotels.${hid}`]: { $exists: true } })),
          ],
        },
        { projection: { _id: 0, ndid: 1, hotelName: 1, hotels: 1 } },
      )
      .toArray();

    const byNdid = new Map(profiles.map((p) => [p.ndid, p]));
    const holders = new Map<string, ProfileDocument[]>();
    for (const p of profiles) {
      for (const hid of Object.keys(p.hotels ?? {})) holders.set(hid, [...(holders.get(hid) ?? []), p]);
    }

    // the account's own row wins over nexon's row for the same property
    const seen = new Set<string>();
    const out: StaffAnalyticsConnection[] = [];
    for (const row of [...rows].sort((a, b) => Number(Boolean(b.ndid)) - Number(Boolean(a.ndid)))) {
      const candidates = holders.get(row.hid) ?? [];
      const profile = row.ndid ? byNdid.get(row.ndid) : candidates.length === 1 ? candidates[0] : undefined;
      const ndid = profile?.ndid ?? row.ndid ?? null;
      const key = `${ndid ?? "-"}|${row.hid}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const property = profile?.hotels?.[row.hid];
      out.push({
        ndid,
        hid: row.hid,
        hotelName: profile?.hotelName ?? null,
        propertyName: StaffAnalyticsConnectionsRepository.text(property?.local) ?? StaffAnalyticsConnectionsRepository.text(property?.location),
        googleEmail: row.email ?? null,
        propertyId: row.property_id == null ? null : String(row.property_id),
      });
    }
    return out.sort((a, b) => (a.hotelName ?? "~").localeCompare(b.hotelName ?? "~"));
  }

  private static text(value: unknown): string | null {
    return typeof value === "string" && value.trim() !== "" ? value : null;
  }
}
