import type { BusinessCategory, BusinessCategoryStore, NewBusinessCategory } from "../types/business-categories.types.js";

const key = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();

/** business_categories in memory, with the repository's ordering and "insert keeps an existing code". */
export class InMemoryBusinessCategories implements BusinessCategoryStore {
  rows: BusinessCategory[] = [];

  async all() {
    return [...this.rows].sort((a, b) => a.sortOrder - b.sortOrder || key(a.name).localeCompare(key(b.name)));
  }
  async findByCode(code: string) {
    return this.rows.find((c) => c.code === code) ?? null;
  }
  async findByName(name: string) {
    return this.rows.find((c) => key(c.name) === key(name)) ?? null;
  }
  async insert(category: NewBusinessCategory) {
    const existing = await this.findByCode(category.code);
    if (existing) return existing;
    const row: BusinessCategory = { ...category, isActive: true, createdAt: new Date() };
    this.rows.push(row);
    return row;
  }
  async update(code: string, changes: Partial<Pick<BusinessCategory, "name" | "isActive" | "sortOrder">>) {
    const row = this.rows.find((c) => c.code === code);
    if (!row) return null;
    Object.assign(row, changes);
    return row;
  }
  async seed(defaults: NewBusinessCategory[]) {
    for (const d of defaults) await this.insert(d);
  }
}
