import type { AuthContext } from "../../auth/index.js";
import {
  HomeLayoutInvalidError,
  HomeLayoutOwnerOnlyError,
  HomeLayoutPropertyDeniedError,
} from "../errors/home-layout.errors.js";
import {
  HOME_HEADLINES,
  HOME_SECTIONS,
  type HomeHeadline,
  type HomeLayoutChoice,
  type HomeLayoutStore,
  type HomeLayoutView,
  type HomeSection,
  type HomeSectionChoice,
} from "../types/home-layout.types.js";

/**
 * What the dashboard's home page shows for one property, and in which order. Anyone who can open
 * the property reads it; the owner or an account admin changes it (a staff member switched into
 * the account counts as the owner, and is written down as `staffEmail`).
 */
export class HomeLayoutService {
  constructor(
    private readonly store: HomeLayoutStore,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async view(ctx: AuthContext, hid: string): Promise<HomeLayoutView> {
    HomeLayoutService.mustOpen(ctx, hid);
    const saved = await this.store.find(ctx.ndid, hid);
    if (!saved) return HomeLayoutService.automatic(ctx, hid);
    const sections = HomeLayoutService.complete(saved.sections);
    const headline = HomeLayoutService.isHeadline(saved.headline) ? saved.headline : null;
    return {
      hid,
      saved: true,
      canChange: ctx.isAdmin,
      headline,
      sections,
      updatedAt: saved.updatedAt,
      updatedBy: saved.updatedBy,
    };
  }

  async save(ctx: AuthContext, hid: string, choice: HomeLayoutChoice): Promise<HomeLayoutView> {
    HomeLayoutService.mustOpen(ctx, hid);
    if (!ctx.isAdmin) throw new HomeLayoutOwnerOnlyError();
    const keys = choice.sections.map((s) => s.key);
    if (new Set(keys).size !== keys.length) throw new HomeLayoutInvalidError("Each block can be listed once.");
    const sections = HomeLayoutService.complete(choice.sections);
    if (!sections.some((s) => s.visible)) throw new HomeLayoutInvalidError("Keep at least one block on the home page.");
    await this.store.save({
      ndid: ctx.ndid,
      hid,
      headline: choice.headline,
      sections,
      updatedAt: this.now(),
      updatedBy: { email: ctx.email, staffEmail: ctx.actor?.email ?? null },
    });
    return this.view(ctx, hid);
  }

  /** Back to automatic: the dashboard orders the blocks by what is connected. */
  async reset(ctx: AuthContext, hid: string): Promise<HomeLayoutView> {
    HomeLayoutService.mustOpen(ctx, hid);
    if (!ctx.isAdmin) throw new HomeLayoutOwnerOnlyError();
    await this.store.remove(ctx.ndid, hid);
    return HomeLayoutService.automatic(ctx, hid);
  }

  /** The saved order, then any block missing from it (added later), hidden. Unknown keys dropped. */
  static complete(sections: readonly HomeSectionChoice[]): HomeSectionChoice[] {
    const seen = new Set<HomeSection>();
    const out: HomeSectionChoice[] = [];
    for (const s of sections) {
      if (!HomeLayoutService.isSection(s?.key) || seen.has(s.key)) continue;
      seen.add(s.key);
      out.push({ key: s.key, visible: s.visible !== false });
    }
    for (const key of HOME_SECTIONS) if (!seen.has(key)) out.push({ key, visible: false });
    return out;
  }

  private static automatic(ctx: AuthContext, hid: string): HomeLayoutView {
    return {
      hid,
      saved: false,
      canChange: ctx.isAdmin,
      headline: null,
      sections: HOME_SECTIONS.map((key) => ({ key, visible: true })),
      updatedAt: null,
      updatedBy: null,
    };
  }

  private static mustOpen(ctx: AuthContext, hid: string): void {
    if (!ctx.canOpenProperty(hid)) throw new HomeLayoutPropertyDeniedError();
  }

  private static isSection(key: unknown): key is HomeSection {
    return typeof key === "string" && (HOME_SECTIONS as readonly string[]).includes(key);
  }

  private static isHeadline(key: unknown): key is HomeHeadline {
    return typeof key === "string" && (HOME_HEADLINES as readonly string[]).includes(key);
  }
}
