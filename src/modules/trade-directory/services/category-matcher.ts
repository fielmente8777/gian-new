import { UNSORTED, type CategoryDef, type Segment } from "../types/trade-directory.types.js";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// letters and digits of any script count as "inside a word" (so "café" ends a word properly)
const BEFORE = "(?<![\\p{L}\\p{N}])";
const AFTER = "(?![\\p{L}\\p{N}])";

/** One keyword as a pattern: "food" = the whole word, "restaurant" = anywhere, "blog*" = a word start. */
function pattern(keyword: string): string | null {
  const k = keyword.trim().toLowerCase();
  if (!k) return null;
  if (k.endsWith("*")) return k.length > 1 ? BEFORE + escape(k.slice(0, -1)) : null;
  return k.length <= 4 ? BEFORE + escape(k) + AFTER : escape(k);
}

function compile(words: string[]): RegExp | null {
  const parts = words.map(pattern).filter((p): p is string => p !== null);
  return parts.length ? new RegExp(parts.join("|"), "iu") : null;
}

/**
 * Turns the categories (from the database, or the built-in list before it is read) into the
 * rules that place a row: a Category column, a sheet / file name, or a company name. The
 * categories are checked in their sortOrder, so specific ones win over "travel agent".
 */
export class CategoryMatcher {
  private readonly keys = new Map<string, Segment>();
  private readonly byWord: [RegExp, Segment][] = [];
  private readonly byName: [RegExp, Segment][] = [];

  constructor(categories: readonly CategoryDef[]) {
    const sorted = [...categories].sort((a, b) => a.sortOrder - b.sortOrder);
    for (const c of sorted) {
      this.keys.set(c.key, c.key);
      this.keys.set(c.label.trim().toLowerCase(), c.key);
      if (c.key === UNSORTED) continue;
      const words = compile(c.keywords);
      if (words) this.byWord.push([words, c.key]);
      const names = compile(c.nameKeywords);
      if (names) this.byName.push([names, c.key]);
    }
  }

  has(key: string): boolean {
    return this.keys.get(key) === key;
  }

  /** The category a "segment / category / type" cell names (its key, its label, or one of its words). */
  segmentOf(value: string | null | undefined): Segment | null {
    if (!value) return null;
    const v = value.trim().toLowerCase();
    const exact = this.keys.get(v) ?? this.keys.get(v.replace(/\s+/g, "_"));
    if (exact) return exact;
    for (const [re, key] of this.byWord) if (re.test(v)) return key;
    return null;
  }

  /** Every category a piece of text names (a file or tab name that names two kinds gives no hint). */
  allIn(text: string): Set<Segment> {
    return new Set(this.byWord.filter(([re]) => re.test(text)).map(([, key]) => key));
  }

  /** A guess from a company name, niche or job title. */
  fromName(...values: (string | null | undefined)[]): Segment | null {
    for (const value of values) {
      if (!value) continue;
      for (const [re, key] of this.byName) if (re.test(value)) return key;
    }
    return null;
  }
}
