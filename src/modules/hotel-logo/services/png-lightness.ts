import { inflateSync } from "node:zlib";

/**
 * Whether a PNG logo is light drawing on a see-through background (a white wordmark made for a
 * dark website). Such a logo vanishes on a white tile, so the dashboard shows it on a dark one.
 * Reads 8-bit RGBA, grey+alpha and palette PNGs; anything else (or a broken file) is "not light".
 * Capped at 4 million pixels so a huge file can't eat the memory.
 */
export class PngLightness {
  private static readonly MAX_PIXELS = 4_000_000;

  static isLightOnClear(png: Buffer): boolean {
    try {
      return PngLightness.measure(png);
    } catch {
      return false;
    }
  }

  private static measure(png: Buffer): boolean {
    let offset = 8;
    let width = 0;
    let height = 0;
    let depth = 0;
    let colorType = 0;
    let interlace = 0;
    let palette: Buffer | null = null;
    let alphas: Buffer | null = null;
    const data: Buffer[] = [];
    while (offset + 8 <= png.length) {
      const length = png.readUInt32BE(offset);
      const type = png.toString("ascii", offset + 4, offset + 8);
      const chunk = png.subarray(offset + 8, offset + 8 + length);
      if (type === "IHDR") {
        width = chunk.readUInt32BE(0);
        height = chunk.readUInt32BE(4);
        depth = chunk[8] ?? 0;
        colorType = chunk[9] ?? 0;
        interlace = chunk[12] ?? 0;
      } else if (type === "PLTE") palette = chunk;
      else if (type === "tRNS") alphas = chunk;
      else if (type === "IDAT") data.push(chunk);
      else if (type === "IEND") break;
      offset += 12 + length;
    }
    const channels = colorType === 6 ? 4 : colorType === 4 ? 2 : colorType === 3 ? 1 : 0;
    if (!channels || depth !== 8 || interlace !== 0 || width * height > PngLightness.MAX_PIXELS) return false;
    if (colorType === 3 && !(palette && alphas)) return false; // a palette with no see-through colour

    const raw = inflateSync(Buffer.concat(data), { maxOutputLength: (width * channels + 1) * height + 1024 });
    const stride = width * channels;
    let previous = Buffer.alloc(stride);
    let shown = 0;
    let clear = 0;
    let lightness = 0;
    for (let y = 0; y < height; y++) {
      const start = y * (stride + 1);
      const filter = raw[start] ?? 0;
      const row = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
      PngLightness.unfilter(filter, row, previous, channels);
      for (let x = 0; x < width; x++) {
        const [r, g, b, a] = PngLightness.pixel(row, x, colorType, palette, alphas);
        if (a < 128) {
          clear++;
          continue;
        }
        shown++;
        lightness += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      }
      previous = row;
    }
    // mostly see-through, and what is drawn is near white
    return shown > 0 && clear / (shown + clear) > 0.3 && lightness / shown > 0.8;
  }

  private static pixel(row: Buffer, x: number, colorType: number, palette: Buffer | null, alphas: Buffer | null): [number, number, number, number] {
    if (colorType === 6) return [row[x * 4] ?? 0, row[x * 4 + 1] ?? 0, row[x * 4 + 2] ?? 0, row[x * 4 + 3] ?? 0];
    if (colorType === 4) {
      const v = row[x * 2] ?? 0;
      return [v, v, v, row[x * 2 + 1] ?? 0];
    }
    const i = row[x] ?? 0;
    return [palette?.[i * 3] ?? 0, palette?.[i * 3 + 1] ?? 0, palette?.[i * 3 + 2] ?? 0, alphas?.[i] ?? 255];
  }

  /** PNG row filters (None, Sub, Up, Average, Paeth), in place */
  private static unfilter(filter: number, row: Buffer, up: Buffer, bpp: number): void {
    for (let i = 0; i < row.length; i++) {
      const left = i >= bpp ? (row[i - bpp] ?? 0) : 0;
      const above = up[i] ?? 0;
      const corner = i >= bpp ? (up[i - bpp] ?? 0) : 0;
      const value = row[i] ?? 0;
      let add = 0;
      if (filter === 1) add = left;
      else if (filter === 2) add = above;
      else if (filter === 3) add = (left + above) >> 1;
      else if (filter === 4) {
        const p = left + above - corner;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - above);
        const pc = Math.abs(p - corner);
        add = pa <= pb && pa <= pc ? left : pb <= pc ? above : corner;
      }
      row[i] = (value + add) & 0xff;
    }
  }
}
