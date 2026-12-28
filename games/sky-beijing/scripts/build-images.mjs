#!/usr/bin/env node
/**
 * Repeatable incremental image build pipeline for Sky Beijing.
 * Encodes lossless PNG masters under `assets-src/{icons,sprites}` into compressed
 * WebP runtime assets under `public/assets/{icons,sprites}` using local `cwebp`
 * (or `vips` fallback), with sha256 incremental caching & opt-in `--prune` cleanup.
 */

import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = path.join(ROOT, 'assets-src');
const OUT_ROOT = path.join(ROOT, 'public', 'assets');
const CACHE_PATH = path.join(ROOT, '.asset-cache', 'images.json');
const SUBDIRS = ['icons', 'sprites'];
const FORCE = process.argv.includes('--force');
const PRUNE = process.argv.includes('--prune');

const CWEBP_CANDIDATES = [
  ...(process.env.CWEBP_BIN ? [process.env.CWEBP_BIN] : []),
  'cwebp',
  '/opt/homebrew/bin/cwebp',
  '/usr/local/bin/cwebp',
];

const VIPS_CANDIDATES = ['vips', '/opt/homebrew/bin/vips', '/usr/local/bin/vips'];

function detectEncoder() {
  for (const bin of CWEBP_CANDIDATES) {
    const res = spawnSync(bin, ['-version'], { stdio: 'ignore' });
    if (res.status === 0) return { kind: 'cwebp', bin };
  }
  for (const bin of VIPS_CANDIDATES) {
    const res = spawnSync(bin, ['--version'], { stdio: 'ignore' });
    if (res.status === 0) return { kind: 'vips', bin };
  }
  throw new Error('Neither `cwebp` nor `vips` was found in PATH or standard install locations.');
}

function getRule(relPosix) {
  if (/^icons\/(loot|courier|relics|skills)\/[^/]+\.png$/i.test(relPosix)) {
    return { kind: 'exact', size: 128, quality: 82, sig: 'exact:128:q82:aq95:m6' };
  }
  if (/^icons\/.+\.png$/i.test(relPosix)) {
    return { kind: 'exact', size: 128, quality: 82, sig: 'exact:128:q82:aq95:m6' };
  }
  if (/^sprites\/skins\/[^/]+\/[^/]+\.png$/i.test(relPosix)) {
    return { kind: 'max', maxDim: 512, quality: 88, sig: 'max:512:q88:aq95:m6' };
  }
  if (/^sprites\/(skins\/)?[^/]+\.png$/i.test(relPosix) || /^sprites\/.+\.png$/i.test(relPosix)) {
    return { kind: 'max', maxDim: 256, quality: 85, sig: 'max:256:q85:aq95:m6' };
  }
  return null;
}

function readPngDimensions(buf) {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a) {
    return null;
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

async function walkFiles(dir) {
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...(await walkFiles(full)));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

async function removeEmptyDirs(dir) {
  if (!existsSync(dir)) return;
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      await removeEmptyDirs(path.join(dir, entry.name));
    }
  }
  const remaining = await readdir(dir);
  if (remaining.length === 0) {
    await rm(dir, { recursive: true, force: true });
  }
}

async function encodeImage(encoder, srcPath, outPath, rule, dims) {
  await mkdir(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp.${process.pid}.webp`;
  try {
    if (encoder.kind === 'cwebp') {
      const args = ['-q', String(rule.quality), '-alpha_q', '95', '-m', '6', '-mt', '-quiet'];
      if (rule.kind === 'exact') {
        if (!dims || dims.width !== rule.size || dims.height !== rule.size) {
          args.push('-resize', String(rule.size), String(rule.size));
        }
      } else if (rule.kind === 'max' && dims && (dims.width > rule.maxDim || dims.height > rule.maxDim)) {
        if (dims.width >= dims.height) {
          args.push('-resize', String(rule.maxDim), '0');
        } else {
          args.push('-resize', '0', String(rule.maxDim));
        }
      }
      args.push(srcPath, '-o', tmpPath);
      await execFileAsync(encoder.bin, args);
    } else {
      const vipsOpts = `[Q=${rule.quality},alpha_q=95,effort=6]`;
      const needsResize =
        (rule.kind === 'exact' && (!dims || dims.width !== rule.size || dims.height !== rule.size)) ||
        (rule.kind === 'max' && dims && (dims.width > rule.maxDim || dims.height > rule.maxDim));
      if (needsResize) {
        const target = rule.kind === 'exact' ? rule.size : rule.maxDim;
        const args = ['thumbnail', srcPath, `${tmpPath}${vipsOpts}`, String(target), '--height', String(target)];
        if (rule.kind === 'max') args.push('--size', 'down');
        await execFileAsync(encoder.bin, args);
      } else {
        await execFileAsync(encoder.bin, ['copy', srcPath, `${tmpPath}${vipsOpts}`]);
      }
    }
    await rename(tmpPath, outPath);
  } catch (err) {
    await unlink(tmpPath).catch(() => {});
    throw err;
  }
}

async function runPool(items, concurrency, worker) {
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

async function loadCache() {
  try {
    const raw = await readFile(CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

async function main() {
  const encoder = detectEncoder();
  const prevCache = FORCE ? {} : await loadCache();
  const nextCache = {};

  const jobs = [];
  const expectedOuts = new Set();

  for (const sub of SUBDIRS) {
    const files = await walkFiles(path.join(SRC_ROOT, sub));
    for (const srcPath of files) {
      const relPosix = path.relative(SRC_ROOT, srcPath).split(path.sep).join('/');
      const rule = getRule(relPosix);
      if (!rule) continue;
      const outRel = relPosix.replace(/\.png$/i, '.webp');
      const outPath = path.join(OUT_ROOT, outRel);
      expectedOuts.add(path.resolve(outPath));
      jobs.push({ relPosix, outRel, srcPath, outPath, rule });
    }
  }

  let built = 0;
  let cached = 0;
  let srcBytes = 0;
  let outBytes = 0;

  const concurrency = Math.min(8, Math.max(2, os.cpus().length));
  await runPool(jobs, concurrency, async (job) => {
    const buf = await readFile(job.srcPath);
    srcBytes += buf.length;
    const sha256 = createHash('sha256').update(buf).digest('hex');
    const ruleSig = `${encoder.kind}:${job.rule.sig}`;
    const prev = prevCache[job.relPosix];

    let outStat = null;
    try {
      outStat = await stat(job.outPath);
    } catch {
      outStat = null;
    }

    if (prev && prev.sha256 === sha256 && prev.ruleSig === ruleSig && outStat && outStat.size > 0) {
      cached++;
      outBytes += outStat.size;
      nextCache[job.relPosix] = prev;
      return;
    }

    const dims = readPngDimensions(buf);
    await encodeImage(encoder, job.srcPath, job.outPath, job.rule, dims);
    const finalStat = await stat(job.outPath);
    if (finalStat.size <= 0) {
      throw new Error(`Encoded empty WebP file: ${job.outRel}`);
    }
    built++;
    outBytes += finalStat.size;
    nextCache[job.relPosix] = { sha256, ruleSig, outRel: job.outRel };
  });

  // Check orphaned outputs in public/assets/{icons,sprites} (safe default: warn only; pass --prune to delete)
  const orphanPaths = [];
  let orphansRemoved = 0;
  for (const sub of SUBDIRS) {
    const dir = path.join(OUT_ROOT, sub);
    const existing = await walkFiles(dir);
    for (const file of existing) {
      if (!expectedOuts.has(path.resolve(file))) {
        const rel = path.relative(OUT_ROOT, file).split(path.sep).join('/');
        orphanPaths.push(rel);
        if (PRUNE) {
          await unlink(file);
          orphansRemoved++;
        }
      }
    }
    if (PRUNE) {
      await removeEmptyDirs(dir);
    }
  }
  if (!PRUNE && orphanPaths.length > 0) {
    console.warn(
      `[build-images] WARNING: ${orphanPaths.length} orphan file(s) in public/assets/ have no master in assets-src/ (kept; pass --prune to delete):\n  - ${orphanPaths.join('\n  - ')}`
    );
  }

  await mkdir(path.dirname(CACHE_PATH), { recursive: true });
  await writeFile(CACHE_PATH, `${JSON.stringify(nextCache, null, 2)}\n`, 'utf8');

  const srcMb = (srcBytes / (1024 * 1024)).toFixed(2);
  const outMb = (outBytes / (1024 * 1024)).toFixed(2);
  const pct = srcBytes > 0 ? (((srcBytes - outBytes) / srcBytes) * 100).toFixed(1) : '0.0';
  const orphanSummary = PRUNE ? `pruned=${orphansRemoved}` : `orphans=${orphanPaths.length}(kept)`;
  console.log(
    `[build-images] encoder=${encoder.kind} total=${jobs.length} built=${built} cached=${cached} ${orphanSummary} | ${srcMb}MB -> ${outMb}MB (-${pct}%)`
  );
}

main().catch((err) => {
  console.error('[build-images] failed:', err);
  process.exit(1);
});
