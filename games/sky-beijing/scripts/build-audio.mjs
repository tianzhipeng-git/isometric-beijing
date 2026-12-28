#!/usr/bin/env node
/**
 * Repeatable incremental audio build pipeline for Cloud Wings.
 * Transcodes master audio files under `assets-src/audio/` into AAC `.m4a` runtime
 * assets under `public/assets/audio/` using local `ffmpeg`, with sha256 incremental
 * caching & orphan cleanup.
 */

import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = path.join(ROOT, 'assets-src', 'audio');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'audio');
const CACHE_PATH = path.join(ROOT, '.asset-cache', 'audio.json');

const FFMPEG_CANDIDATES = ['ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'];
const AUDIO_EXT_RE = /\.(mp3|wav|ogg|flac)$/i;

const PROFILES = {
  default: {
    bgm: {
      kind: 'bgm',
      sig: 'aac:80k:stereo:44100:loudnorm(-16,-1.5,11):faststart',
      ffmpegArgs: [
        '-c:a', 'aac',
        '-b:a', '80k',
        '-ac', '2',
        '-ar', '44100',
        '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
        '-map_metadata', '-1',
        '-vn',
        '-movflags', '+faststart',
      ],
    },
    sfx: {
      kind: 'sfx',
      sig: 'aac:64k:mono:44100:nometa:faststart',
      ffmpegArgs: [
        '-c:a', 'aac',
        '-b:a', '64k',
        '-ac', '1',
        '-ar', '44100',
        '-map_metadata', '-1',
        '-vn',
        '-movflags', '+faststart',
      ],
    },
  },
  mobile: {
    bgm: {
      kind: 'bgm',
      sig: 'mobile:aac:56k:stereo:32000:loudnorm(-16,-1.5,11):faststart',
      ffmpegArgs: [
        '-c:a', 'aac',
        '-b:a', '56k',
        '-ac', '2',
        '-ar', '32000',
        '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
        '-map_metadata', '-1',
        '-vn',
        '-movflags', '+faststart',
      ],
    },
    sfx: {
      kind: 'sfx',
      sig: 'mobile:aac:48k:mono:22050:nometa:faststart',
      ffmpegArgs: [
        '-c:a', 'aac',
        '-b:a', '48k',
        '-ac', '1',
        '-ar', '22050',
        '-map_metadata', '-1',
        '-vn',
        '-movflags', '+faststart',
      ],
    },
  },
};

function printHelp() {
  console.log(`Usage: node scripts/build-audio.mjs [options]

Options:
  --profile <default|mobile>  Encoding profile (default: BGM 80k/44.1k, SFX 64k/44.1k;
                              mobile: BGM 56k/32k stereo, SFX 48k/22.05k mono)
  --force                     Ignore incremental cache and re-encode all files
  --dry-run                   Print planned jobs without invoking ffmpeg or writing files
  -h, --help                  Show this help message`);
}

function parseArgs(argv) {
  const opts = { help: false, profile: 'default', force: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--profile') {
      opts.profile = String(argv[++i] ?? '');
    } else if (arg === '--force') {
      opts.force = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else {
      throw new Error(`Unknown CLI option: ${arg}`);
    }
  }
  if (!Object.hasOwn(PROFILES, opts.profile)) {
    throw new Error(`--profile must be "default" or "mobile", got "${opts.profile}"`);
  }
  return opts;
}

function detectFfmpeg() {
  for (const bin of FFMPEG_CANDIDATES) {
    const res = spawnSync(bin, ['-version'], { stdio: 'ignore' });
    if (res.status === 0) return bin;
  }
  throw new Error('`ffmpeg` was not found in PATH or standard install locations.');
}

function getRule(filename, profile = 'default') {
  const rules = PROFILES[profile];
  return /^bgm-/i.test(filename) ? rules.bgm : rules.sfx;
}

async function encodeAudio(ffmpegBin, srcPath, outPath, rule) {
  await mkdir(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.tmp.${process.pid}.m4a`;
  try {
    await execFileAsync(ffmpegBin, [
      '-y',
      '-hide_banner',
      '-loglevel', 'error',
      '-i', srcPath,
      ...rule.ffmpegArgs,
      '-f', 'mp4',
      tmpPath,
    ]);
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
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  if (!existsSync(SRC_DIR)) {
    if (opts.dryRun) {
      const rules = PROFILES[opts.profile];
      console.log(
        `[build-audio:dry-run] profile=${opts.profile} bgm=${rules.bgm.sig} sfx=${rules.sfx.sig} (source dir not found: ${SRC_DIR})`
      );
      return;
    }
    throw new Error(`Missing source audio directory: ${SRC_DIR}`);
  }

  const entries = await readdir(SRC_DIR, { withFileTypes: true });
  const jobs = [];
  const expectedOuts = new Set();

  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.') || !AUDIO_EXT_RE.test(entry.name)) continue;
    const srcPath = path.join(SRC_DIR, entry.name);
    const outName = entry.name.replace(AUDIO_EXT_RE, '.m4a');
    const outPath = path.join(OUT_DIR, outName);
    const relPosix = `audio/${entry.name}`;
    const outRel = `audio/${outName}`;
    expectedOuts.add(path.resolve(outPath));
    jobs.push({ relPosix, outRel, srcPath, outPath, rule: getRule(entry.name, opts.profile) });
  }

  if (opts.dryRun) {
    const bgmCount = jobs.filter((j) => j.rule.kind === 'bgm').length;
    const sfxCount = jobs.length - bgmCount;
    const rules = PROFILES[opts.profile];
    console.log(
      `[build-audio:dry-run] profile=${opts.profile} total=${jobs.length} (bgm=${bgmCount} [${rules.bgm.sig}], sfx=${sfxCount} [${rules.sfx.sig}])`
    );
    return;
  }

  const ffmpegBin = detectFfmpeg();
  const prevCache = opts.force ? {} : await loadCache();
  const nextCache = {};

  let built = 0;
  let cached = 0;
  let srcBytes = 0;
  let outBytes = 0;

  const concurrency = Math.min(6, Math.max(2, os.cpus().length));
  await runPool(jobs, concurrency, async (job) => {
    const buf = await readFile(job.srcPath);
    srcBytes += buf.length;
    const sha256 = createHash('sha256').update(buf).digest('hex');
    const ruleSig = job.rule.sig;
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

    await encodeAudio(ffmpegBin, job.srcPath, job.outPath, job.rule);
    const finalStat = await stat(job.outPath);
    if (finalStat.size <= 0) {
      throw new Error(`Encoded empty audio file: ${job.outRel}`);
    }
    built++;
    outBytes += finalStat.size;
    nextCache[job.relPosix] = { sha256, ruleSig, outRel: job.outRel };
  });

  // Clean up orphaned outputs in public/assets/audio
  let orphansRemoved = 0;
  if (existsSync(OUT_DIR)) {
    const outEntries = await readdir(OUT_DIR, { withFileTypes: true });
    for (const entry of outEntries) {
      if (!entry.isFile() || entry.name.startsWith('.')) continue;
      const full = path.join(OUT_DIR, entry.name);
      if (!expectedOuts.has(path.resolve(full))) {
        await unlink(full);
        orphansRemoved++;
      }
    }
  }

  await mkdir(path.dirname(CACHE_PATH), { recursive: true });
  await writeFile(CACHE_PATH, `${JSON.stringify(nextCache, null, 2)}\n`, 'utf8');

  const srcMb = (srcBytes / (1024 * 1024)).toFixed(2);
  const outMb = (outBytes / (1024 * 1024)).toFixed(2);
  const pct = srcBytes > 0 ? (((srcBytes - outBytes) / srcBytes) * 100).toFixed(1) : '0.0';
  console.log(
    `[build-audio] profile=${opts.profile} total=${jobs.length} built=${built} cached=${cached} orphans=${orphansRemoved} | ${srcMb}MB -> ${outMb}MB (-${pct}%)`
  );
}

main().catch((err) => {
  console.error('[build-audio] failed:', err);
  process.exit(1);
});
