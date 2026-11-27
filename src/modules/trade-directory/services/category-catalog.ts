import type { Logger } from "../../../shared/logger/logger.js";
import { BadRequestError, NotFoundError } from "../../../shared/errors/http-errors.js";
import type { CategoryRepository } from "../repositories/category.repository.js";
import { BUILT_IN_CATEGORIES, UNSORTED, type CategoryDef } from "../types/trade-directory.types.js";
import { CategoryMatcher } from "./category-matcher.js";
import { PartnerNormalizer } from "./partner-normalizer.js";

const REFRESH_MS = 60_000;
/** icons the screens know (lucide names); anything else shows a tag */
export const CATEGORY_ICONS = [
  "plane", "briefcase", "heart", "flower-2", "sparkles", "landmark", "instagram", "pen-line", "utensils-crossed",
  "hotel", "bed", "car", "bus", "train", "ship", "mountain", "tent", "camera", "music", "dumbbell", "graduation-cap",
  "building-2", "store", "shopping-bag", "gift", "coffee", "wine", "palette", "stethoscope", "baby", "users", "tag",
] as const;
const COLORS = ["#0ea5e9", "#22c55e", "#a855f7", "#f97316", "#06b6d4", "#84cc16", "#d946ef", "#eab308", "#ef4444", "#6366f1"];

export interface NewCategory {
  label: string;
  keywords?: string[];
  nameKeywords?: string[];
  color?: string;
  icon?: string;
}

/**
 * The categories partners are sorted into (`trade_categories`), editable by staff and created by
 * the import AI when a sheet is a new kind ("Spa resorts"). Kept in memory and re-read every
 * minute on every server, and handed to PartnerNormalizer so imports detect the new ones too.
 */
export class CategoryCatalog {
  private categories: CategoryDef[] = BUILT_IN_CATEGORIES;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repo: CategoryRepository,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async start(): Promise<void> {
    await this.repo.ensureIndexes();
    await this.repo.seed(this.now());
    await this.refresh();
    this.timer = setInterval(() => void this.refresh().catch((err) => this.logger.warn({ err }, "trade categories refresh failed")), REFRESH_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async refresh(): Promise<void> {
    const list = await this.repo.list();
    if (!list.length) return;
    this.categories = list;
    PartnerNormalizer.useCategories(new CategoryMatcher(list));
  }

  list(): CategoryDef[] {
    return this.categories;
  }

  has(key: string): boolean {
    return this.categories.some((c) => c.key === key);
  }

  /** "Spa Resorts & Hotels" → "spa_resorts_hotels" */
  static keyOf(label: string): string {
    return (
      label
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 40) || "category"
    );
  }

  /** Adds a category (or returns the one with the same name). */
  async create(input: NewCategory, by: string): Promise<CategoryDef> {
    const label = input.label.trim().replace(/\s+/g, " ").slice(0, 60);
    if (label.length < 2) throw new BadRequestError("Give the category a name.", { code: "CATEGORY_NAME_REQUIRED" });
    await this.refresh();
    const same = this.categories.find((c) => c.label.toLowerCase() === label.toLowerCase() || c.key === CategoryCatalog.keyOf(label));
    if (same) return same;

    const words = (list?: string[]) =>
      [...new Set((list ?? []).map((w) => w.trim().toLowerCase().slice(0, 40)).filter((w) => w.length >= 2))].slice(0, 20);
    const base = CategoryCatalog.keyOf(label);
    for (let n = 1; n <= 5; n++) {
      const key = n === 1 ? base : `${base.slice(0, 37)}_${n}`;
      const category: CategoryDef = {
        key,
        label,
        keywords: words(input.keywords).length ? words(input.keywords) : [label.toLowerCase()],
        nameKeywords: words(input.nameKeywords),
        color: /^#[0-9a-f]{6}$/i.test(input.color ?? "") ? input.color! : COLORS[this.categories.length % COLORS.length]!,
        icon: (CATEGORY_ICONS as readonly string[]).includes(input.icon ?? "") ? input.icon! : "tag",
        // checked before the broad built-ins (travel agent), after the specific ones
        sortOrder: 85,
        builtIn: false,
      };
      if (await this.repo.create(category, by, this.now())) {
        await this.refresh();
        this.logger.info({ key, by }, "trade category added");
        return category;
      }
    }
    throw new BadRequestError("Could not add this category. Try another name.", { code: "CATEGORY_TAKEN" });
  }

  async update(key: string, change: Partial<NewCategory>): Promise<CategoryDef> {
    if (key === UNSORTED) throw new BadRequestError("This category can't be changed.", { code: "CATEGORY_LOCKED" });
    const patch: Partial<CategoryDef> = {};
    if (change.label?.trim()) patch.label = change.label.trim().slice(0, 60);
    if (change.keywords) patch.keywords = change.keywords.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2).slice(0, 30);
    if (change.nameKeywords) patch.nameKeywords = change.nameKeywords.map((w) => w.trim().toLowerCase()).filter((w) => w.length >= 2).slice(0, 30);
    if (change.color && /^#[0-9a-f]{6}$/i.test(change.color)) patch.color = change.color;
    if (change.icon && (CATEGORY_ICONS as readonly string[]).includes(change.icon)) patch.icon = change.icon;
    if (!(await this.repo.update(key, patch, this.now()))) throw new NotFoundError("No such category.", { code: "CATEGORY_NOT_FOUND" });
    await this.refresh();
    return this.categories.find((c) => c.key === key)!;
  }
}
