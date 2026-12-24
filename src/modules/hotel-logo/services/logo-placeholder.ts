/**
 * The stock logos new websites start with. A property still showing one of these has no logo of
 * its own yet, so a found logo may replace it. Any other picture is the hotel's choice and is
 * never replaced.
 */
export class LogoPlaceholder {
  /** what gian-new's accounts set-up and nexon's createwebsite wrote when no logo was given */
  static readonly STOCK = [
    "https://png.pngtree.com/png-vector/20190927/ourmid/pngtree-media-logo-png-image_1744656.jpg",
    "https://www.nicepng.com/png/full/111-1111079_logo-templates-png-download-template-logo-png.png",
  ];

  /** the stored values a write may replace ("" and nexon's "None" mean no logo) */
  static readonly REPLACEABLE: (string | null)[] = [...LogoPlaceholder.STOCK, "", "None", null];

  static is(value: unknown): boolean {
    if (value == null) return true;
    if (typeof value !== "string") return false;
    const text = value.trim();
    return !text || text === "None" || LogoPlaceholder.STOCK.includes(text) || /pngtree|nicepng/i.test(text);
  }
}
