import { AppAssetFileError } from "../errors/app-assets.errors.js";

export interface AssetFileKind {
  type: string;
  ext: string;
}

const startsWith = (b: Buffer, bytes: number[]) => b.length > bytes.length && bytes.every((v, i) => b[i] === v);

const RASTER: (AssetFileKind & { test: (b: Buffer) => boolean })[] = [
  { type: "image/jpeg", ext: "jpg", test: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  { type: "image/png", ext: "png", test: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { type: "image/gif", ext: "gif", test: (b) => ["GIF87a", "GIF89a"].includes(b.toString("latin1", 0, 6)) },
  {
    type: "image/webp",
    ext: "webp",
    test: (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP",
  },
];

/**
 * An SVG opened in a browser can run scripts, so one that carries anything active, or loads
 * something from elsewhere, is refused (not cleaned). Plain exported icons pass.
 */
const UNSAFE_SVG: RegExp[] = [
  /<\s*(?:[\w-]+:)?(?:script|foreignObject|iframe|object|embed|handler|listener|animate|set)\b/i,
  /<!\s*(?:DOCTYPE[^>]*\[|ENTITY)/i,
  /<\?xml-stylesheet/i,
  /[\s"'/]on[a-z]+\s*=/i,
  /javascript\s*:/i,
  // links: only to a part of the same file (#id) or a picture inside it
  /(?:href|src)\s*=\s*(?:"(?!\s*(?:#|data:image\/(?:png|jpe?g|webp|gif)[;,]))|'(?!\s*(?:#|data:image\/(?:png|jpe?g|webp|gif)[;,]))|[^"'\s])/i,
  /@import/i,
  /url\(\s*["']?\s*(?!["']?\s*#)[^)\s]/i,
];

/** The file's own bytes decide what it is, never its name or the header the browser sent. */
export class AssetFile {
  static kindOf(body: Buffer): AssetFileKind {
    const raster = RASTER.find((r) => r.test(body));
    if (raster) return { type: raster.type, ext: raster.ext };

    const text = body.toString("utf8").replace(/^﻿/, "");
    const start = text.replace(/^\s*(?:<\?xml[^>]*\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*>|\s+)*/i, "");
    if (!/^<svg[\s>]/i.test(start) || !/<\/svg>\s*$|^<svg[^>]*\/>\s*$/i.test(start)) {
      throw new AppAssetFileError("ASSET_TYPE_NOT_ALLOWED", "Only PNG, JPEG, WebP, GIF or SVG files");
    }
    if (UNSAFE_SVG.some((bad) => bad.test(text))) {
      throw new AppAssetFileError(
        "ASSET_SVG_UNSAFE",
        "This SVG has a script, animation or outside link in it. Export it again as a plain SVG, or use PNG.",
      );
    }
    return { type: "image/svg+xml", ext: "svg" };
  }
}
