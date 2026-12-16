/** Fills nexon's captured templates: every "{{name}}" in every string and key, at any depth. */
export class TemplateFiller {
  constructor(private readonly values: Record<string, string>) {}

  fill<T>(template: T): T {
    return this.walk(template) as T;
  }

  private text(value: string): string {
    return value.replace(/\{\{(\w+)\}\}/g, (match, name: string) => this.values[name] ?? match);
  }

  private walk(value: unknown): unknown {
    if (typeof value === "string") return this.text(value);
    if (Array.isArray(value)) return value.map((item) => this.walk(item));
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [this.text(key), this.walk(item)]));
    }
    return value;
  }
}
