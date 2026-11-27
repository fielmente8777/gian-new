import type { OpenAiChatClient } from "../../../integrations/openai/openai-chat.client.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { UNSORTED, type CategoryDef } from "../types/trade-directory.types.js";
import { CATEGORY_ICONS } from "./category-catalog.js";
import { COLUMN_FIELDS, ColumnMapper, type ColumnPlan } from "./column-mapper.js";
import { PartnerNormalizer } from "./partner-normalizer.js";

/** what an import is, before it runs: shown in the console, used by the import */
export interface ImportAnalysis {
  /** an existing category key, or null when the sheet is a new kind (see newCategory) */
  category: string | null;
  /** the AI's suggestion for a kind not in the list yet ("Spa Resorts") */
  newCategory: { label: string; keywords: string[]; nameKeywords: string[]; icon: string } | null;
  /** one per header: the field it holds, or "ignore" */
  columns: ColumnPlan;
  source: "ai" | "rules";
  /** one short line from the AI on why, or a note when it fell back to rules */
  note: string | null;
}

export interface SheetSample {
  fileName: string;
  sheetName: string;
  headers: string[];
  rows: unknown[][];
}

const FIELD_HELP: Record<string, string> = {
  company: "business / agency / restaurant / brand name",
  person: "contact person or owner",
  designation: "job title",
  phones: "main phone or mobile",
  otherPhones: "extra phone numbers",
  emails: "main email",
  otherEmails: "extra emails",
  city: "city",
  state: "state / region",
  pincode: "PIN / postal code",
  locality: "area / locality",
  address: "street address",
  segment: "a column that says the kind of business",
  niche: "sub-type, cuisines, speciality",
  grade: "grade / tier",
  website: "website or listing URL",
  instagram: "Instagram handle",
  leadSource: "where the lead came from (event, fair)",
  notes: "remarks / notes",
  rating: "rating number",
  reviews: "number of reviews",
  ref: "the sheet's own id",
};

const SAMPLE_ROWS = 6;

/** Hides contact details before a sample goes to the AI: it needs the shape, not the number. */
function mask(cell: unknown): string {
  const s = String(cell ?? "").trim().slice(0, 80);
  if (!s) return "";
  const email = /^([^\s@]+)@([^\s@]+)$/.exec(s);
  if (email) return `${email[1]!.slice(0, 1)}***@${email[2]}`;
  const digits = s.replace(/\D/g, "");
  if (digits.length >= 7 && digits.length / s.replace(/\s/g, "").length > 0.6) return `${digits.slice(0, 2)}${"x".repeat(digits.length - 4)}${digits.slice(-2)}`;
  return s;
}

/**
 * Works out what an imported sheet is: its category (an existing one, or a new kind the AI
 * names) and what each column holds. With OPENAI_API_KEY it asks the AI with the headers and a
 * few sample rows (phones and emails masked first); without it, or when the AI fails, it uses
 * the header names and the category words (the rules imports always had).
 */
export class ImportAnalyzer {
  constructor(
    private readonly ai: OpenAiChatClient | null,
    private readonly categories: () => CategoryDef[],
    private readonly logger: Logger,
  ) {}

  get usesAi(): boolean {
    return this.ai !== null;
  }

  async analyze(sample: SheetSample): Promise<ImportAnalysis> {
    const headers = sample.headers.slice(0, 80).map((h) => String(h ?? "").trim());
    const rows = sample.rows.slice(0, SAMPLE_ROWS);
    if (this.ai) {
      try {
        return await this.askAi({ ...sample, headers, rows });
      } catch (err) {
        this.logger.warn({ err, file: sample.fileName }, "import AI failed, using rules");
        return { ...this.byRules({ ...sample, headers, rows }), note: "The AI didn't answer, so the usual rules were used." };
      }
    }
    return this.byRules({ ...sample, headers, rows });
  }

  /** The rules: header names for the columns, the sheet / file name and the rows for the category. */
  byRules(sample: SheetSample): ImportAnalysis {
    const guessed = ColumnMapper.guess(sample.headers);
    const mapper = new ColumnMapper(sample.headers);
    let category: string = PartnerNormalizer.segmentHint(`${sample.fileName} › ${sample.sheetName}`);
    if (category === UNSORTED) {
      // the most common category the sample rows themselves point to
      const votes = new Map<string, number>();
      for (const row of sample.rows) {
        const s = PartnerNormalizer.pickSegment(mapper.map(row), UNSORTED);
        if (s !== UNSORTED) votes.set(s, (votes.get(s) ?? 0) + 1);
      }
      const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] >= Math.ceil(sample.rows.length / 2)) category = best[0];
    }
    return {
      category,
      newCategory: null,
      columns: guessed.map((f) => f ?? "ignore"),
      source: "rules",
      note: null,
    };
  }

  private async askAi(sample: SheetSample): Promise<ImportAnalysis> {
    const categories = this.categories().filter((c) => c.key !== UNSORTED);
    const system = [
      "You sort contact spreadsheets for a hotel sales CRM. Hotels use these lists to reach businesses:",
      "travel agents, wedding planners, restaurants, corporates and similar.",
      "Given a sheet's file name, tab name, headers and a few sample rows (phones and emails are masked),",
      "answer in JSON only:",
      '{"category_key": "<an existing key, or null when none fits>",',
      ' "new_category": null or {"label": "<plural, Title Case, max 40 chars>", "keywords": ["<words that would name it in a file or category column>"], "name_keywords": ["<words typical in such business names>"], "icon": "<one of the icons>"},',
      ' "columns": ["<one field per header, in order: a field name or \\"ignore\\">"],',
      ' "reason": "<one short sentence>"}',
      "Use an existing category whenever it fits; suggest new_category only for a clearly different kind of business.",
      "Never map tax ids (GSTIN, PAN), bank details, coordinates or country to a field: use \"ignore\".",
      "Use \"person\" for an owner or account holder name, \"company\" for the business or outlet name.",
    ].join("\n");
    const user = JSON.stringify({
      file: sample.fileName,
      tab: sample.sheetName,
      headers: sample.headers,
      sample_rows: sample.rows.map((r) => sample.headers.map((_, i) => mask(r[i]))),
      existing_categories: categories.map((c) => ({ key: c.key, label: c.label })),
      fields: FIELD_HELP,
      icons: CATEGORY_ICONS,
    });
    const answer = (await this.ai!.json(system, user)) as Record<string, unknown>;
    return this.validate(answer, sample, categories);
  }

  /** Keeps only what is allowed: known fields, an existing key or a clean new category. */
  private validate(answer: Record<string, unknown>, sample: SheetSample, categories: CategoryDef[]): ImportAnalysis {
    const rules = this.byRules(sample);
    const rawColumns = Array.isArray(answer.columns) ? answer.columns : [];
    const columns: ColumnPlan = sample.headers.map((_, i) => {
      const f = String(rawColumns[i] ?? "");
      if (f === "ignore") return "ignore";
      return (COLUMN_FIELDS as readonly string[]).includes(f) ? (f as ColumnPlan[number]) : (rules.columns[i] ?? "ignore");
    });
    // no name column at all would make every row empty: fall back to the header rules
    const usable = columns.some((c) => c === "company" || c === "person");

    const key = typeof answer.category_key === "string" && categories.some((c) => c.key === answer.category_key) ? answer.category_key : null;
    let newCategory: ImportAnalysis["newCategory"] = null;
    const nc = answer.new_category as Record<string, unknown> | null | undefined;
    if (!key && nc && typeof nc.label === "string" && nc.label.trim().length >= 3) {
      const list = (v: unknown) => (Array.isArray(v) ? v.map(String).map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2 && w.length <= 40).slice(0, 15) : []);
      newCategory = {
        label: nc.label.trim().replace(/\s+/g, " ").slice(0, 40),
        keywords: list(nc.keywords),
        nameKeywords: list(nc.name_keywords),
        icon: (CATEGORY_ICONS as readonly string[]).includes(String(nc.icon)) ? String(nc.icon) : "tag",
      };
    }
    return {
      category: key ?? (newCategory ? null : rules.category),
      newCategory,
      columns: usable ? columns : rules.columns,
      source: "ai",
      note: typeof answer.reason === "string" ? answer.reason.slice(0, 200) : null,
    };
  }
}
