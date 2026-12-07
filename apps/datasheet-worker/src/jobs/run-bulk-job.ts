import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createDatasheetPresentation,
  appendProductDatasheetSlide,
  buildProductDatasheetPptx,
} from "@repo/datasheet";
import {
  getDatasheetProductRows,
  mapProductToDatasheetData,
  type DatasheetProductRow,
} from "@repo/datasheet-data";
import { runConversion } from "../convert";
import { incrementJobProgress, updateJob, type SkippedEntry } from "./store";
import { mapWithConcurrency } from "./concurrency-limit";
import { zipFiles, type BuiltFile } from "./zip-files";

const CONCURRENCY = Number(process.env.BULK_CONCURRENCY ?? 3);
// Conversions go through runConversion's own gate (BULK_CONVERSION_CONCURRENCY,
// serial by default), shared with POST /convert: a real local test showed even
// 2 concurrent LibreOffice conversions crash one under resource contention.

export interface BulkJobParams {
  productIds: string[];
  language?: "en" | "ar";
  format: "pptx" | "pdf";
  outputShape: "zip" | "combined";
}

export async function runBulkJob(jobId: string, params: BulkJobParams): Promise<void> {
  updateJob(jobId, { status: "running" });

  // Each file is written here as soon as it is built instead of being held
  // in memory until the zip: an "all products" PDF run would otherwise keep
  // every PDF in RAM at once. Removed once the zip is written (or failed).
  let workDir: string | undefined;
  try {
    workDir = await mkdtemp(join(tmpdir(), "datasheet-files-"));
    const { found, missingIds } = await getDatasheetProductRows(params.productIds);
    const skipped: SkippedEntry[] = missingIds.map((id) => ({
      productCode: id,
      reason: "product not found",
    }));
    // Missing ids never enter the per-product build loop below, so they'd
    // otherwise never count toward progress — leaving completed permanently
    // short of total even once the job is done.
    for (let i = 0; i < missingIds.length; i++) incrementJobProgress(jobId);

    const files =
      params.outputShape === "zip"
        ? await buildPerProductFiles(jobId, found, params, skipped, workDir)
        : await buildCombinedFiles(jobId, found, params, skipped, workDir);

    const zipPath = await zipFiles(jobId, files);
    updateJob(jobId, { status: "done", resultPath: zipPath, skipped });
  } catch (err) {
    updateJob(jobId, { status: "error", error: err instanceof Error ? err.message : String(err) });
  } finally {
    if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Writes one built file into the job's folder. The on-disk name is the index, since product codes and category names may hold path characters. */
async function saveFile(workDir: string, index: number, name: string, buffer: Buffer): Promise<BuiltFile> {
  const path = join(workDir, String(index));
  await writeFile(path, buffer);
  return { name, path };
}

async function toOutputBuffer(pptxBuffer: Buffer, format: "pptx" | "pdf"): Promise<Buffer> {
  if (format !== "pdf") return pptxBuffer;
  return runConversion(pptxBuffer);
}

/** "zip" mode: one standalone file per product. */
async function buildPerProductFiles(
  jobId: string,
  products: DatasheetProductRow[],
  params: BulkJobParams,
  skipped: SkippedEntry[],
  workDir: string
): Promise<BuiltFile[]> {
  const results = await mapWithConcurrency(products, CONCURRENCY, async (product, index) => {
    try {
      const data = await mapProductToDatasheetData(product);
      const pptxBuffer = await buildProductDatasheetPptx(data);
      const buffer = await toOutputBuffer(pptxBuffer, params.format);
      return await saveFile(workDir, index, `${data.productCode}.${params.format}`, buffer);
    } catch (err) {
      skipped.push({
        productCode: product.productId,
        reason: err instanceof Error ? err.message : String(err),
      });
      return null;
    } finally {
      incrementJobProgress(jobId);
    }
  });

  return results.filter((r): r is BuiltFile => r !== null);
}

/**
 * "combined" mode: products grouped by top-level Category name, each group
 * drawn onto ONE shared Presentation (the only way pptxgenjs supports
 * merging multiple products' slides into a single deck — this is why bulk
 * generation has to run where @repo/datasheet itself can run, not just
 * where finished .pptx bytes can be shipped around).
 */
async function buildCombinedFiles(
  jobId: string,
  products: DatasheetProductRow[],
  params: BulkJobParams,
  skipped: SkippedEntry[],
  workDir: string
): Promise<BuiltFile[]> {
  const groups = new Map<string, DatasheetProductRow[]>();
  for (const product of products) {
    const key = product.category.name;
    const group = groups.get(key);
    if (group) group.push(product);
    else groups.set(key, [product]);
  }

  const files: BuiltFile[] = [];

  for (const [categoryName, groupProducts] of groups) {
    // Image resolution (the slow, network-bound part) is concurrency-limited;
    // appending each mapped product's slide onto the shared Presentation
    // happens afterward, sequentially, since pptxgenjs slide operations
    // aren't safe to interleave across concurrent calls on one Presentation.
    const mapped = await mapWithConcurrency(groupProducts, CONCURRENCY, async (product) => {
      try {
        const data = await mapProductToDatasheetData(product);
        return data;
      } catch (err) {
        skipped.push({
          productCode: product.productId,
          reason: err instanceof Error ? err.message : String(err),
        });
        return null;
      } finally {
        incrementJobProgress(jobId);
      }
    });

    const sheets = mapped.filter((data) => data !== null);
    if (sheets.length === 0) continue;
    const pres = createDatasheetPresentation({ products: sheets, collection: categoryName });
    for (const data of sheets) appendProductDatasheetSlide(pres, data);

    const pptxBuffer = (await pres.write({ outputType: "nodebuffer" })) as Buffer;
    const buffer = await toOutputBuffer(pptxBuffer, params.format);
    files.push(await saveFile(workDir, files.length, `${categoryName}.${params.format}`, buffer));
  }

  return files;
}
