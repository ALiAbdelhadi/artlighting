import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Semaphore } from "./jobs/concurrency-limit.ts";

const SOFFICE_BIN = process.env.SOFFICE_BIN ?? "soffice";
const CONVERT_TIMEOUT_MS = 60_000;

// One gate for every conversion in this process, POST /convert and bulk jobs
// alike: parallel LibreOffice runs crash each other under contention even
// with isolated profiles (see concurrency-limit.ts). Serial by default.
const conversionLimiter = new Semaphore(Number(process.env.BULK_CONVERSION_CONCURRENCY ?? 1));

export class ConversionError extends Error {}

/**
 * Kills soffice and everything it started. `soffice` is a launcher that runs
 * `soffice.bin` as a child: killing only the launcher's pid leaves
 * `soffice.bin` running. The launcher is spawned as the leader of its own
 * process group, so a negative pid reaches the whole group.
 */
function killProcessGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // ESRCH: the group has already exited.
  }
}

/**
 * Waits for a conversion slot, then converts. `signal` lets a caller that has
 * gone away (the admin request was aborted) give up its place in the queue
 * instead of running a conversion nobody will read.
 */
export function runConversion(pptxBuffer: Buffer, signal?: AbortSignal): Promise<Buffer> {
  return conversionLimiter.run(() => {
    if (signal?.aborted) throw new ConversionError("request aborted before conversion started");
    return convertOnce(pptxBuffer);
  });
}

/**
 * Converts a PPTX buffer to PDF via LibreOffice headless. Each call gets its
 * own temp dir AND its own isolated LibreOffice user profile
 * (-env:UserInstallation) — LibreOffice headless shares a single
 * profile/lock directory by default, and overlapping conversions without
 * isolated profiles is a known source of hangs/corruption. Cheap to do now,
 * protects a future concurrent/batch conversion mode.
 */
async function convertOnce(pptxBuffer: Buffer): Promise<Buffer> {
  const workDir = await mkdtemp(join(tmpdir(), "datasheet-"));
  const profileDir = join(tmpdir(), `lo-profile-${randomUUID()}`);
  const inputPath = join(workDir, "input.pptx");
  const outputPath = join(workDir, "input.pdf");

  try {
    await writeFile(inputPath, pptxBuffer);

    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        SOFFICE_BIN,
        [
          "--headless",
          "--nologo",
          "--nofirststartwizard",
          `-env:UserInstallation=file://${profileDir}`,
          "--convert-to",
          "pdf",
          "--outdir",
          workDir,
          inputPath,
        ],
        // Own process group, so a timeout can kill soffice.bin as well.
        { detached: true }
      );

      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        killProcessGroup(child.pid);
      }, CONVERT_TIMEOUT_MS);

      let stderr = "";
      child.stderr?.on("data", (chunk) => {
        stderr += chunk.toString();
      });

      child.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        // Sweep anything the launcher left behind, whatever the outcome.
        killProcessGroup(child.pid);
        if (timedOut) reject(new ConversionError(`soffice timed out after ${CONVERT_TIMEOUT_MS / 1000} s`));
        else if (code === 0) resolve();
        else reject(new ConversionError(`soffice exited with code ${code}: ${stderr}`));
      });
    });

    return await readFile(outputPath);
  } catch (err) {
    if (err instanceof ConversionError) throw err;
    throw new ConversionError(err instanceof Error ? err.message : String(err));
  } finally {
    await rm(workDir, { recursive: true, force: true });
    await rm(profileDir, { recursive: true, force: true });
  }
}
