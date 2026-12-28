#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');
const REPO_ROOT = path.resolve(PROJECT_ROOT, '../..');
const BACKDROP_COLOR = '#14181B';
const VOID_RGB = [20, 24, 27];
const VIPS_BIN = existsSync('/opt/homebrew/bin/vips') ? '/opt/homebrew/bin/vips' : 'vips';

const PROFILES = {
  full: { quality: 76, maxCoarseLevel: 99, maxDetailLevel: 99, minLevel: 8 },
  mobile: { quality: 65, maxCoarseLevel: 14, maxDetailLevel: 14, minLevel: 8 },
};

function printHelp() {
  console.log(`Usage: node scripts/build-map-tiles.mjs [options]

Options:
  --profile <full|mobile>    Preset profile (mobile = coarse L14, fine L14, Q65)
  --scene <id>               Scene directory under public/scenes (default: beijing-coarse-v2)
  --quality <1-100>          WebP encoding quality (default: 76; mobile: 65)
  --max-coarse-level <N>     Max DZI level for base coarse layer (default: 99; mobile: 14)
  --max-detail-level <N>     Max DZI level for detail/fine layers (default: 99; mobile: 14)
  --max-fine-level <N>       Alias for --max-detail-level
  --min-level <N>            Min DZI level to emit (default: 8)
  --out <dir>                Output directory (default: dist-tiles)
  --concurrency <N>          Parallel worker count
  --dry-run                  Resolve config & scan planned tile counts without encoding or writing
  -h, --help                 Show this help message`);
}

function parseArgs(argv) {
  let profile = 'full';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '-h' || argv[i] === '--help') {
      return { help: true };
    }
    if (argv[i] === '--profile') {
      profile = String(argv[i + 1] ?? '');
      i += 1;
    }
  }
  if (!Object.hasOwn(PROFILES, profile)) {
    throw new Error(`--profile must be "full" or "mobile", got "${profile}"`);
  }

  const opts = {
    help: false,
    profile,
    scene: 'beijing-coarse-v2',
    ...PROFILES[profile],
    out: 'dist-tiles',
    concurrency: Math.max(1, os.cpus().length),
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case '--profile':
        i += 1;
        break;
      case '--scene':
        opts.scene = String(next);
        i += 1;
        break;
      case '--quality':
        opts.quality = Number(next);
        i += 1;
        break;
      case '--max-coarse-level':
        opts.maxCoarseLevel = Number(next);
        i += 1;
        break;
      case '--max-detail-level':
      case '--max-fine-level':
        opts.maxDetailLevel = Number(next);
        i += 1;
        break;
      case '--min-level':
        opts.minLevel = Number(next);
        i += 1;
        break;
      case '--out':
        opts.out = String(next);
        i += 1;
        break;
      case '--concurrency':
        opts.concurrency = Math.max(1, Number(next));
        i += 1;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      default:
        throw new Error(`Unknown CLI option: ${arg}`);
    }
  }

  if (!Number.isInteger(opts.quality) || opts.quality < 1 || opts.quality > 100) {
    throw new Error(`--quality must be an integer in [1..100], got ${opts.quality}`);
  }
  if (!Number.isInteger(opts.minLevel) || opts.minLevel < 0 || opts.minLevel > 20) {
    throw new Error(`--min-level must be an integer in [0..20], got ${opts.minLevel}`);
  }
  if (!Number.isInteger(opts.maxCoarseLevel) || opts.maxCoarseLevel < opts.minLevel) {
    throw new Error(`--max-coarse-level must be >= --min-level, got ${opts.maxCoarseLevel}`);
  }
  if (!Number.isInteger(opts.maxDetailLevel) || opts.maxDetailLevel < opts.minLevel) {
    throw new Error(`--max-detail-level must be >= --min-level, got ${opts.maxDetailLevel}`);
  }
  return opts;
}

function parseDziXml(xml) {
  const attr = (name) => {
    const m = xml.match(new RegExp(`${name}="([^"]+)"`, 'i'));
    if (!m) throw new Error(`Missing DZI attribute ${name}`);
    return m[1];
  };
  const width = Number(attr('Width'));
  const height = Number(attr('Height'));
  const tileSize = Number(attr('TileSize'));
  const overlap = Number(attr('Overlap'));
  const format = attr('Format').toLowerCase();
  const maxLevel = Math.ceil(Math.log2(Math.max(width, height)));
  return { width, height, tileSize, overlap, format, maxLevel };
}

function resolveDziPaths(sceneDir, sceneId, dziUrl) {
  const prefix = `/scenes/${sceneId}/`;
  const relDzi = dziUrl.startsWith(prefix) ? dziUrl.slice(prefix.length) : dziUrl.replace(/^\/+/, '');
  const dziPath = path.resolve(sceneDir, relDzi);
  if (!dziPath.startsWith(sceneDir + path.sep)) {
    throw new Error(`DZI path escapes scene directory: ${dziUrl}`);
  }
  const filesDir = dziPath.replace(/\.dzi$/i, '_files');
  if (path.basename(filesDir) !== 'art_files') {
    throw new Error(`Refusing non-art tile directory: ${filesDir}`);
  }
  return { dziPath, filesDir };
}

function getLevelGrid(width, height, maxLevel, tileSize, level) {
  const divisor = 2 ** (maxLevel - level);
  const levelW = Math.ceil(width / divisor);
  const levelH = Math.ceil(height / divisor);
  return {
    cols: Math.ceil(levelW / tileSize),
    rows: Math.ceil(levelH / tileSize),
  };
}

async function readVipsStats(filePath) {
  const { stdout } = await execFileAsync(VIPS_BIN, ['stats', filePath, '.mat'], {
    maxBuffer: 1024 * 64,
  });
  const lines = stdout.trim().split(/\r?\n/);
  if (lines.length < 5) {
    throw new Error(`Unexpected vips stats output for ${filePath}`);
  }
  const [, rowsStr] = lines[0].trim().split(/\s+/);
  const bands = Number(rowsStr) - 1;
  const parseRow = (idx) => lines[idx].trim().split(/\s+/).map(Number);
  return {
    bands,
    overall: parseRow(1),
    channels: Array.from({ length: bands }, (_, b) => parseRow(2 + b)),
  };
}

async function isTilePrunable(filePath, fileSize, hasAlphaFeather) {
  if (hasAlphaFeather) {
    if (fileSize > 4096) return false;
    const stats = await readVipsStats(filePath);
    if (stats.bands < 4) return false;
    const alphaMax = stats.channels[3][1];
    return alphaMax === 0;
  }

  if (fileSize > 1024) return false;
  const stats = await readVipsStats(filePath);
  if (stats.bands < 3) return false;
  const [overallMin, overallMax] = stats.overall;
  if (overallMin < 16 || overallMax > 33) return false;

  for (let c = 0; c < 3; c += 1) {
    const [min, max, , , mean, sd] = stats.channels[c];
    if (max - min > 8) return false;
    if (Math.abs(mean - VOID_RGB[c]) > 3) return false;
    if (sd > 2.5) return false;
  }
  return true;
}

async function runPool(items, concurrency, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

async function loadCache(cachePath) {
  try {
    const raw = await fs.readFile(cachePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && parsed.schemaVersion === 1 && typeof parsed.entries === 'object') {
      return parsed.entries;
    }
  } catch {
    // Fresh cache.
  }
  return {};
}

async function cleanStaleLevelDirs(layerOutDir, minLevel, maxLevel) {
  try {
    const entries = await fs.readdir(layerOutDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      const lvl = Number(ent.name);
      if (Number.isInteger(lvl) && (lvl < minLevel || lvl > maxLevel)) {
        await fs.rm(path.join(layerOutDir, ent.name), { recursive: true, force: true });
      }
    }
  } catch {
    // Directory may not exist yet.
  }
}

async function cleanStaleLayerDirs(versionOutDir, activeLayerIds) {
  try {
    const entries = await fs.readdir(versionOutDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (!activeLayerIds.has(ent.name)) {
        await fs.rm(path.join(versionOutDir, ent.name), { recursive: true, force: true });
      }
    }
  } catch {
    // Directory may not exist yet.
  }
}

async function processLayer(layerCfg, ctx) {
  const {
    id,
    dziPath,
    filesDir,
    bounds,
    hasAlphaFeather,
    maxLevelCap,
  } = layerCfg;

  const dzi = parseDziXml(await fs.readFile(dziPath, 'utf8'));
  const effectiveMaxLevel = Math.min(dzi.maxLevel, maxLevelCap);
  const minLevel = Math.min(ctx.opts.minLevel, effectiveMaxLevel);
  const capDivisor = 2 ** (dzi.maxLevel - effectiveMaxLevel);
  const manifestWidth = Math.ceil(dzi.width / capDivisor);
  const manifestHeight = Math.ceil(dzi.height / capDivisor);
  const metersPerSourcePixel = (bounds[2] * ctx.metersPerWorldPx) / manifestWidth;

  const tilesBaseUrl = `${ctx.version}/${id}`;
  const layerOutDir = path.join(ctx.outSceneDir, ctx.version, id);
  if (!ctx.opts.dryRun) {
    await fs.mkdir(layerOutDir, { recursive: true });
    await cleanStaleLevelDirs(layerOutDir, minLevel, effectiveMaxLevel);
  }

  const presence = {};
  const levelStats = { scanned: 0, written: 0, cached: 0, pruned: 0, bytes: 0 };

  for (let level = minLevel; level <= effectiveMaxLevel; level += 1) {
    const { cols, rows } = getLevelGrid(
      manifestWidth,
      manifestHeight,
      effectiveMaxLevel,
      dzi.tileSize,
      level
    );
    const bitBytes = new Uint8Array(Math.ceil((cols * rows) / 8));
    const srcLevelDir = path.join(filesDir, String(level));
    const dstLevelDir = path.join(layerOutDir, String(level));
    if (!ctx.opts.dryRun) {
      await fs.mkdir(dstLevelDir, { recursive: true });
    }

    const jobs = [];
    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        jobs.push({ col, row });
      }
    }

    await runPool(jobs, ctx.opts.concurrency, async ({ col, row }) => {
      const srcPath = path.join(srcLevelDir, `${col}_${row}.${dzi.format}`);
      let srcStat;
      try {
        srcStat = await fs.stat(srcPath);
      } catch {
        return; // Absent source tile leaves bit 0.
      }
      levelStats.scanned += 1;

      if (ctx.opts.dryRun) {
        const bitIdx = row * cols + col;
        bitBytes[bitIdx >> 3] |= 1 << (bitIdx & 7);
        levelStats.bytes += srcStat.size;
        return;
      }

      const dstPath = path.join(dstLevelDir, `${col}_${row}.webp`);
      const cacheKey = `${ctx.opts.scene}/${ctx.version}/${id}/${level}/${col}_${row}`;
      const cached = ctx.cache[cacheKey];
      const bitIdx = row * cols + col;

      if (
        cached &&
        cached.srcSize === srcStat.size &&
        cached.srcMtimeMs === srcStat.mtimeMs &&
        cached.quality === ctx.opts.quality &&
        cached.hasAlphaFeather === hasAlphaFeather
      ) {
        if (cached.pruned) {
          levelStats.pruned += 1;
          levelStats.cached += 1;
          return;
        }
        try {
          const dstStat = await fs.stat(dstPath);
          if (dstStat.size === cached.outSize) {
            bitBytes[bitIdx >> 3] |= 1 << (bitIdx & 7);
            levelStats.bytes += dstStat.size;
            levelStats.cached += 1;
            return;
          }
        } catch {
          // Output missing; re-encode below.
        }
      }

      const pruned = await isTilePrunable(srcPath, srcStat.size, hasAlphaFeather);
      if (pruned) {
        await fs.rm(dstPath, { force: true });
        ctx.cache[cacheKey] = {
          srcSize: srcStat.size,
          srcMtimeMs: srcStat.mtimeMs,
          quality: ctx.opts.quality,
          hasAlphaFeather,
          pruned: true,
          outSize: 0,
        };
        levelStats.pruned += 1;
        return;
      }

      await execFileAsync(VIPS_BIN, [
        'webpsave',
        srcPath,
        dstPath,
        '--Q',
        String(ctx.opts.quality),
        '--effort',
        '6',
        '--strip',
      ]);
      const dstStat = await fs.stat(dstPath);
      bitBytes[bitIdx >> 3] |= 1 << (bitIdx & 7);
      levelStats.written += 1;
      levelStats.bytes += dstStat.size;
      ctx.cache[cacheKey] = {
        srcSize: srcStat.size,
        srcMtimeMs: srcStat.mtimeMs,
        quality: ctx.opts.quality,
        hasAlphaFeather,
        pruned: false,
        outSize: dstStat.size,
      };
    });

    presence[String(level)] = Buffer.from(bitBytes).toString('base64');
  }

  return {
    spec: {
      id,
      width: manifestWidth,
      height: manifestHeight,
      tileSize: dzi.tileSize,
      overlap: dzi.overlap,
      format: 'webp',
      minLevel,
      maxLevel: effectiveMaxLevel,
      tilesBaseUrl,
      bounds,
      metersPerSourcePixel,
      hasAlphaFeather,
      presence,
    },
    stats: levelStats,
  };
}

async function main() {
  const startMs = Date.now();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  const sceneDir = path.join(REPO_ROOT, 'public', 'scenes', opts.scene);
  const outRoot = path.isAbsolute(opts.out) ? opts.out : path.join(PROJECT_ROOT, opts.out);
  const outSceneDir = path.join(outRoot, opts.scene);
  const cachePath = path.join(PROJECT_ROOT, '.asset-cache', 'map-tiles.json');

  if (!existsSync(path.join(sceneDir, 'scene.json'))) {
    if (opts.dryRun) {
      console.log(
        `[build-map-tiles:dry-run] profile=${opts.profile} scene=${opts.scene} Q=${opts.quality} minL=${opts.minLevel} maxCoarseL=${opts.maxCoarseLevel} maxDetailL=${opts.maxDetailLevel} out=${opts.out} (source scene dir not found: ${sceneDir})`
      );
      return;
    }
    throw new Error(`Missing source scene metadata: ${path.join(sceneDir, 'scene.json')}`);
  }

  const sceneJson = JSON.parse(await fs.readFile(path.join(sceneDir, 'scene.json'), 'utf8'));
  const publishedJson = JSON.parse(await fs.readFile(path.join(sceneDir, 'published.json'), 'utf8'));
  const version = publishedJson.version || sceneJson.version || 'v1';
  const metersPerWorldPx = Number(sceneJson.metersPerPixel);
  const worldSize = Number(sceneJson.width);

  if (!opts.dryRun) {
    await fs.mkdir(outSceneDir, { recursive: true });
    await fs.mkdir(path.dirname(cachePath), { recursive: true });
  }

  const cache = opts.dryRun ? {} : await loadCache(cachePath);
  const ctx = { opts, version, metersPerWorldPx, outSceneDir, cache };

  const basePaths = resolveDziPaths(sceneDir, opts.scene, publishedJson.dzi_url || `/scenes/${opts.scene}/art.dzi`);
  const baseResult = await processLayer(
    {
      id: 'coarse',
      dziPath: basePaths.dziPath,
      filesDir: basePaths.filesDir,
      bounds: [0, 0, worldSize, Number(sceneJson.height)],
      hasAlphaFeather: false,
      maxLevelCap: opts.maxCoarseLevel,
    },
    ctx
  );

  const detailRegions = Array.isArray(publishedJson.detailRegions) ? publishedJson.detailRegions : [];
  const detailResults = [];
  for (const region of detailRegions) {
    const regionPaths = resolveDziPaths(sceneDir, opts.scene, region.dzi_url);
    const result = await processLayer(
      {
        id: region.id,
        dziPath: regionPaths.dziPath,
        filesDir: regionPaths.filesDir,
        bounds: region.bounds,
        hasAlphaFeather: region.hasAlphaFeather ?? true,
        maxLevelCap: opts.maxDetailLevel,
      },
      ctx
    );
    detailResults.push(result);
  }

  const manifest = {
    schemaVersion: 1,
    sceneId: opts.scene,
    version,
    metersPerWorldPx,
    worldSize,
    backdropColor: BACKDROP_COLOR,
    baseLayer: baseResult.spec,
    detailLayers: detailResults.map((r) => r.spec),
  };

  const manifestPath = path.join(outSceneDir, 'map-manifest.json');
  const manifestContent = JSON.stringify(manifest);
  if (!opts.dryRun) {
    const activeLayerIds = new Set([baseResult.spec.id, ...detailResults.map((r) => r.spec.id)]);
    await cleanStaleLayerDirs(path.join(outSceneDir, version), activeLayerIds);
    await fs.writeFile(manifestPath, manifestContent, 'utf8');
    await fs.writeFile(
      cachePath,
      JSON.stringify({ schemaVersion: 1, entries: cache }),
      'utf8'
    );
  }

  const allResults = [baseResult, ...detailResults];
  const totals = allResults.reduce(
    (acc, r) => ({
      scanned: acc.scanned + r.stats.scanned,
      written: acc.written + r.stats.written,
      cached: acc.cached + r.stats.cached,
      pruned: acc.pruned + r.stats.pruned,
      bytes: acc.bytes + r.stats.bytes,
    }),
    { scanned: 0, written: 0, cached: 0, pruned: 0, bytes: 0 }
  );

  const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);
  const tag = opts.dryRun ? '[build-map-tiles:dry-run]' : '[build-map-tiles]';
  console.log(
    `${tag} profile=${opts.profile} scene=${opts.scene} version=${version} Q=${opts.quality} minL=${opts.minLevel} maxCoarseL=${opts.maxCoarseLevel} maxDetailL=${opts.maxDetailLevel}`
  );
  for (const r of allResults) {
    const kept = r.stats.scanned - r.stats.pruned;
    console.log(
      `  layer=${r.spec.id} L${r.spec.minLevel}..L${r.spec.maxLevel} (${r.spec.width}x${r.spec.height}): kept=${kept}/${r.stats.scanned} pruned=${r.stats.pruned} encoded=${r.stats.written} cached=${r.stats.cached} size=${(r.stats.bytes / 1024 / 1024).toFixed(2)} MB`
    );
  }
  console.log(
    `  TOTAL: kept=${totals.scanned - totals.pruned}/${totals.scanned} pruned=${totals.pruned} size=${(totals.bytes / 1024 / 1024).toFixed(2)} MB manifest=${Buffer.byteLength(manifestContent)} B elapsed=${elapsedSec}s`
  );
}

main().catch((err) => {
  console.error('[build-map-tiles] FAILED:', err);
  process.exit(1);
});
