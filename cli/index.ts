import fs from 'fs';
import path from 'path';
import os from 'os';
import {
  processImagePipeline,
  scanBufferProvenance,
  DisruptionMode,
  WatermarkCornerPreset,
  ProvenanceAuditResult,
} from '../lib/imageProcessor';
import { processGifBuffer } from '../lib/gifProcessor';
import { scanUint8ArrayProvenance } from '../lib/provenanceScanner';
import { getFftBackend } from '../lib/fftWasm';

const VERSION = '1.0.0';
const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.heic', '.heif', '.tif', '.tiff']);
const GIF_EXTS = new Set(['.gif']);
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v']);

const VALID_MODES = new Set<DisruptionMode>(['balanced', 'aggressive', 'metadata-only']);
const VALID_FORMATS = new Set(['keep', 'png', 'jpeg', 'webp'] as const);
const VALID_CORNERS = new Set<WatermarkCornerPreset>([
  'auto',
  'bottom-right',
  'bottom-left',
  'top-right',
  'top-left',
]);

type OutputFormatChoice = 'keep' | 'png' | 'jpeg' | 'webp';

interface CliOptions {
  inputs: string[];
  outDir?: string;
  inPlace: boolean;
  recursive: boolean;
  mode: DisruptionMode;
  strength: number;
  format: OutputFormatChoice;
  quality: number;
  stripMetadata: boolean;
  disruptSignals: boolean;
  removeVisibleBadge: boolean;
  cornerHint: WatermarkCornerPreset;
  concurrency: number;
  dryRun: boolean;
  json: boolean;
  quiet: boolean;
  help: boolean;
  version: boolean;
}

interface JobPlan {
  inputPath: string;
  outputPath: string;
  kind: 'image' | 'gif';
  targetFormat?: 'png' | 'jpeg' | 'webp';
}

interface JobResult {
  input: string;
  output?: string;
  kind: 'image' | 'gif' | 'video';
  status: 'cleaned' | 'skipped' | 'dry-run' | 'failed';
  reason?: string;
  originalBytes?: number;
  processedBytes?: number;
  executionTimeMs?: number;
  auditBefore?: ProvenanceAuditResult;
  auditAfter?: ProvenanceAuditResult;
}

function printHelp(): void {
  const text = `synthid-clean v${VERSION} — Batch-clean images & animated GIFs locally

Usage:
  synthid-clean [options] <file-or-folder> [more paths...]

Options:
  -o, --out <dir>          Output directory (mirrors folder structure)
      --in-place           Overwrite source files in place (mutually exclusive with --out)
  -r, --recursive          Recurse into subdirectories (default: true)
      --no-recursive       Only scan the top level of each input directory
  -m, --mode <mode>        balanced | aggressive | metadata-only (default: balanced)
  -s, --strength <1-100>   Signal disruption intensity (default: 75)
  -f, --format <fmt>       keep | png | jpeg | webp (default: keep)
  -q, --quality <1-100>    Export quality for JPEG/WebP (default: 95)
      --corner <pos>       auto | bottom-right | bottom-left | top-right | top-left
      --no-strip-metadata  Skip stripping container metadata (EXIF/XMP/C2PA/ICC/IPTC)
      --no-disrupt         Skip pixel-domain signal disruption
      --no-badge           Skip automatic corner sparkle / wordmark removal
  -c, --concurrency <n>    Parallel files to process, 1-16 (default: CPU count, max 4)
      --dry-run            Show planned inputs and outputs without writing files
      --json               Emit a machine-readable JSON report to stdout
      --quiet              Suppress per-file progress output
  -v, --version            Show version
  -h, --help               Show this help

Notes:
  • Container metadata removal (C2PA, EXIF, XMP, ICC, IPTC) is deterministic and byte-audited.
  • Pixel-watermark disruption (e.g. SynthID) is best effort; closed-source detectors are not guaranteed.
  • Video files (.mp4/.webm/.mov) are skipped here; use the browser WebCodecs workspace for video.
  • Active FFT backend: ${getFftBackend()}
`;
  process.stdout.write(text);
}

function parseIntArg(flag: string, value: string | undefined, min: number, max: number): number {
  if (value === undefined) throw new Error(`Missing value for ${flag}`);
  if (!/^\d+$/.test(value)) throw new Error(`Invalid integer for ${flag}: "${value}"`);
  const parsed = Number.parseInt(value, 10);
  if (parsed < min || parsed > max) {
    throw new Error(`Value for ${flag} must be between ${min} and ${max} (got ${parsed})`);
  }
  return parsed;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    inputs: [],
    inPlace: false,
    recursive: true,
    mode: 'balanced',
    strength: 75,
    format: 'keep',
    quality: 95,
    stripMetadata: true,
    disruptSignals: true,
    removeVisibleBadge: true,
    cornerHint: 'auto',
    concurrency: Math.max(1, Math.min(4, os.cpus().length || 2)),
    dryRun: false,
    json: false,
    quiet: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') {
      opts.inputs.push(...argv.slice(i + 1));
      break;
    }
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`Missing value for ${arg}`);
      return v;
    };

    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '-v':
      case '--version':
        opts.version = true;
        break;
      case '-o':
      case '--out':
        opts.outDir = path.resolve(next());
        break;
      case '--in-place':
        opts.inPlace = true;
        break;
      case '-r':
      case '--recursive':
        opts.recursive = true;
        break;
      case '--no-recursive':
        opts.recursive = false;
        break;
      case '-m':
      case '--mode': {
        const val = next().toLowerCase() as DisruptionMode;
        if (!VALID_MODES.has(val)) {
          throw new Error(`Invalid mode "${val}". Expected balanced, aggressive, or metadata-only.`);
        }
        opts.mode = val;
        break;
      }
      case '-s':
      case '--strength':
        opts.strength = parseIntArg(arg, next(), 1, 100);
        break;
      case '-f':
      case '--format': {
        const raw = next().toLowerCase();
        const normalized = (raw === 'jpg' ? 'jpeg' : raw) as OutputFormatChoice;
        if (!VALID_FORMATS.has(normalized)) {
          throw new Error(`Invalid format "${raw}". Expected keep, png, jpeg, or webp.`);
        }
        opts.format = normalized;
        break;
      }
      case '-q':
      case '--quality':
        opts.quality = parseIntArg(arg, next(), 1, 100);
        break;
      case '--corner': {
        const val = next().toLowerCase() as WatermarkCornerPreset;
        if (!VALID_CORNERS.has(val)) {
          throw new Error(`Invalid corner "${val}". Expected auto, bottom-right, bottom-left, top-right, or top-left.`);
        }
        opts.cornerHint = val;
        break;
      }
      case '--no-strip-metadata':
        opts.stripMetadata = false;
        break;
      case '--no-disrupt':
        opts.disruptSignals = false;
        break;
      case '--no-badge':
        opts.removeVisibleBadge = false;
        break;
      case '-c':
      case '--concurrency':
        opts.concurrency = parseIntArg(arg, next(), 1, 16);
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--json':
        opts.json = true;
        break;
      case '--quiet':
        opts.quiet = true;
        break;
      default:
        if (arg.startsWith('-')) {
          throw new Error(`Unknown option: ${arg}`);
        }
        opts.inputs.push(arg);
    }
  }

  if (opts.inPlace && opts.outDir) {
    throw new Error('Cannot combine --in-place with --out.');
  }
  return opts;
}

function isInsideDir(candidate: string, parentDir: string): boolean {
  const rel = path.relative(path.resolve(parentDir), path.resolve(candidate));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveImageTargetFormat(ext: string, choice: OutputFormatChoice): 'png' | 'jpeg' | 'webp' {
  if (choice !== 'keep') return choice;
  if (ext === '.jpg' || ext === '.jpeg') return 'jpeg';
  if (ext === '.webp') return 'webp';
  return 'png';
}

function extForFormat(format: 'png' | 'jpeg' | 'webp', originalExt: string): string {
  if (format === 'jpeg') return originalExt.toLowerCase() === '.jpeg' ? '.jpeg' : '.jpg';
  if (format === 'webp') return '.webp';
  return '.png';
}

function defaultSingleFileOutput(inputPath: string, targetExt: string): string {
  const dir = path.dirname(inputPath);
  const base = path.basename(inputPath, path.extname(inputPath));
  return path.join(dir, `${base}.clean${targetExt}`);
}

function collectFilesInDir(dir: string, recursive: boolean, excludeDir?: string): string[] {
  const results: string[] = [];
  const entries = fs.readdirSync(dir);
  entries.sort();

  for (const name of entries) {
    const full = path.join(dir, name);
    if (excludeDir && path.resolve(full) === path.resolve(excludeDir)) {
      continue;
    }
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      if (recursive) {
        results.push(...collectFilesInDir(full, true, excludeDir));
      }
    } else if (stat.isFile()) {
      results.push(full);
    }
  }
  return results;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function buildPlans(opts: CliOptions): { plans: JobPlan[]; skipped: JobResult[] } {
  const plans: JobPlan[] = [];
  const skipped: JobResult[] = [];
  const seenOutputs = new Set<string>();

  const registerPlan = (plan: JobPlan) => {
    const resolvedOut = path.resolve(plan.outputPath);
    if (seenOutputs.has(resolvedOut)) {
      skipped.push({
        input: plan.inputPath,
        output: plan.outputPath,
        kind: plan.kind,
        status: 'skipped',
        reason: `Output path collision with an earlier file (${plan.outputPath})`,
      });
      return;
    }
    seenOutputs.add(resolvedOut);
    plans.push(plan);
  };

  for (const rawInput of opts.inputs) {
    const inputPath = path.resolve(rawInput);
    if (!fs.existsSync(inputPath)) {
      skipped.push({
        input: inputPath,
        kind: 'image',
        status: 'failed',
        reason: 'Path does not exist',
      });
      continue;
    }
    const stat = fs.lstatSync(inputPath);
    if (stat.isDirectory()) {
      const outBase = opts.inPlace
        ? inputPath
        : opts.outDir ?? path.join(path.dirname(inputPath), `${path.basename(inputPath)}-clean`);

      if (!opts.inPlace && path.resolve(outBase) === path.resolve(inputPath)) {
        throw new Error(`Refusing to write output into the same directory as input (${inputPath}) without --in-place.`);
      }

      const excludeDir = !opts.inPlace && isInsideDir(outBase, inputPath) ? outBase : undefined;
      const files = collectFilesInDir(inputPath, opts.recursive, excludeDir);

      for (const file of files) {
        const ext = path.extname(file).toLowerCase();
        const rel = path.relative(inputPath, file);
        const relDir = path.dirname(rel);
        const stem = path.basename(file, path.extname(file));

        if (VIDEO_EXTS.has(ext)) {
          skipped.push({
            input: file,
            kind: 'video',
            status: 'skipped',
            reason: 'Video cleaning requires browser WebCodecs; open the web workspace for video files.',
          });
          continue;
        }
        if (GIF_EXTS.has(ext)) {
          const outPath = opts.inPlace ? file : path.join(outBase, relDir, `${stem}.gif`);
          registerPlan({ inputPath: file, outputPath: outPath, kind: 'gif' });
          continue;
        }
        if (IMAGE_EXTS.has(ext)) {
          const targetFormat = resolveImageTargetFormat(ext, opts.format);
          const outExt = opts.inPlace ? ext : extForFormat(targetFormat, ext);
          const outPath = opts.inPlace ? file : path.join(outBase, relDir, `${stem}${outExt}`);
          registerPlan({ inputPath: file, outputPath: outPath, kind: 'image', targetFormat });
        }
      }
    } else if (stat.isFile()) {
      const ext = path.extname(inputPath).toLowerCase();
      const stem = path.basename(inputPath, path.extname(inputPath));

      if (VIDEO_EXTS.has(ext)) {
        skipped.push({
          input: inputPath,
          kind: 'video',
          status: 'skipped',
          reason: 'Video cleaning requires browser WebCodecs; open the web workspace for video files.',
        });
        continue;
      }
      if (GIF_EXTS.has(ext)) {
        const outPath = opts.inPlace
          ? inputPath
          : opts.outDir
            ? path.join(opts.outDir, `${stem}.gif`)
            : defaultSingleFileOutput(inputPath, '.gif');
        registerPlan({ inputPath, outputPath: outPath, kind: 'gif' });
        continue;
      }
      if (IMAGE_EXTS.has(ext)) {
        const targetFormat = resolveImageTargetFormat(ext, opts.format);
        const outExt = opts.inPlace ? ext : extForFormat(targetFormat, ext);
        const outPath = opts.inPlace
          ? inputPath
          : opts.outDir
            ? path.join(opts.outDir, `${stem}${outExt}`)
            : defaultSingleFileOutput(inputPath, outExt);
        registerPlan({ inputPath, outputPath: outPath, kind: 'image', targetFormat });
      } else {
        skipped.push({
          input: inputPath,
          kind: 'image',
          status: 'skipped',
          reason: `Unsupported file extension "${ext || '(none)'}"`,
        });
      }
    }
  }

  return { plans, skipped };
}

async function runSingleJob(plan: JobPlan, opts: CliOptions): Promise<JobResult> {
  if (opts.dryRun) {
    return {
      input: plan.inputPath,
      output: plan.outputPath,
      kind: plan.kind,
      status: 'dry-run',
    };
  }

  try {
    const rawBuf = fs.readFileSync(plan.inputPath);
    const auditBefore =
      plan.kind === 'gif' ? scanUint8ArrayProvenance(rawBuf) : scanBufferProvenance(rawBuf);

    let outBytes: Buffer | Uint8Array;
    let auditAfter: ProvenanceAuditResult;
    let executionTimeMs = 0;

    if (plan.kind === 'gif') {
      const res = await processGifBuffer(rawBuf, {
        stripMetadata: opts.stripMetadata,
        disruptSignals: opts.disruptSignals,
        disruptionMode: opts.mode,
        disruptionStrength: opts.strength,
        removeVisibleBadge: opts.removeVisibleBadge,
        cornerHint: opts.cornerHint,
      });
      outBytes = res.bytes;
      auditAfter = res.telemetry.provenanceAudit;
      executionTimeMs = res.telemetry.executionTimeMs;
    } else {
      const fmt = plan.targetFormat || 'png';
      const res = await processImagePipeline(rawBuf, {
        stripMetadata: opts.stripMetadata,
        disruptSignals: opts.disruptSignals,
        disruptionMode: opts.mode,
        disruptionStrength: opts.strength,
        removeVisibleBadge: opts.removeVisibleBadge,
        cornerHint: opts.cornerHint,
        targetFormat: fmt,
        quality: opts.quality,
      });
      outBytes = res.buffer;
      auditAfter = res.telemetry.provenanceAudit || scanBufferProvenance(res.buffer);
      executionTimeMs = res.telemetry.executionTimeMs;
    }

    fs.mkdirSync(path.dirname(plan.outputPath), { recursive: true });
    // Atomic-style write via temp file in destination directory when replacing in-place
    if (path.resolve(plan.outputPath) === path.resolve(plan.inputPath)) {
      const tmpPath = `${plan.outputPath}.tmp-${process.pid}-${Date.now()}`;
      try {
        fs.writeFileSync(tmpPath, outBytes);
        fs.renameSync(tmpPath, plan.outputPath);
      } catch (err) {
        try {
          if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
        } catch {
          // ignore cleanup failure
        }
        throw err;
      }
    } else {
      fs.writeFileSync(plan.outputPath, outBytes);
    }

    return {
      input: plan.inputPath,
      output: plan.outputPath,
      kind: plan.kind,
      status: 'cleaned',
      originalBytes: rawBuf.length,
      processedBytes: outBytes.byteLength,
      executionTimeMs,
      auditBefore,
      auditAfter,
    };
  } catch (err: any) {
    return {
      input: plan.inputPath,
      output: plan.outputPath,
      kind: plan.kind,
      status: 'failed',
      reason: err?.message || String(err),
    };
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;

  const runner = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  };

  const count = Math.max(1, Math.min(limit, items.length));
  await Promise.all(Array.from({ length: count }, () => runner()));
  return results;
}

async function main(): Promise<void> {
  let opts: CliOptions;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err: any) {
    process.stderr.write(`Error: ${err.message}\nRun with --help for usage.\n`);
    process.exit(2);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (opts.version) {
    process.stdout.write(`${VERSION}\n`);
    process.exit(0);
  }
  if (opts.inputs.length === 0) {
    process.stderr.write('Error: provide at least one file or folder path.\nRun with --help for usage.\n');
    process.exit(2);
  }

  const startedAt = Date.now();
  let plans: JobPlan[];
  let initialSkipped: JobResult[];
  try {
    const built = buildPlans(opts);
    plans = built.plans;
    initialSkipped = built.skipped;
  } catch (err: any) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(2);
  }

  const results: JobResult[] = [...initialSkipped];

  if (!opts.json && !opts.quiet) {
    process.stdout.write(
      `synthid-clean v${VERSION} | mode=${opts.mode} strength=${opts.strength}% fft=${getFftBackend()} | ${plans.length} file(s) queued\n`
    );
  }

  const jobResults = await runWithConcurrency(plans, opts.concurrency, async (plan) => {
    const res = await runSingleJob(plan, opts);
    if (!opts.json && !opts.quiet) {
      if (res.status === 'cleaned') {
        const auditLabel = res.auditAfter?.clean ? 'clean' : 'metadata-found';
        process.stdout.write(
          `  [OK] ${path.basename(res.input)} -> ${res.output} (${formatBytes(res.originalBytes || 0)} -> ${formatBytes(res.processedBytes || 0)}, audit=${auditLabel}, ${res.executionTimeMs}ms)\n`
        );
      } else if (res.status === 'dry-run') {
        process.stdout.write(`  [DRY] ${res.input} -> ${res.output}\n`);
      } else if (res.status === 'failed') {
        process.stderr.write(`  [FAIL] ${res.input}: ${res.reason}\n`);
      }
    }
    return res;
  });

  results.push(...jobResults);

  const elapsedMs = Date.now() - startedAt;
  const cleaned = results.filter((r) => r.status === 'cleaned').length;
  const dryRunCount = results.filter((r) => r.status === 'dry-run').length;
  const skippedCount = results.filter((r) => r.status === 'skipped').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const auditDirty = results.filter((r) => r.status === 'cleaned' && r.auditAfter && !r.auditAfter.clean).length;

  const summary = {
    version: VERSION,
    mode: opts.mode,
    strength: opts.strength,
    fftBackend: getFftBackend(),
    dryRun: opts.dryRun,
    elapsedMs,
    counts: {
      total: results.length,
      cleaned,
      dryRun: dryRunCount,
      skipped: skippedCount,
      failed: failedCount,
      auditDirty,
    },
    files: results,
  };

  if (opts.json) {
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  } else if (!opts.quiet) {
    process.stdout.write(
      `Done in ${elapsedMs}ms: ${cleaned} cleaned, ${dryRunCount} dry-run, ${skippedCount} skipped, ${failedCount} failed` +
        (auditDirty > 0 ? `, ${auditDirty} still flagged by byte audit` : '') +
        '\n'
    );
    if (skippedCount > 0) {
      for (const s of results.filter((r) => r.status === 'skipped')) {
        process.stdout.write(`  [SKIP] ${s.input}: ${s.reason}\n`);
      }
    }
  }

  if (failedCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  process.stderr.write(`Fatal error: ${err?.message || err}\n`);
  process.exit(1);
});
