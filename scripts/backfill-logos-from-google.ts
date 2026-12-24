// Gives older clients the logo of their own website (and their kind of business) from their
// Google listing, where they still show the stock placeholder logo.
//
// Why: sign-ups before 2026-12-24 got a stock logo (pngtree / nicepng) on their website, booking
// engine and dashboard. New sign-ups now get the logo found on the website from their Google
// listing (accounts → hotel-logo); this does the same for the old ones.
//
//   SERP_API_KEY=... npx tsx scripts/backfill-logos-from-google.ts             # dry run: lists what it finds
//   SERP_API_KEY=... npx tsx scripts/backfill-logos-from-google.ts --apply     # writes
//   options: --limit 40 (Google searches this run)  --ndid <id> (one client)  --cache <file>
//
// How, per property still showing a placeholder logo (test accounts skipped):
// 1. its Google Maps listing, searched by "<name> <city> <state>" (SerpApi: one search each;
//    answers are kept in the cache file, so the --apply run after a dry run searches nothing);
//    only a listing whose name and city match is used;
// 2. the website on that listing → its logo (WebsiteLogoFinder: schema.org/og logo, a picture
//    named "logo", else the home-screen icon; PNG/JPEG/WebP of 64 px or more);
// 3. the logo is copied to media.eazotel.com and saved over the placeholder only (WebsiteData +
//    both BookingEngineData copies; a logo the hotel chose is never touched);
// 4. the client's kind of business (Zucks_profile.businessCategory) is set from Google's type
//    only when it has none.
// Not found → left as it is. Each change goes to the admin audit log; the report file lists the
// old values for an undo. Safe to run again.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";

import mongoose from "mongoose";

import { EnvValidationError, loadConfig } from "../src/config/index.js";
import { AdminAuditLogRepository } from "../src/modules/admin/repositories/admin-audit-log.repository.js";
import { GoogleListingSearch, GoogleTypeCategory, HotelLogoModule, LogoPlaceholder, type GoogleListing } from "../src/modules/hotel-logo/index.js";
import { ProfilesModule } from "../src/modules/profiles/index.js";
import { UsersModule } from "../src/modules/users/index.js";
import { Database } from "../src/shared/database/database.js";
import { LoggerFactory } from "../src/shared/logger/logger.js";

const { values } = parseArgs({
  options: {
    apply: { type: "boolean", default: false },
    limit: { type: "string", default: "40" },
    ndid: { type: "string" },
    cache: { type: "string", default: resolve("..", "docs", "logo-backfill", "google-listings.json") },
  },
});
const SCRIPT = "scripts/backfill-logos-from-google.ts";
const searchLimit = Math.max(0, Number(values.limit) || 0);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Cache = Record<string, { at: string; listings: GoogleListing[] }>;

try {
  const config = loadConfig();
  const logger = LoggerFactory.create(config.app);
  const database = new Database(config.database, logger);
  await database.connect();
  console.log(`Database "${config.database.MONGO_DB}" · ${values.apply ? "APPLYING" : "dry run (add --apply to write)"} · up to ${searchLimit} Google searches\n`);

  const profiles = new ProfilesModule().port;
  const users = new UsersModule().port;
  const logos = new HotelLogoModule({ config: config.aws, logger }).service;
  const audit = new AdminAuditLogRepository();
  const google = process.env.SERP_API_KEY ? new GoogleListingSearch(process.env.SERP_API_KEY) : null;
  const cache: Cache = JSON.parse(await readFile(values.cache, "utf8").catch(() => "{}"));
  const saveCache = async () => {
    await mkdir(dirname(values.cache), { recursive: true });
    await writeFile(values.cache, JSON.stringify(cache, null, 1));
  };

  // every property whose website still shows a placeholder (only the logo strings are read)
  const docs = await mongoose.connection
    .collection("WebsiteData")
    .find(values.ndid ? { ndid: values.ndid } : {}, { projection: { _id: 0, ndid: 1, hotels: 1 } })
    .toArray();
  const targets: { ndid: string; hid: string }[] = [];
  for (const doc of docs) {
    if (typeof doc.ndid !== "string" || !doc.hotels || typeof doc.hotels !== "object" || Array.isArray(doc.hotels)) continue;
    for (const [hid, hotel] of Object.entries(doc.hotels as Record<string, { Footer?: { Logo?: unknown } }>)) {
      if (LogoPlaceholder.is(hotel?.Footer?.Logo)) targets.push({ ndid: doc.ndid, hid });
    }
  }
  const testAccounts = new Set(await users.ownerNdidsWithEmailDomains(config.admin.ADMIN_TEST_EMAIL_DOMAINS));

  const counts = { properties: targets.length, test: 0, noProfile: 0, noListing: 0, noWebsite: 0, noLogo: 0, logo: 0, category: 0, searched: 0, notSearched: 0 };
  const report: Record<string, unknown>[] = [];
  const categoryDone = new Set<string>();

  for (const { ndid, hid } of targets) {
    if (testAccounts.has(ndid)) {
      counts.test++;
      continue;
    }
    const profile = await profiles.findByNdid(ndid);
    const property = profile?.properties.find((p) => p.hid === hid);
    const name = (property?.name || profile?.hotelName || "").trim();
    if (!profile || !name) {
      counts.noProfile++;
      continue;
    }
    const city = property?.city ?? null;
    const query = [name, city, property?.state].filter(Boolean).join(" ");
    const label = `${ndid.slice(0, 8)} ${hid}  ${name}${city ? `, ${city}` : ""}`;

    // 1. the Google listing (cached)
    if (!cache[query]) {
      if (!google || counts.searched >= searchLimit) {
        counts.notSearched++;
        continue;
      }
      try {
        cache[query] = { at: new Date().toISOString(), listings: await google.search(query) };
      } catch (error) {
        console.log(`search failed ${label}: ${(error as Error).message}`);
        counts.notSearched++;
        continue;
      }
      counts.searched++;
      await saveCache();
      await sleep(1200); // SerpApi: one search at a time, gently
    }
    const listing = GoogleListingSearch.pick(cache[query].listings, name, city);
    if (!listing) {
      counts.noListing++;
      console.log(`no listing   ${label}`);
      continue;
    }
    const line: Record<string, unknown> = { ndid, hid, name, google: listing.title, website: listing.website || null, types: listing.types.slice(0, 3) };

    // 2-3. the logo from the listing's website
    if (!listing.website) {
      counts.noWebsite++;
      line.logo = "no website on Google";
    } else {
      const before = await logos.currentLogo(ndid, hid);
      const result = await logos.fillFromWebsite(ndid, hid, listing.website, { dryRun: !values.apply });
      line.logo = result.outcome;
      if (result.outcome === "saved" || result.outcome === "found") {
        counts.logo++;
        Object.assign(line, { logoUrl: result.url, logoSource: result.sourceUrl, size: `${result.width}x${result.height}`, before });
        if (result.outcome === "saved") {
          await audit.create(
            {
              action: "client.logo_from_website",
              actorEmail: SCRIPT,
              targetId: ndid,
              targetEmail: profile.hotelEmail ?? null,
              changes: { logo: { from: before ?? null, to: result.url } },
              details: { hid, hotelName: name, website: listing.website, source: result.sourceUrl, google: listing.title, script: SCRIPT },
            },
            new Date(),
          );
        }
      } else if (result.outcome === "not_found") counts.noLogo++;
    }

    // 4. the kind of business, only when the client has none
    const code = GoogleTypeCategory.codeOf(listing.types);
    if (code && !profile.businessCategory && !categoryDone.has(ndid)) {
      categoryDone.add(ndid);
      counts.category++;
      line.category = code;
      if (values.apply) {
        await profiles.setBusinessCategory(ndid, code);
        await audit.create(
          {
            action: "client.business_category_from_google",
            actorEmail: SCRIPT,
            targetId: ndid,
            targetEmail: profile.hotelEmail ?? null,
            changes: { businessCategory: { from: null, to: code } },
            details: { hid, hotelName: name, googleTypes: listing.types.slice(0, 5), script: SCRIPT },
          },
          new Date(),
        );
      }
    }
    report.push(line);
    console.log(
      `${values.apply ? "done " : "found"}  ${label}  →  logo: ${line.logoUrl ?? line.logo}` + (line.category ? `  · type: ${line.category}` : ""),
    );
  }

  const reportFile = resolve(dirname(values.cache), `report-${values.apply ? "applied" : "dry-run"}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await mkdir(dirname(reportFile), { recursive: true });
  await writeFile(reportFile, JSON.stringify({ script: SCRIPT, applied: values.apply, counts, report }, null, 1));
  console.log(`\n${JSON.stringify(counts)}`);
  console.log(`Report: ${reportFile}`);
  if (counts.notSearched) console.log(`${counts.notSearched} properties not searched (limit ${searchLimit} or no SERP_API_KEY): run again to go on.`);
  console.log(values.apply ? "Done." : "Nothing written. Run again with --apply to save.");
  await database.disconnect();
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exit(1);
}
