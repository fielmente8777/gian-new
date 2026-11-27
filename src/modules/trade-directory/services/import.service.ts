import { TooManyRequestsError } from "../../../shared/errors/http-errors.js";
import type { Logger } from "../../../shared/logger/logger.js";
import { ImportClosedError, ImportNotFoundError } from "../errors/trade-directory.errors.js";
import type { ImportJobRepository } from "../repositories/import-job.repository.js";
import type { PoolQuery } from "../repositories/partner.repository.js";
import { UNSORTED, type Creator, type ImportJob, type ImportKind, type Pool, type Segment } from "../types/trade-directory.types.js";
import { ColumnMapper } from "./column-mapper.js";
import { IMPORT_BATCH, type PartnerImporter } from "./partner-importer.js";
import { PartnerNormalizer } from "./partner-normalizer.js";
import { CsvParser, SheetLink } from "./sheet-link.js";
import type { CategoryCatalog } from "./category-catalog.js";
import type { ImportAnalyzer } from "./import-analyzer.js";

/** rows one call may send (the dashboard sends 200; JSON bodies stay under the 100 kb limit) */
export const ROWS_PER_CALL = 500;
/** biggest sheet a link import reads */
export const LINK_MAX_ROWS = 50_000;
/** link imports downloading and saving at once, per server */
const LINK_CONCURRENCY = 2;

/**
 * Imports: a file (the browser reads the Excel / CSV and sends it in batches, so the server
 * never parses big files), a Google Sheets / CSV link (read here in the background), and the
 * one-by-one form (DirectoryService.add). One import per list at a time (rule 2), counts saved
 * after every batch, so the page can show live progress.
 */
export class ImportService {
  private linkRuns = 0;

  constructor(
    private readonly jobs: ImportJobRepository,
    private readonly importer: PartnerImporter,
    private readonly logger: Logger,
    private readonly onChange: () => void,
    private readonly now: () => Date = () => new Date(),
    private readonly fetcher: typeof fetch = fetch,
    /** link imports work out their category and columns with it (null: header rules only) */
    private readonly analyzer: ImportAnalyzer | null = null,
    private readonly catalog: CategoryCatalog | null = null,
  ) {}

  async start(input: {
    pool: Pool;
    creator: Creator;
    kind: Exclude<ImportKind, "manual">;
    fileName?: string | null;
    url?: string | null;
    expectedRows?: number | null;
    /** left out: guessed from the sheet tab / file name, else "unsorted" (rows still use their own column first) */
    defaultSegment?: Segment;
    /** what each column holds (from the import AI / staff); left out: from the header names */
    columns?: string[] | null;
  }): Promise<ImportJob> {
    let csvUrl: string | null = null;
    if (input.kind === "link") {
      csvUrl = SheetLink.csvUrl(input.url ?? "");
      if (this.linkRuns >= LINK_CONCURRENCY)
        throw new TooManyRequestsError("Two link imports are already running. Try again in a minute.", {
          code: "IMPORT_SERVER_BUSY",
        });
    }
    const job = await this.jobs.start(
      {
        pool: input.pool,
        kind: input.kind,
        createdBy: input.creator,
        fileName: input.fileName ?? null,
        url: input.url ?? null,
        expectedRows: input.expectedRows ?? null,
        defaultSegment: input.defaultSegment ?? PartnerNormalizer.segmentHint(input.fileName),
        columns: input.columns?.length ? input.columns.slice(0, 80) : null,
      },
      this.now(),
    );
    if (csvUrl) void this.runLink(job, csvUrl);
    return job;
  }

  /** One batch of a file import. `last` closes the import. */
  async addRows(
    importId: string,
    owns: (job: ImportJob) => boolean,
    batch: { headers: string[]; rows: unknown[][]; last: boolean },
  ): Promise<ImportJob> {
    const job = await this.jobs.get(importId);
    if (!job || !owns(job) || job.kind !== "file") throw new ImportNotFoundError();
    if (job.status !== "running") throw new ImportClosedError();
    const updated = await this.saveRows(job, new ColumnMapper(batch.headers, job.columns), batch.rows);
    if (!updated) throw new ImportClosedError();
    if (!batch.last) return updated;
    return (await this.jobs.finish(importId, "done", null, this.now())) ?? updated;
  }

  async cancel(importId: string, owns: (job: ImportJob) => boolean): Promise<ImportJob> {
    const job = await this.jobs.get(importId);
    if (!job || !owns(job)) throw new ImportNotFoundError();
    if (job.status !== "running") return job;
    return (await this.jobs.finish(importId, "failed", "Stopped by the user.", this.now())) ?? job;
  }

  async get(importId: string, owns: (job: ImportJob) => boolean): Promise<ImportJob> {
    const job = await this.jobs.get(importId);
    if (!job || !owns(job)) throw new ImportNotFoundError();
    return job;
  }

  list(pool: Omit<PoolQuery, "includeHidden">, limit = 20): Promise<ImportJob[]> {
    return this.jobs.list(pool, limit);
  }

  /** Which columns of a sheet will be read, for the preview before importing. */
  static recognised(headers: string[]): string[] {
    return new ColumnMapper(headers).recognised;
  }

  private async saveRows(job: ImportJob, mapper: ColumnMapper, rows: unknown[][]): Promise<ImportJob | null> {
    let latest: ImportJob | null = job;
    for (let i = 0; i < rows.length; i += IMPORT_BATCH) {
      const { counts } = await this.importer.importBatch({
        pool: job.pool,
        creator: job.createdBy,
        importId: job.id,
        rows: rows.slice(i, i + IMPORT_BATCH).map((cells) => mapper.map(cells)),
        defaultSegment: job.defaultSegment,
        now: this.now(),
      });
      latest = await this.jobs.add(job.id, counts, this.now());
      this.onChange();
      if (!latest) return null; // cancelled meanwhile
    }
    return latest;
  }

  /**
   * A link's sheet is only seen here, so its category and columns are worked out here too: the
   * import AI (or the rules) on the header and a few rows. A new kind the AI names becomes a
   * category, added by the import's creator.
   */
  private async planLink(job: ImportJob, headers: string[], rows: string[][]): Promise<ColumnMapper> {
    if (job.columns || !this.analyzer) return new ColumnMapper(headers, job.columns);
    const analysis = await this.analyzer.analyze({ fileName: job.url ?? "link", sheetName: "", headers, rows: rows.slice(0, 6) });
    let segment = job.defaultSegment;
    if (segment === UNSORTED) {
      if (analysis.category) segment = analysis.category;
      else if (analysis.newCategory && this.catalog)
        segment = (await this.catalog.create(analysis.newCategory, `ai:${job.createdBy.email ?? job.createdBy.id}`)).key;
    }
    const columns = analysis.columns.map(String);
    await this.jobs.setPlan(job.id, { defaultSegment: segment, columns });
    job.defaultSegment = segment;
    job.columns = columns;
    return new ColumnMapper(headers, columns);
  }

  /** Downloads and imports a link in the background; never throws. */
  private async runLink(job: ImportJob, csvUrl: string): Promise<void> {
    this.linkRuns++;
    try {
      const text = await SheetLink.download(csvUrl, this.fetcher);
      await this.jobs.heartbeat(job.id, this.now());
      const table = CsvParser.parse(text, LINK_MAX_ROWS + 1);
      if (table.length < 2) throw new Error("The sheet has no rows under the header.");
      const [headers, ...rows] = table;
      const mapper = await this.planLink(job, headers!, rows);
      if (!mapper.recognised.length) throw new Error("No known columns (company, name, phone, email…) in the first row.");
      for (let i = 0; i < rows.length; i += IMPORT_BATCH) {
        const saved = await this.saveRows(job, mapper, rows.slice(i, i + IMPORT_BATCH));
        if (!saved) return;
        // let requests in between batches
        await new Promise((resolve) => setImmediate(resolve));
      }
      await this.jobs.finish(job.id, "done", rows.length > LINK_MAX_ROWS ? `Only the first ${LINK_MAX_ROWS} rows were read.` : null, this.now());
    } catch (err) {
      this.logger.warn({ err, importId: job.id }, "trade directory link import failed");
      await this.jobs
        .finish(job.id, "failed", err instanceof Error ? err.message.slice(0, 300) : "Import failed.", this.now())
        .catch(() => undefined);
    } finally {
      this.linkRuns--;
    }
  }
}
