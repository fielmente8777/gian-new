// Lets a dashboard on this computer show the LOCAL database's bookings on its Front Desk.
//
//   npx tsx scripts/local-front-desk-login.ts <ndid> <path of the dashboard's .env.local>
//
// Adds a local owner login for that hotel account and writes a 15-day token for it (signed with
// the local AUTH_LEGACY_JWT_SECRET) to the dashboard's .env.local. Run it again when it expires.
// It refuses to run unless MONGO_URI points at localhost.
import { writeFileSync } from "node:fs";

import mongoose from "mongoose";

import { loadConfig } from "../src/config/index.js";
import { LegacyTokenService } from "../src/modules/auth/services/legacy-token.service.js";
import { Database } from "../src/shared/database/database.js";
import { LoggerFactory } from "../src/shared/logger/logger.js";

const [ndid, envFile] = process.argv.slice(2);
const config = loadConfig();
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(config.database.MONGO_URI)) {
  console.error("Refusing: MONGO_URI is not a localhost database.");
  process.exit(1);
}
if (!ndid || !envFile || !config.auth.AUTH_LEGACY_JWT_SECRET) {
  console.error("Needs <ndid> <.env.local path>, and AUTH_LEGACY_JWT_SECRET in .env (any random 32+ characters, only for this computer).");
  process.exit(1);
}
const database = new Database(config.database, LoggerFactory.create(config.app));
await database.connect();
const email = `front-desk-${ndid}@local.test`.toLowerCase();
await mongoose.connection.collection("Zucks_users").updateOne(
  { emailId: email },
  { $set: { ndid, displayName: "Local front desk", isAdmin: true, isActive: true, role: "admin" } },
  { upsert: true },
);
await database.disconnect();
const token = await new LegacyTokenService(config.auth).sign(email);
writeFileSync(
  envFile,
  `# Made by gian-new/scripts/local-front-desk-login.ts: the Front Desk shows the local database.\n` +
    `VITE_LOCAL_FRONT_DESK_URL=http://localhost:${config.app.PORT}\nVITE_LOCAL_FRONT_DESK_TOKEN=${token}\n`,
);
console.log(`Saved to ${envFile}`);
