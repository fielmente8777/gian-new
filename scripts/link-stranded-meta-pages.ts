// Links the Facebook pages that a hotel's own "Sign in with Meta" saved without linking them to
// the hotel, so their leads were saved with no client (gian's old callback did that; it is fixed).
//
//   npx tsx scripts/link-stranded-meta-pages.ts            # dry run: lists what it would link
//   npx tsx scripts/link-stranded-meta-pages.ts --apply    # writes
//
// Same rule as the Integrations status's PAGES_NOT_LINKED warning (MetaPageOwnership.forProperty):
// a page linked to nobody in any sign-in, held in a client's own sign-in that holds no pages for
// other clients (so it isn't Eazotel's agency sign-in), goes to the property that signed in.
// Pages already linked anywhere are never touched. Each link is written to every copy of the page
// and to the admin audit log (meta_page.linked). Leads already lost are not recovered.
// Point MONGO_URI at a copy of the database to try it first.
import { parseArgs } from "node:util";

import { EnvValidationError, loadConfig } from "../src/config/index.js";
import { AdminAuditLogRepository } from "../src/modules/admin/repositories/admin-audit-log.repository.js";
import { MetaPageOwnership, MetaPagesModule } from "../src/modules/meta-pages/index.js";
import { PageConnectionsRepository } from "../src/modules/meta-pages/repositories/page-connections.repository.js";
import { Database } from "../src/shared/database/database.js";
import { LoggerFactory } from "../src/shared/logger/logger.js";

const { values } = parseArgs({ options: { apply: { type: "boolean", default: false } } });
const SCRIPT = "scripts/link-stranded-meta-pages.ts";

try {
  const config = loadConfig();
  const database = new Database(config.database, LoggerFactory.create(config.app));
  await database.connect();
  console.log(`Database "${config.database.MONGO_DB}" · ${values.apply ? "APPLYING" : "dry run (add --apply to write)"}\n`);

  const store = new PageConnectionsRepository();
  const meta = new MetaPagesModule({ store }).port;
  const audit = new AdminAuditLogRepository();
  const docs = await store.all();
  const agencies = MetaPageOwnership.agencies(docs);

  let found = 0;
  let linked = 0;
  for (const doc of docs) {
    if (agencies.has(doc.ndid)) continue;
    const property = { ndid: doc.ndid, hid: doc.hid };
    const stranded = (await meta.forProperty(property)).filter((p) => !p.leadsArrive);
    for (const page of stranded) {
      found++;
      if (!values.apply) {
        console.log(`would link  ${page.name ?? page.pageId} (${page.pageId})  →  ${doc.ndid} / ${doc.hid}`);
        continue;
      }
      const after = await meta.setLink(page.pageId, property);
      if (!after) continue;
      linked++;
      console.log(`linked      ${page.name ?? page.pageId} (${page.pageId})  →  ${doc.ndid} / ${doc.hid}`);
      await audit.create(
        {
          action: "meta_page.linked",
          actorEmail: SCRIPT,
          targetId: doc.ndid,
          changes: { link: { from: null, to: property } },
          details: { pageId: page.pageId, pageName: page.name, hid: doc.hid, copies: after.connections.length, script: SCRIPT },
        },
        new Date(),
      );
    }
  }

  console.log(`\nSign-ins checked: ${docs.length} (${agencies.size} agency) · pages linked to nobody: ${found}` + (values.apply ? ` · linked ${linked}` : ""));
  console.log(values.apply ? "Done." : "Nothing written. Run again with --apply to save.");
  await database.disconnect();
} catch (error) {
  console.error(error instanceof EnvValidationError ? error.message : error);
  process.exit(1);
}
