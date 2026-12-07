import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipArchive } from "archiver";

/** A finished file waiting on disk to be zipped: `name` is its name inside the zip. */
export interface BuiltFile {
  name: string;
  path: string;
}

/** Zips the given files to a temp path and returns it. Always zips, even a single file, for one predictable download shape. */
export async function zipFiles(jobId: string, files: BuiltFile[]): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "datasheet-bulk-"));
  const zipPath = join(dir, `${jobId}.zip`);

  try {
    await new Promise<void>((resolve, reject) => {
      const output = createWriteStream(zipPath);
      // PPTX and PDF are already compressed, so a high level only burns CPU.
      const archive = new ZipArchive({ zlib: { level: 1 } });

      output.on("close", resolve);
      output.on("error", reject);
      archive.on("error", reject);
      archive.pipe(output);

      // Read from disk one at a time as the archive writes.
      for (const file of files) archive.file(file.path, { name: file.name });
      void archive.finalize();
    });
  } catch (err) {
    // A failed zip never reaches a job's resultPath, so deleteJob can't clean this folder.
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  return zipPath;
}
