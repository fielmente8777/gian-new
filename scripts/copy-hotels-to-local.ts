// Copies onboarded hotels from a SOURCE database (e.g. production) into your LOCAL database, so
// the booking engine and its AI booking chat can be tested on real hotel setups without touching
// production. Read-only on the source: it only runs find() there.
//
//   SOURCE_MONGO_URI="mongodb+srv://…/Courage" npm run hotels:copy-local -- --search "tech"   # list matches
//   SOURCE_MONGO_URI=… npm run hotels:copy-local -- --ndid <ndid> [--ndid <ndid2>]          # copy accounts
//   SOURCE_MONGO_URI=… npm run hotels:copy-local -- --all                                     # every bookable account
//
// What is copied, per account (ndid), all its locations: BookingEngineData, Rooms,
// booking_engine_settings, the Footer/Links of WebsiteData, and the few Zucks_profile fields the
// booking engine reads. Never bookings, guests, users or payment records. Razorpay keys are
// removed from the copy, so a local test can never take a real payment: local copies offer
// "pay at the hotel" only.
//
// The target is gian-new's own MONGO_URI/MONGO_DB and must be localhost. A copied account's
// local documents are replaced on every run (local test bookings stay).
import { parseArgs } from "node:util";

import mongoose, { type Connection } from "mongoose";

import { EnvValidationError, loadConfig } from "../src/config/index.js";

const { values } = parseArgs({
  options: {
    search: { type: "string" },
    ndid: { type: "string", multiple: true, default: [] },
    all: { type: "boolean", default: false },
  },
});

const isLocal = (uri: string) => /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(uri);
const PROFILE_FIELDS = { uId: 1, hotelName: 1, hotelEmail: 1, hotelPhone: 1, currency: 1, domain: 1, hoteladdress: 1, hotels: 1 } as const;

type Doc = Record<string, unknown>;

/** The source database name: SOURCE_MONGO_DB, else the URI's path (…mongodb.net/Courage), else Courage. */
function sourceDb(uri: string): string {
  if (process.env.SOURCE_MONGO_DB) return process.env.SOURCE_MONGO_DB;
  const path = uri.replace(/^mongodb(\+srv)?:\/\/[^/]+/, "").split("?")[0]!.replace(/^\//, "");
  return path || "Courage";
}

/** Only the parts of a CMS document the booking engine reads: hotels.<hid>.Footer / Links. */
function websiteSubset(doc: Doc): Doc {
  const hotels = (doc.hotels ?? {}) as Record<string, Doc>;
  return {
    ndid: doc.ndid,
    hotels: Object.fromEntries(Object.entries(hotels).map(([hid, h]) => [hid, { Footer: h?.Footer, Links: h?.Links }])),
  };
}

/** No live payment keys on a developer machine. */
function withoutPaymentKeys(doc: Doc): Doc {
  const strip = (d: unknown) => {
    if (!d || typeof d !== "object") return d;
    const copy = { ...(d as Doc) };
    delete copy.Gateway;
    copy.isOnlinePayment = false;
    copy.isSemiPayment = false;
    copy.isPayatHotel = true;
    return copy;
  };
  const hotels = doc.hotels as Record<string, unknown> | undefined;
  return {
    ...doc,
    Details: strip(doc.Details),
    ...(hotels ? { hotels: Object.fromEntries(Object.entries(hotels).map(([hid, h]) => [hid, strip(h)])) } : {}),
  };
}

async function listMatches(source: Connection, text: string) {
  const q = text.trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const docs = await source
    .collection("BookingEngineData")
    .find({ $or: [{ "Details.HotelName": { $regex: q, $options: "i" } }, { "Details.Footer.City": { $regex: q, $options: "i" } }] }, { projection: { ndid: 1, hId: 1, "Details.HotelName": 1, "Details.Footer.City": 1 } })
    .limit(30)
    .toArray();
  if (!docs.length) return console.log(`No hotel matches "${text}".`);
  for (const d of docs) {
    const details = (d.Details ?? {}) as { HotelName?: string; Footer?: { City?: string } };
    console.log(`${details.HotelName ?? "(no name)"} · ${details.Footer?.City ?? ""}   --ndid ${d.ndid}   (hid ${d.hId})`);
  }
}

async function bookableNdids(source: Connection): Promise<string[]> {
  const withRooms = await source.collection("Rooms").distinct("ndid");
  const engines = await source.collection("BookingEngineData").distinct("ndid", { ndid: { $in: withRooms } });
  return engines.map(String);
}

async function copyAccount(source: Connection, target: Connection, ndid: string) {
  const [engines, rooms, settings, websites, profiles] = await Promise.all([
    source.collection("BookingEngineData").find({ ndid }).toArray(),
    source.collection("Rooms").find({ ndid }).toArray(),
    source.collection("booking_engine_settings").find({ ndid }).toArray(),
    source.collection("WebsiteData").find({ ndid }, { projection: { ndid: 1, hotels: 1 } }).toArray(),
    source.collection("Zucks_profile").find({ uId: ndid }, { projection: PROFILE_FIELDS }).toArray(),
  ]);
  if (!engines.length) return console.log(`  ${ndid}: no booking engine data, skipped`);

  // replace this account's local copies (never its local test bookings)
  await Promise.all([
    target.collection("BookingEngineData").deleteMany({ ndid }),
    target.collection("Rooms").deleteMany({ ndid }),
    target.collection("booking_engine_settings").deleteMany({ ndid }),
    target.collection("WebsiteData").deleteMany({ ndid }),
    target.collection("Zucks_profile").deleteMany({ uId: ndid }),
  ]);
  await target.collection("BookingEngineData").insertMany(engines.map((d) => withoutPaymentKeys(d as Doc)));
  if (rooms.length) await target.collection("Rooms").insertMany(rooms);
  if (settings.length) await target.collection("booking_engine_settings").insertMany(settings);
  if (websites.length) await target.collection("WebsiteData").insertMany(websites.map((d) => websiteSubset(d as Doc)));
  if (profiles.length) await target.collection("Zucks_profile").insertMany(profiles);

  for (const e of engines) {
    const name = ((e.Details ?? {}) as { HotelName?: string }).HotelName ?? "(no name)";
    const roomCount = rooms.filter((r) => r.hId === e.hId).length;
    console.log(`  ${name}: ${roomCount} room types   →  /?id=${ndid}&hid=${e.hId}`);
  }
}

try {
  const config = loadConfig();
  const sourceUri = process.env.SOURCE_MONGO_URI;
  if (!sourceUri) throw new Error("Set SOURCE_MONGO_URI to the database to copy from.");
  if (!isLocal(config.database.MONGO_URI)) throw new Error("Refusing: gian-new's MONGO_URI is not a localhost database.");
  if (isLocal(sourceUri) && sourceDb(sourceUri) === config.database.MONGO_DB) throw new Error("Source and target are the same database.");

  const source = await mongoose.createConnection(sourceUri, { dbName: sourceDb(sourceUri), readPreference: "secondaryPreferred", serverSelectionTimeoutMS: 15_000 }).asPromise();
  const target = await mongoose.createConnection(config.database.MONGO_URI, { dbName: config.database.MONGO_DB, serverSelectionTimeoutMS: 5_000 }).asPromise();
  try {
    if (values.search) {
      await listMatches(source, values.search);
    } else {
      const ndids = values.all ? await bookableNdids(source) : values.ndid;
      if (!ndids.length) throw new Error("Give --search <text>, --ndid <ndid> or --all.");
      console.log(`Copying ${ndids.length} account(s) into local "${config.database.MONGO_DB}" (source is only read):`);
      for (const ndid of ndids) await copyAccount(source, target, ndid);
      console.log("Done. Online payment is off in the copies (pay at the hotel only).");
    }
  } finally {
    await Promise.all([source.close(), target.close()]);
  }
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : (error as Error).message);
  process.exitCode = 1;
}
