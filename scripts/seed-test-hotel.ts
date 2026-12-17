// Adds one test hotel to a LOCAL database, so the booking engine and its AI booking chat can be
// tried end to end on a developer machine (a fresh local database has no hotels at all).
//
//   npm run test-hotel:seed              # add (or reset) the test hotel
//   npm run test-hotel:seed -- --remove  # take it out again, with its test bookings
//
// It refuses to run unless MONGO_URI points at localhost: it must never write to a shared or
// live database. The data has the same shape as nexon's (BookingEngineData, Zucks_profile, Rooms),
// like booking-engine.mongo.test.ts. Payment is "pay at the hotel" only, so no Razorpay keys
// are needed and nothing is charged.
import { parseArgs } from "node:util";

import mongoose from "mongoose";

import { EnvValidationError, loadConfig } from "../src/config/index.js";
import { Database } from "../src/shared/database/database.js";
import { LoggerFactory } from "../src/shared/logger/logger.js";

const { values } = parseArgs({ options: { remove: { type: "boolean", default: false } } });

export const TEST_NDID = "local-test-hotel";
export const TEST_HID = "10000001";

const isLocal = (uri: string) => /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(uri);

try {
  const config = loadConfig();
  if (!isLocal(config.database.MONGO_URI)) {
    console.error("Refusing: MONGO_URI is not a localhost database. This script only seeds local test data.");
    process.exit(1);
  }
  const database = new Database(config.database, LoggerFactory.create(config.app));
  await database.connect();
  const db = mongoose.connection;
  const mine = { ndid: TEST_NDID };

  // start clean every time (only this test account's documents)
  await Promise.all([
    db.collection("BookingEngineData").deleteMany(mine),
    db.collection("Zucks_profile").deleteMany({ uId: TEST_NDID }),
    db.collection("Rooms").deleteMany(mine),
    db.collection("Bookings").deleteMany(mine),
  ]);

  if (values.remove) {
    console.log(`Removed the test hotel from "${config.database.MONGO_DB}".`);
  } else {
    await db.collection("BookingEngineData").insertOne({
      ndid: TEST_NDID,
      hId: TEST_HID,
      Details: {
        HotelName: "Local Test Resort",
        Colors: { ButtonColor: "#1D4ED8" },
        Footer: {
          Address: "12 Lake Road",
          City: "Udaipur",
          Phone: "9876543210",
          WhatsApp: "9876543210",
          Email: "frontdesk@example.com",
          AboutText:
            "<p>A quiet lakeside resort for testing. Breakfast is served 7:30–10:30 am in the garden restaurant. Free Wi-Fi and parking. Check-in from 2 pm, check-out by 11 am.</p>",
        },
        CancellationPolicy: "<p>Free cancellation up to 48 hours before check-in. After that, the first night is charged.</p>",
        PrivacyPolicy: "<p>We use your name, phone and email only to manage your booking.</p>",
        TermsConditions: "<p>Valid photo ID is needed at check-in. Pets are not allowed.</p>",
        isOnlinePayment: false,
        isPayatHotel: true,
        isSemiPayment: false,
        addTax: true,
      },
    });
    await db.collection("Zucks_profile").insertOne({
      uId: TEST_NDID,
      hotelName: "Local Test Resort",
      hotelEmail: "frontdesk@example.com",
      currency: "INR",
      hoteladdress: { city: "Udaipur", State: "Rajasthan" },
    });
    // nexon keeps numbers as text; noOfRooms is the default inventory each night
    await db.collection("Rooms").insertMany([
      { ndid: TEST_NDID, hId: TEST_HID, roomType: "1", roomNumbers: ["101", "102", "103", "104", "105"], inMaintanance: [], roomName: "Deluxe Room", roomSubheading: "Garden view, king bed", adult: "2", child: "1", noOfRooms: "5", price: "4500", isWeekendFormat: false, changedPrice: {}, inventoryStatus: {}, roomImage: [] },
      { ndid: TEST_NDID, hId: TEST_HID, roomType: "2", roomNumbers: ["201", "202"], inMaintanance: [], roomName: "Lake View Suite", roomSubheading: "Lake view, living area", adult: "3", child: "1", noOfRooms: "2", price: "8000", isWeekendFormat: true, changedPrice: { weekday: "8000", weekend: "9500" }, inventoryStatus: {}, roomImage: [] },
      { ndid: TEST_NDID, hId: TEST_HID, roomType: "3", roomNumbers: ["301", "302", "303"], inMaintanance: [], roomName: "Family Room", roomSubheading: "Two queen beds", adult: "4", child: "2", noOfRooms: "3", price: "6500", isWeekendFormat: false, changedPrice: {}, inventoryStatus: {}, roomImage: [] },
    ]);
    console.log(`Test hotel added to "${config.database.MONGO_DB}": Local Test Resort (ndid=${TEST_NDID}, hid=${TEST_HID}).`);
    console.log(`Open the booking engine at  /?id=${TEST_NDID}&hid=${TEST_HID}`);
  }
  await database.disconnect();
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exitCode = 1;
}
