import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { ColumnMapper } from "../services/column-mapper.js";
import { PartnerImporter } from "../services/partner-importer.js";
import { PartnerNormalizer } from "../services/partner-normalizer.js";
import { OutreachDesign } from "../services/outreach-design.js";
import { PartnerView } from "../services/partner-view.js";
import { PartnerRepository } from "../repositories/partner.repository.js";
import { CsvParser, SheetLink } from "../services/sheet-link.js";
import { BUILT_IN_CATEGORIES, SHARED_POOL, type CategoryDef, type PartnerInput, type PartnerRecord } from "../types/trade-directory.types.js";
import { CategoryMatcher } from "../services/category-matcher.js";
import { ImportAnalyzer } from "../services/import-analyzer.js";
import { IndiaPlaces } from "../services/india-places.js";
import { ADMIN, CLIENT, MemoryImportStore } from "./fakes.js";

const now = new Date("2026-11-27T10:00:00Z");

async function run(store: MemoryImportStore, rows: PartnerInput[], pool = SHARED_POOL, creator = ADMIN) {
  const importer = new PartnerImporter(store);
  return (await importer.importBatch({ pool, creator, importId: "i1", rows, defaultSegment: "travel_agent", now })).counts;
}

describe("PartnerNormalizer", () => {
  it("reads Indian numbers in every common form, mobiles first", () => {
    const phones = PartnerNormalizer.phones(["011-2345 6789 / +91-98100-12345", "09810054321, 919810012345"]);
    assert.deepEqual(
      phones.map((p) => p.key),
      ["9810012345", "9810054321", "1123456789"],
    );
    assert.equal(phones[0]!.display, "+91 98100 12345");
    assert.equal(phones[0]!.mobile, true);
    assert.equal(phones[2]!.mobile, false);
  });

  it("splits two mobiles written with only a space, drops junk", () => {
    assert.deepEqual(
      PartnerNormalizer.phones(["98100 12345 98100 54321", "0000000000", "12345"]).map((p) => p.key),
      ["9810012345", "9810054321"],
    );
  });

  it("finds every email in a cell and flags typos", () => {
    assert.deepEqual(PartnerNormalizer.emails(["Info@Agency.com; sales@agency.com", "INFO@agency.com"]), [
      "info@agency.com",
      "sales@agency.com",
    ]);
    assert.equal(PartnerNormalizer.emailLooksWrong("abc@gmail.comer"), true);
    assert.equal(PartnerNormalizer.emailLooksWrong("abc@agency.co.in"), false);
  });

  it("compares agency names without legal and filler words", () => {
    assert.equal(PartnerNormalizer.nameKey("M/s. Sarva Tours & Travels Pvt. Ltd."), "sarva");
    assert.equal(PartnerNormalizer.nameKey("SARVA TRAVELS"), "sarva");
    assert.equal(PartnerNormalizer.nameKey("*"), null);
  });

  it("maps category words to segments", () => {
    assert.equal(PartnerNormalizer.segment("Wedding Planner", "travel_agent"), "wedding_planner");
    assert.equal(PartnerNormalizer.segment("MICE", "travel_agent"), "mice");
    assert.equal(PartnerNormalizer.segment("", "wellness"), "wellness");
    // the real master sheet's values
    assert.equal(PartnerNormalizer.segmentOf("Travel Blogger / Influencer"), "blogger");
    assert.equal(PartnerNormalizer.segmentOf("Instagram Lead"), "instagram");
    assert.equal(PartnerNormalizer.segmentOf("Spiritual Organisation"), "spiritual");
    assert.equal(PartnerNormalizer.segmentOf("Yoga & Retreat"), "yoga_retreat");
    assert.equal(PartnerNormalizer.segmentOf("Spain"), null);
  });

  it("guesses the import's category from the tab, then the file name, never from a mixed name", () => {
    const hint = PartnerNormalizer.segmentHint;
    assert.equal(hint("Naad TA , Wellness and Yoga agents data.xlsx › Wedding Planner"), "wedding_planner");
    assert.equal(hint("Naad TA , Wellness and Yoga agents data.xlsx › Yoga Agents"), "yoga_retreat");
    assert.equal(hint("Naad TA , Wellness and Yoga agents data.xlsx › Sheet6"), "unsorted");
    assert.equal(hint("Delhi Travel agents  Wedding Planner.xlsx › Delhi NCR"), "unsorted");
    assert.equal(hint("Travel_Agent__Partner_Contacts_-_Master.xlsx › All Contacts"), "travel_agent");
    assert.equal(hint(null), "unsorted");
  });

  it("picks a row's category: its own column, the import hint, the name, else unsorted", () => {
    const pick = PartnerNormalizer.pickSegment;
    assert.equal(pick({ segment: "MICE", company: "Royal Tours" }, "wedding_planner"), "mice");
    assert.equal(pick({ company: "Royal Tours" }, "wedding_planner"), "wedding_planner");
    assert.equal(pick({ company: "NK Wedding Planners" }, "unsorted"), "wedding_planner");
    assert.equal(pick({ company: "Sarva Tours & Travels" }, "unsorted"), "travel_agent");
    assert.equal(pick({ company: "GIG Hospitality" }, "unsorted"), "unsorted");
  });

  it("an unsorted partner takes the category a later row knows", async () => {
    const store = new MemoryImportStore();
    const importer = new PartnerImporter(store);
    const base = { pool: SHARED_POOL, creator: ADMIN, importId: null, now: new Date() };
    await importer.importBatch({ ...base, rows: [{ company: "GIG Hospitality", phones: ["9876543210"] }], defaultSegment: "unsorted" });
    await importer.importBatch({ ...base, rows: [{ company: "GIG Hospitality", phones: ["9876543210"] }], defaultSegment: "mice" });
    assert.equal(store.rows[0]!.fields.segment, "mice");
  });

  it("drops rows with no name and no contact", () => {
    assert.equal(PartnerNormalizer.clean({ company: "-", notes: "call later" }, "travel_agent"), null);
    assert.ok(PartnerNormalizer.clean({ emails: ["x@y.com"] }, "travel_agent"));
  });
});

describe("ColumnMapper", () => {
  it("understands the master sheet and old sheets' typos", () => {
    const m = new ColumnMapper(["ID", "Company / Agency", "Contact Person", "Mobile / Phone", "Other Phones", "Email", "City", "State / Region", "Segment"]);
    const row = m.map(["C-00001", "Adventure Andaman", "V. Murli", "9600000034", "044-2222 3333", "c@aa.com", "Port Blair", "Andaman & Nicobar", "Travel Agent"]);
    assert.equal(row.company, "Adventure Andaman");
    assert.deepEqual(row.phones, ["9600000034", "044-2222 3333"]);
    assert.equal(row.ref, "C-00001");
    const old = new ColumnMapper(["Sr. No.", "Travel Comapany's ", "Number ", "Person Name ", "Destignation"]);
    assert.deepEqual(old.recognised.sort(), ["company", "designation", "person", "phones"]);
  });

  it("treats Name as the person only when a company column exists", () => {
    assert.equal(new ColumnMapper(["Name", "Phone"]).map(["Royal Tours", "9810012345"]).company, "Royal Tours");
    assert.equal(new ColumnMapper(["NAME", "TRAVEL AGENCY"]).map(["Ravi", "Royal Tours"]).person, "Ravi");
  });
});

describe("PartnerImporter: duplicates", () => {
  it("same email or phone = one partner; the new phone/email is added", async () => {
    const store = new MemoryImportStore();
    const counts = await run(store, [
      { company: "Sarva Travels", phones: ["9810012345"], emails: ["info@sarva.in"], city: "Delhi" },
      { company: "Sarva Travels", phones: ["9810012345"], emails: ["info@sarva.in"], city: "Delhi" },
      { company: "Sarva Tours", phones: ["+91 98100 12345"], emails: ["sales@sarva.in"] },
    ]);
    assert.equal(store.rows.length, 1);
    assert.deepEqual(store.rows[0]!.fields.emails, ["info@sarva.in", "sales@sarva.in"]);
    assert.equal(counts.inserted, 1);
    assert.equal(counts.duplicates, 1);
    assert.equal(counts.merged, 1);
    assert.equal(store.writes, 1, "one bulk write per batch");
  });

  it("same agency + city + person with a different number = same agency, number added", async () => {
    const store = new MemoryImportStore();
    await run(store, [
      { company: "Garg Holidays", person: "Sukhvinder", phones: ["9810011111"], city: "Delhi" },
      { company: "Garg Holidays", person: "Mr. Sukhvinder", phones: ["9810022222"], city: "Delhi" },
    ]);
    assert.equal(store.rows.length, 1);
    assert.deepEqual(store.rows[0]!.phoneKeys, ["9810011111", "9810022222"]);
  });

  it("same agency name, different person = two contacts; no city = never merged on name", async () => {
    const store = new MemoryImportStore();
    await run(store, [
      { company: "Garg Holidays", person: "Sukhvinder", phones: ["9810011111"], city: "Delhi" },
      { company: "Garg Holidays", person: "Nitin", phones: ["9810033333"], city: "Delhi" },
      { company: "Royal Holidays", phones: ["9810044444"] },
      { company: "Royal Holidays", phones: ["9810055555"] },
    ]);
    assert.equal(store.rows.length, 4);
  });

  it("a phone owned by an agency with another name is kept apart and marked for review", async () => {
    const store = new MemoryImportStore();
    const counts = await run(store, [
      { company: "Blue Sky Tours", phones: ["9810012345"] },
      { company: "Green Leaf Holidays", phones: ["9810012345"] },
    ]);
    assert.equal(store.rows.length, 2);
    assert.equal(store.rows[1]!.status, "review");
    assert.deepEqual(store.rows[1]!.reviewReasons, ["shared_contact"]);
    assert.equal(counts.review, 1);
  });

  it("merging fills gaps but never overwrites", async () => {
    const store = new MemoryImportStore();
    await run(store, [{ company: "Alpha DMC", emails: ["a@alpha.com"], city: "Goa" }]);
    await run(store, [{ company: "Alpha DMC", emails: ["a@alpha.com"], city: "Mumbai", person: "Asha", state: "Goa" }]);
    const f = store.rows[0]!.fields;
    assert.equal(f.city, "Goa");
    assert.equal(f.person, "Asha");
    assert.equal(f.state, "Goa");
  });

  it("a client's import stays in its own list and says what is already in the directory", async () => {
    const store = new MemoryImportStore();
    await run(store, [{ company: "Alpha DMC", emails: ["a@alpha.com"] }]);
    const mine = { scope: "private" as const, ownerNdid: "N1" };
    const counts = await run(store, [{ company: "Alpha DMC", emails: ["a@alpha.com"] }, { company: "Beta", phones: ["9810077777"] }], mine, CLIENT);
    assert.equal(counts.inDirectory, 1);
    assert.equal(counts.inserted, 2, "a client's copy never merges into Eazotel's list");
    assert.equal(store.rows.filter((r) => r.pool.scope === "shared").length, 1);
    assert.equal(store.rows.find((r) => r.fields.company === "Alpha DMC" && r.pool.scope === "private")!.inDirectory, true);
  });

  it("imports 10,000 rows in batches fast", async () => {
    const store = new MemoryImportStore();
    const rows: PartnerInput[] = Array.from({ length: 10_000 }, (_, i) => ({
      company: `Agency ${i % 7000}`,
      phones: [`98${String(10_000_000 + (i % 7000)).padStart(8, "0")}`],
      city: "Delhi",
    }));
    const started = Date.now();
    let inserted = 0;
    for (let i = 0; i < rows.length; i += 500) inserted += (await run(store, rows.slice(i, i + 500))).inserted;
    assert.equal(inserted, 7000);
    assert.ok(Date.now() - started < 20_000);
  });
});

describe("SheetLink and CsvParser", () => {
  it("turns a Google Sheets link into its CSV export, keeping the tab", () => {
    assert.equal(
      SheetLink.csvUrl("https://docs.google.com/spreadsheets/d/1y2oFB9vuzBx_NCF15LmT5Dd54ofeVWxxFNtHs6whYRA/edit#gid=123"),
      "https://docs.google.com/spreadsheets/d/1y2oFB9vuzBx_NCF15LmT5Dd54ofeVWxxFNtHs6whYRA/export?format=csv&gid=123",
    );
    assert.throws(() => SheetLink.csvUrl("http://example.com/a.csv"));
    assert.throws(() => SheetLink.csvUrl("https://example.com/page"));
  });

  it("reads quoted cells, escaped quotes and line breaks", () => {
    const rows = CsvParser.parse('﻿Name,Notes\r\n"Sarva, Travels","said ""call""\nlater"\n,\n', 10);
    assert.deepEqual(rows, [
      ["Name", "Notes"],
      ["Sarva, Travels", 'said "call"\nlater'],
    ]);
  });

  it("reports a private sheet clearly", async () => {
    const fake = (async () => new Response("<html>sign in</html>", { status: 200, headers: { "content-type": "text/html" } })) as typeof fetch;
    await assert.rejects(SheetLink.download("https://docs.google.com/x", fake), /Anyone with the link/);
  });
});

describe("PartnerView", () => {
  it("masks contacts of Eazotel's list and never sends the address", () => {
    const p = {
      id: "p1",
      company: "Alpha",
      phones: ["+91 98100 12345", "011 2345 6789"],
      emails: ["info@alphadmc.com"],
      address: "12 MG Road",
      instagram: "@alpha.travels",
      website: "alpha.com",
      reach: { email: true, whatsapp: true, phone: true },
      optOut: { email: false, whatsapp: false, call: false },
    } as unknown as PartnerRecord;
    const v = PartnerView.masked(p);
    assert.deepEqual(v.phones, ["+91 98••• •••45"]);
    assert.equal(v.morePhones, 1);
    assert.deepEqual(v.emails, ["i•••••@a•••••.com"]);
    assert.equal("address" in v, false);
    assert.equal(PartnerView.maskEmail("abc@gmail.com"), "a•••••@gmail.com");
  });
});

describe("OutreachDesign (HTML email campaigns)", () => {
  const r = { id: "p1", company: "Rose <Tours>", person: null, phones: [], emails: ["a@b.com"], mobile: false, optOut: { email: false, whatsapp: false, call: false } };
  const stop = "https://gn.eazotel.com/trade-directory/opt-out?p=p1&s=x";

  it("fills names HTML-safe, swaps other tools' unsubscribe tags, adds the stop line before </body>", () => {
    const html = "<html><body><p>Hi {{person}} at {{agency}}, from {{hotel}}</p><a href=\"*|UNSUB|*\">x</a></body></html>";
    const out = OutreachDesign.personalise(html, r, "EON & Spa", stop);
    assert.match(out, /Hi Rose &lt;Tours&gt; at Rose &lt;Tours&gt;, from EON &amp; Spa/);
    assert.ok(out.includes('href="https://gn.eazotel.com/trade-directory/opt-out?p=p1&amp;s=x"'));
    assert.ok(out.indexOf("Stop these emails") < out.indexOf("</body>"));
    assert.ok(!out.includes("*|UNSUB|*"));
  });

  it("adds the stop line at the end when there is no </body>", () => {
    assert.ok(OutreachDesign.personalise("<p>Hello</p>", r, "EON", stop).endsWith("</td></tr></table>"));
  });

  it("makes a readable text part", () => {
    const text = OutreachDesign.toText('<style>p{}</style><p>Give your travellers<br>a reason</p><a href="https://eon.in">View rooms</a>');
    assert.equal(text, "Give your travellers\na reason\nView rooms (https://eon.in)");
  });
});

describe("PartnerRepository.query", () => {
  it("several categories, and a client's 'both' view", () => {
    const q = PartnerRepository.query(
      { scope: "any", clientNdid: "nd1", includeHidden: false },
      { segments: ["travel_agent", "yoga_retreat"], segment: "mice" },
    );
    assert.deepEqual(q.segment, { $in: ["travel_agent", "yoga_retreat"] });
    assert.deepEqual(q.$or, [
      { scope: "shared", ownerNdid: null },
      { scope: "private", ownerNdid: "nd1" },
    ]);
    assert.equal("scope" in q, false);
  });
});

describe("Categories from the database", () => {
  it("a category staff or the AI added is detected in cells, file names and business names", () => {
    const spa: CategoryDef = { key: "spa_resort", label: "Spa Resorts", keywords: ["spa resort", "resort*"], nameKeywords: ["resort"], color: "#0ea5e9", icon: "hotel", sortOrder: 85, builtIn: false };
    PartnerNormalizer.useCategories(new CategoryMatcher([...BUILT_IN_CATEGORIES, spa]));
    try {
      assert.equal(PartnerNormalizer.segmentOf("Spa Resorts"), "spa_resort");
      assert.equal(PartnerNormalizer.segmentHint("Resorts Kerala.xlsx › Sheet1"), "spa_resort");
      assert.equal(PartnerNormalizer.segmentFromName("Coconut Lagoon Resort"), "spa_resort");
      assert.equal(PartnerNormalizer.segmentOf("Travel Agent"), "travel_agent");
    } finally {
      PartnerNormalizer.useCategories(new CategoryMatcher(BUILT_IN_CATEGORIES));
    }
  });

  it("restaurant sheets: file names, cells and names", () => {
    assert.equal(PartnerNormalizer.segmentHint("Zomato-Mumbai-Pune-Restaurants.xlsx › Pune-Zomato-Unique"), "restaurant");
    assert.equal(PartnerNormalizer.segmentFromName("Cake Me Away Bakery"), "restaurant");
    assert.equal(PartnerNormalizer.segmentOf("café"), "restaurant");
  });
});

describe("IndiaPlaces", () => {
  it("PIN codes give the state, and the city for the big ones", () => {
    assert.deepEqual(IndiaPlaces.fromPincode("400049"), { state: "Maharashtra", city: "Mumbai" });
    assert.deepEqual(IndiaPlaces.fromPincode(403001), { state: "Goa", city: null });
    assert.deepEqual(IndiaPlaces.fromPincode("12345"), { state: null, city: null });
    assert.equal(IndiaPlaces.stateOfCity("Pune"), "Maharashtra");
  });

  it("a restaurant row with only a PIN code gets its city and state", () => {
    const m = new ColumnMapper(["OutletID", "OutletName", "Email", "AccountName", "PhoneNumber", "Pincode", "Gstin", "PanNumber"]);
    const c = PartnerNormalizer.clean(m.map(["1", "Tulsi Fast Food", "a@b.com", "Rohit", "8655855223", "400049", "27AAB", "ABCDE1234F"]), "restaurant")!;
    assert.equal(c.fields.city, "Mumbai");
    assert.equal(c.fields.state, "Maharashtra");
    assert.equal(c.fields.person, "Rohit");
    assert.ok(!JSON.stringify(c.fields).includes("ABCDE1234F"), "PAN is never stored");
  });
});

describe("Sister outlets", () => {
  it("the same owner's other outlet on the same phone is its own contact, not a review", async () => {
    const store = new MemoryImportStore();
    const counts = await run(store, [
      { company: "Ray's Cafe", person: "Hemant Mehta", phones: ["9820065410"] },
      { company: "Ray's Pizzeria", person: "Hemant Mehta", phones: ["9820065410"] },
      { company: "Other Diner", person: "Someone Else", phones: ["9820065410"] },
    ]);
    assert.equal(counts.inserted, 3);
    assert.equal(counts.review, 1);
  });
});

describe("ImportAnalyzer", () => {
  const logger = { warn() {}, info() {}, error() {}, debug() {} } as never;
  const sample = {
    fileName: "Kerala list.xlsx",
    sheetName: "Sheet1",
    headers: ["Resort", "Mobile", "Gstin"],
    rows: [["Coconut Lagoon", "9876543210", "32AAB"]],
  };

  it("without AI: header rules", async () => {
    const a = await new ImportAnalyzer(null, () => BUILT_IN_CATEGORIES, logger).analyze({ ...sample, headers: ["Company", "Mobile"] });
    assert.equal(a.source, "rules");
    assert.deepEqual(a.columns, ["company", "phones"]);
  });

  it("keeps only what the AI may answer: known fields, a clean new category", async () => {
    const ai = {
      async json() {
        return {
          category_key: "not_a_category",
          new_category: { label: "Spa Resorts", keywords: ["spa resort"], name_keywords: ["resort"], icon: "hotel" },
          columns: ["company", "phones", "bank_account"],
          reason: "Resort names",
        };
      },
    };
    const a = await new ImportAnalyzer(ai as never, () => BUILT_IN_CATEGORIES, logger).analyze(sample);
    assert.equal(a.source, "ai");
    assert.equal(a.category, null);
    assert.equal(a.newCategory?.label, "Spa Resorts");
    assert.deepEqual(a.columns, ["company", "phones", "ignore"]);
  });

  it("falls back to rules when the AI fails", async () => {
    const ai = { async json() { throw new Error("down"); } };
    const a = await new ImportAnalyzer(ai as never, () => BUILT_IN_CATEGORIES, logger).analyze({ ...sample, headers: ["Company", "Mobile"] });
    assert.equal(a.source, "rules");
    assert.match(a.note ?? "", /AI didn't answer/);
  });
});

describe("client hide / edit and staff filters", () => {
  it("a client's lists leave out what it hid; 'Hidden by me' lists only those", () => {
    const own = PartnerRepository.query({ scope: "private", ownerNdid: "N1", includeHidden: false, viewerNdid: "N1" }, {});
    assert.deepEqual(own.hiddenFor, { $ne: "N1" });
    assert.deepEqual(own.status, { $ne: "hidden" });
    const hidden = PartnerRepository.query({ ...SHARED_POOL, includeHidden: false, onlyHiddenBy: "N1" }, {});
    assert.equal(hidden.hiddenFor, "N1");
    // staff lists see every row
    assert.equal(PartnerRepository.query({ scope: "any", includeHidden: true }, {}).hiddenFor, undefined);
  });

  it("staff can filter what clients edited or hid", () => {
    const edited = PartnerRepository.query({ scope: "any", includeHidden: true }, { clientAction: "edited" }) as Record<string, unknown>;
    assert.equal(edited["updatedBy.kind"], "client");
    const hid = PartnerRepository.query({ scope: "any", includeHidden: true }, { clientAction: "hidden" }) as Record<string, unknown>;
    assert.deepEqual(hid["hiddenFor.0"], { $exists: true });
  });

  it("an edit keeps only the fields that changed, before and after", async () => {
    const { DirectoryService } = await import("../services/directory.service.js");
    const before = PartnerNormalizer.clean({ company: "Sarva Travels", city: "Delhi", phones: ["9810012345"] }, "travel_agent")!;
    const changes = DirectoryService.changes(
      { ...before.fields },
      { ...before.fields, city: "New Delhi", phones: [...before.fields.phones, "+91 98100 99999"] },
    );
    assert.deepEqual(Object.keys(changes).sort(), ["city", "phones"]);
    assert.equal(changes.city!.from, "Delhi");
    assert.equal(changes.city!.to, "New Delhi");
  });

  it("a client never gets the hide list or edit history of its own contacts", () => {
    const record = {
      ...PartnerNormalizer.clean({ company: "Own Agency", phones: ["9810012345"] }, "travel_agent")!.fields,
      id: "x",
      scope: "private",
      ownerNdid: "N1",
      createdBy: CLIENT,
      status: "active",
      reviewReasons: [],
      reach: { email: false, whatsapp: true, phone: true },
      optOut: { email: false, whatsapp: false, call: false },
      inDirectory: false,
      contactCount: 0,
      lastContactedAt: null,
      hiddenFor: ["N1"],
      hiddenBy: [],
      updatedBy: null,
      edits: [],
      removedEmails: [{ email: "old@x.com", why: "550 no such user", kind: "bounce", ndid: "N2", at: now }],
      createdAt: now,
      updatedAt: now,
    } satisfies PartnerRecord;
    const view = PartnerView.own(record) as Record<string, unknown>;
    for (const k of ["hiddenFor", "hiddenBy", "edits", "updatedBy", "scope", "ownerNdid"]) assert.equal(k in view, false, k);
  });
});

describe("access limited to some categories", () => {
  it("a limited client's directory list only has those categories; a filter narrows it further", () => {
    const q = PartnerRepository.query({ ...SHARED_POOL, includeHidden: false, viewerNdid: "N1", sharedSegments: ["travel_agent"] }, {});
    assert.deepEqual(q.$and, [{ segment: { $in: ["travel_agent"] } }]);
    // picking a category on top keeps the limit (a wedding filter finds nothing)
    const f = PartnerRepository.query({ ...SHARED_POOL, includeHidden: false, sharedSegments: ["travel_agent"] }, { segment: "wedding_planner" });
    assert.equal(f.segment, "wedding_planner");
    assert.deepEqual(f.$and, [{ segment: { $in: ["travel_agent"] } }]);
  });

  it("'both' limits only Eazotel's rows, never the client's own contacts", () => {
    const q = PartnerRepository.query(
      { scope: "any", clientNdid: "N1", includeHidden: false, viewerNdid: "N1", sharedSegments: ["travel_agent", "mice"] },
      {},
    );
    assert.deepEqual(q.$or, [
      { scope: "shared", ownerNdid: null, segment: { $in: ["travel_agent", "mice"] } },
      { scope: "private", ownerNdid: "N1" },
    ]);
  });

  it("no limit = every category, as before", () => {
    const q = PartnerRepository.query({ ...SHARED_POOL, includeHidden: false }, {});
    assert.equal(q.$and, undefined);
    assert.equal(q.segment, undefined);
  });
});
