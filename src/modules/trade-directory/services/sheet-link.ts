import { BadSheetLinkError, SheetFetchError } from "../errors/trade-directory.errors.js";

const FETCH_TIMEOUT_MS = 30_000;
const MAX_BYTES = 15 * 1024 * 1024;

/**
 * Reads a sheet from a link: a Google Sheet shared as "Anyone with the link" (any tab, via its
 * gid) or a direct .csv link. Google Sheets are fetched as CSV, so no spreadsheet package is
 * needed on the server.
 */
export class SheetLink {
  /** The URL to download as CSV, or BadSheetLinkError. */
  static csvUrl(raw: string): string {
    let url: URL;
    try {
      url = new URL(raw.trim());
    } catch {
      throw new BadSheetLinkError();
    }
    if (url.protocol !== "https:") throw new BadSheetLinkError("The link must start with https://");
    if (url.hostname === "docs.google.com") {
      const id = url.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/)?.[1];
      if (!id) throw new BadSheetLinkError();
      const gid = url.searchParams.get("gid") ?? url.hash.match(/gid=(\d+)/)?.[1] ?? "0";
      return `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;
    }
    if (/\.csv$/i.test(url.pathname)) return url.toString();
    throw new BadSheetLinkError();
  }

  /** Downloads the CSV with a timeout and a size cap. */
  static async download(csvUrl: string, fetcher: typeof fetch = fetch): Promise<string> {
    let res: Response;
    try {
      res = await fetcher(csvUrl, { redirect: "follow", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch {
      throw new SheetFetchError("Could not reach the link. Check it opens in a private browser window.");
    }
    if (res.status === 401 || res.status === 403 || res.status === 404)
      throw new SheetFetchError("The sheet is not shared. Set sharing to \"Anyone with the link can view\".");
    if (!res.ok) throw new SheetFetchError(`The link answered ${res.status}.`);
    const type = res.headers.get("content-type") ?? "";
    if (type.includes("text/html"))
      throw new SheetFetchError("The link opened a sign-in page. Set sharing to \"Anyone with the link can view\".");
    const length = Number(res.headers.get("content-length") ?? 0);
    if (length > MAX_BYTES) throw new SheetFetchError("The sheet is bigger than 15 MB. Split it and import the parts.");
    const text = await res.text();
    if (text.length > MAX_BYTES) throw new SheetFetchError("The sheet is bigger than 15 MB. Split it and import the parts.");
    return text;
  }
}

/** A small RFC 4180 CSV reader: quoted cells, "" escapes, newlines inside quotes, BOM. */
export class CsvParser {
  static parse(text: string, maxRows: number): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let cell = "";
    let quoted = false;
    const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i]!;
      if (quoted) {
        if (ch === '"') {
          if (src[i + 1] === '"') {
            cell += '"';
            i++;
          } else quoted = false;
        } else cell += ch;
        continue;
      }
      if (ch === '"') quoted = true;
      else if (ch === ",") {
        row.push(cell);
        cell = "";
      } else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && src[i + 1] === "\n") i++;
        row.push(cell);
        cell = "";
        if (row.some((c) => c.trim())) rows.push(row);
        row = [];
        if (rows.length >= maxRows) return rows;
      } else cell += ch;
    }
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row);
    return rows.slice(0, maxRows);
  }
}
