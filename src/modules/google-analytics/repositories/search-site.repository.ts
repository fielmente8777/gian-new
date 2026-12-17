import mongoose from "mongoose";

import type { SearchSite, SearchSiteStore } from "../types/google-analytics.types.js";

interface SiteDocument {
  property_id: string;
  hid?: string;
  email?: string | null;
  site_url?: string;
  property_type?: string;
  raw_domain?: string;
  is_active?: boolean;
  auto_detected?: boolean;
  created_at?: Date;
  updated_at?: Date;
}

/** google_properties (nexon's shape): the Search Console site of each Analytics property. */
export class SearchSiteRepository implements SearchSiteStore {
  private get collection() {
    return mongoose.connection.collection<SiteDocument>("google_properties");
  }

  async find(propertyId: string): Promise<SearchSite | null> {
    const doc = await this.collection.findOne({ property_id: propertyId, is_active: true });
    if (!doc?.site_url) return null;
    return {
      siteUrl: doc.site_url,
      type: doc.property_type === "url_prefix" ? "url_prefix" : "domain",
      domain: doc.raw_domain ?? "",
      email: doc.email || null,
    };
  }

  async save(
    propertyId: string,
    hid: string,
    site: SearchSite,
    { autoDetected }: { autoDetected: boolean },
  ): Promise<void> {
    const now = new Date();
    await this.collection.updateOne(
      { property_id: propertyId },
      {
        $set: {
          hid,
          email: site.email,
          site_url: site.siteUrl,
          property_type: site.type,
          raw_domain: site.domain,
          is_active: true,
          auto_detected: autoDetected,
          updated_at: now,
        },
        $setOnInsert: { created_at: now },
      },
      { upsert: true },
    );
  }
}
