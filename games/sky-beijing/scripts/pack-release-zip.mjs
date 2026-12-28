#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(SCRIPT_DIR, '..');

const VALID_PROFILES = new Set(['full', 'light', 'mobile', 'toy']);

function printHelp() {
  console.log(`Usage: node scripts/pack-release-zip.mjs [options]

Options:
  --profile <full|light|mobile|toy>  Release profile (mobile/toy = maxLevel 14 + mobile audio + --no-launchers; toy sets VITE_PLATFORM=bilibili-toy)
  --preset <full|light|mobile|toy>   Alias for --profile
  --scene <id>                       Scene id (default: beijing-coarse-v2)
  --out <path>                       Output zip path (default: release/cloud-wings-toy.zip for toy, release/sky-beijing-<profile>.zip otherwise)
  --no-launchers                     Omit desktop launcher scripts & file:// guard (default for mobile/toy)
  --launchers                        Force-include desktop launchers even on mobile/toy profile
  --rebuild-tiles                    Force re-encoding tiles via build-map-tiles.mjs instead of filtering dist-tiles
  --dry-run                          Print resolved plan without building or writing zip
  -h, --help                         Show this help message`);
}

function parseArgs(argv) {
  const opts = {
    help: false,
    profile: 'full',
    scene: 'beijing-coarse-v2',
    out: null,
    launchers: null,
    rebuildTiles: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--profile' || arg === '--preset') {
      opts.profile = String(argv[++i] ?? '');
    } else if (arg === '--scene') {
      opts.scene = String(argv[++i] ?? '');
    } else if (arg === '--out') {
      opts.out = String(argv[++i] ?? '');
    } else if (arg === '--no-launchers') {
      opts.launchers = false;
    } else if (arg === '--launchers') {
      opts.launchers = true;
    } else if (arg === '--rebuild-tiles') {
      opts.rebuildTiles = true;
    } else if (arg === '--dry-run') {
      opts.dryRun = true;
    } else {
      throw new Error(`Unknown CLI option: ${arg}`);
    }
  }
  if (!VALID_PROFILES.has(opts.profile)) {
    throw new Error(`--profile must be "full", "light", "mobile", or "toy", got "${opts.profile}"`);
  }
  if (opts.launchers === null) {
    opts.launchers = opts.profile !== 'mobile' && opts.profile !== 'toy';
  }
  return opts;
}

function capManifestLayer(layer, maxLevelCap, metersPerWorldPx) {
  const effectiveMax = Math.min(Number(layer.maxLevel), maxLevelCap);
  const next = { ...layer };
  if (effectiveMax < Number(layer.maxLevel)) {
    const capDivisor = 2 ** (Number(layer.maxLevel) - effectiveMax);
    next.width = Math.ceil(Number(layer.width) / capDivisor);
    next.height = Math.ceil(Number(layer.height) / capDivisor);
    next.maxLevel = effectiveMax;
    if (Array.isArray(layer.bounds) && layer.bounds.length === 4 && Number.isFinite(metersPerWorldPx)) {
      next.metersPerSourcePixel = (Number(layer.bounds[2]) * metersPerWorldPx) / next.width;
    }
  }
  if (layer.presence && typeof layer.presence === 'object') {
    const filteredPresence = {};
    for (const [lvl, bitset] of Object.entries(layer.presence)) {
      if (Number(lvl) <= effectiveMax) {
        filteredPresence[lvl] = bitset;
      }
    }
    next.presence = filteredPresence;
  }
  return next;
}

/**
 * Copies a tile scene directory into `destDir`, optionally filtering out levels above
 * `maxLevelCap` and rewriting `map-manifest.json` so the client never requests filtered levels.
 */
async function stageSceneTiles(srcDir, destDir, maxLevelCap) {
  await fs.mkdir(destDir, { recursive: true });
  const manifestPath = path.join(srcDir, 'map-manifest.json');
  const rawManifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));

  if (!Number.isFinite(maxLevelCap)) {
    await fs.cp(srcDir, destDir, { recursive: true });
    return { manifest: rawManifest, filtered: false };
  }

  const metersPerWorldPx = Number(rawManifest.metersPerWorldPx);
  const nextManifest = {
    ...rawManifest,
    baseLayer: capManifestLayer(rawManifest.baseLayer, maxLevelCap, metersPerWorldPx),
    detailLayers: Array.isArray(rawManifest.detailLayers)
      ? rawManifest.detailLayers.map((layer) => capManifestLayer(layer, maxLevelCap, metersPerWorldPx))
      : [],
  };

  const layers = [nextManifest.baseLayer, ...nextManifest.detailLayers];
  let copiedTiles = 0;
  let skippedLevels = 0;

  for (const layer of layers) {
    const srcLayerDir = path.join(srcDir, layer.tilesBaseUrl);
    const dstLayerDir = path.join(destDir, layer.tilesBaseUrl);
    if (!existsSync(srcLayerDir)) continue;
    await fs.mkdir(dstLayerDir, { recursive: true });

    const levelEntries = await fs.readdir(srcLayerDir, { withFileTypes: true });
    for (const ent of levelEntries) {
      if (!ent.isDirectory()) continue;
      const lvl = Number(ent.name);
      if (Number.isInteger(lvl) && lvl > layer.maxLevel) {
        skippedLevels += 1;
        continue;
      }
      const srcLvlDir = path.join(srcLayerDir, ent.name);
      const dstLvlDir = path.join(dstLayerDir, ent.name);
      await fs.cp(srcLvlDir, dstLvlDir, { recursive: true });
      const files = await fs.readdir(srcLvlDir);
      copiedTiles += files.length;
    }
  }

  await fs.writeFile(path.join(destDir, 'map-manifest.json'), JSON.stringify(nextManifest), 'utf8');
  return { manifest: nextManifest, filtered: true, copiedTiles, skippedLevels };
}

function run(cmd, args, extraEnv = {}) {
  execFileSync(cmd, args, {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
}

const FILE_PROTOCOL_GUARD_SCRIPT = `
    <script>
      if (location.protocol === 'file:') {
        document.addEventListener('DOMContentLoaded', function () {
          var root = document.getElementById('root');
          if (!root) return;
          root.innerHTML =
            '<div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;background:#141923;color:#f3ead7;font-family:-apple-system,BlinkMacSystemFont,sans-serif;">' +
            '<div style="max-width:440px;padding:24px 28px;border:1px solid rgba(243,199,94,0.35);border-radius:14px;background:rgba(24,31,45,0.94);line-height:1.7;">' +
            '<h2 style="margin:0 0 12px;font-size:18px;color:#f3c75e;">请通过本地服务打开游戏</h2>' +
            '<p style="margin:0 0 12px;font-size:14px;color:#d6dce8;">现代浏览器禁止直接通过 <code>file://</code> 协议加载模块化脚本与地图瓦片。</p>' +
            '<p style="margin:0;font-size:14px;color:#f3ead7;">Mac 请双击目录内的 <b>play-mac.command</b>；Windows 请双击 <b>play-windows.bat</b>；或直接部署到任意静态 Web 服务器访问。</p>' +
            '</div></div>';
        });
      }
    </script>`;

const MAC_LAUNCHER = `#!/bin/bash
cd "$(dirname "$0")"
PORT=4180
while lsof -iTCP:$PORT -sTCP:LISTEN >/dev/null 2>&1; do
  PORT=$((PORT + 1))
done
echo "正在启动云端飞翼本地服务：http://127.0.0.1:$PORT"
echo "关闭此窗口即可停止服务。"
(sleep 1 && open "http://127.0.0.1:$PORT/") &
exec python3 -m http.server "$PORT" --bind 127.0.0.1
`;

const WIN_LAUNCHER = `@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PORT=4180
echo 正在启动云端飞翼本地服务：http://127.0.0.1:%PORT%
echo 关闭此窗口即可停止服务。
start "" "http://127.0.0.1:%PORT%/"
where py >nul 2>&1 && (py -3 -m http.server %PORT% --bind 127.0.0.1 & goto :eof)
where python >nul 2>&1 && (python -m http.server %PORT% --bind 127.0.0.1 & goto :eof)
where npx >nul 2>&1 && (npx --yes serve -l %PORT% . & goto :eof)
echo 未检测到 Python 或 Node.js，请安装任一运行环境或部署到静态服务器打开 index.html。
pause
`;

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const isCompactProfile = opts.profile === 'mobile' || opts.profile === 'toy';
  const outRel =
    opts.out ??
    (opts.profile === 'toy' ? 'release/cloud-wings-toy.zip' : `release/sky-beijing-${opts.profile}.zip`);
  const zipPath = path.resolve(PROJECT_ROOT, outRel);
  const stageDir = path.resolve(PROJECT_ROOT, `.asset-cache/release-stage-${opts.profile}`);
  const defaultDistTilesDir = path.resolve(PROJECT_ROOT, 'dist-tiles', opts.scene);
  const hasExistingDistTiles = existsSync(path.join(defaultDistTilesDir, 'map-manifest.json'));
  const compactCanFilterDistTiles =
    isCompactProfile && !opts.rebuildTiles && hasExistingDistTiles;

  const tilesOutRoot =
    opts.profile === 'full' || compactCanFilterDistTiles
      ? 'dist-tiles'
      : `.asset-cache/dist-tiles-${opts.profile}`;
  const tilesSrcDir = path.resolve(PROJECT_ROOT, tilesOutRoot, opts.scene);
  const maxTileLevelCap = isCompactProfile ? 14 : Number.POSITIVE_INFINITY;

  console.log(
    `[pack:zip] profile=${opts.profile} scene=${opts.scene} launchers=${opts.launchers} tileMode=${
      compactCanFilterDistTiles ? 'filter-dist-tiles(<=L14)' : `build(${tilesOutRoot})`
    } -> ${outRel}`
  );

  if (opts.dryRun) {
    console.log('[pack:zip:dry-run] Skipping media build, vite build, tile staging, and zip creation.');
    return;
  }

  // 1. Ensure compressed media + map tiles are up to date (incremental)
  if (isCompactProfile) {
    run('pnpm', ['assets:images']);
    run('node', ['scripts/build-audio.mjs', '--profile', 'mobile']);
    if (!compactCanFilterDistTiles) {
      run('node', [
        'scripts/build-map-tiles.mjs',
        '--scene',
        opts.scene,
        '--profile',
        'mobile',
        '--out',
        tilesOutRoot,
      ]);
    }
  } else {
    run('pnpm', ['assets:build']);
    const mapArgs = ['scripts/build-map-tiles.mjs', '--scene', opts.scene, '--out', tilesOutRoot];
    if (opts.profile === 'light') {
      mapArgs.push('--max-detail-level', '14', '--quality', '72');
    }
    run('node', mapArgs);
  }

  // 2. Clean staging dir & build relative-path static site directly into stageDir
  await fs.rm(stageDir, { recursive: true, force: true });
  await fs.mkdir(stageDir, { recursive: true });

  const viteEnv = {
    VITE_BASE_PATH: './',
    VITE_TILES_BASE_URL: `./scenes/${opts.scene}`,
  };
  if (opts.profile === 'toy') {
    viteEnv.VITE_PLATFORM = 'bilibili-toy';
  }

  run(
    'pnpm',
    ['exec', 'vite', 'build', '--outDir', stageDir, '--emptyOutDir'],
    viteEnv
  );

  // 3. Copy self-contained tiles into stageDir/scenes/<scene> (filtering >L14 & rewriting manifest for mobile)
  const stagedScenesDir = path.join(stageDir, 'scenes', opts.scene);
  const stagedTiles = await stageSceneTiles(tilesSrcDir, stagedScenesDir, maxTileLevelCap);
  if (stagedTiles.filtered) {
    const baseMax = stagedTiles.manifest.baseLayer?.maxLevel;
    const detailMax = stagedTiles.manifest.detailLayers?.[0]?.maxLevel ?? 'none';
    console.log(
      `[pack:zip] staged filtered tiles: copied=${stagedTiles.copiedTiles} skippedLevelDirs=${stagedTiles.skippedLevels} manifestMaxL=(coarse:${baseMax}, detail:${detailMax})`
    );
  }

  // 4. Inject file:// notice into staged index.html & write optional desktop launchers
  if (opts.launchers) {
    const indexPath = path.join(stageDir, 'index.html');
    const html = await fs.readFile(indexPath, 'utf8');
    const patched = html.replace('</head>', `${FILE_PROTOCOL_GUARD_SCRIPT}\n  </head>`);
    await fs.writeFile(indexPath, patched, 'utf8');

    const macPath = path.join(stageDir, 'play-mac.command');
    await fs.writeFile(macPath, MAC_LAUNCHER, 'utf8');
    await fs.chmod(macPath, 0o755);

    const winPath = path.join(stageDir, 'play-windows.bat');
    await fs.writeFile(winPath, WIN_LAUNCHER.replace(/\n/g, '\r\n'), 'utf8');
  }

  // 5. Create zip (store already-compressed .webp/.m4a without wasting CPU, deflate text/JS/CSS)
  await fs.mkdir(path.dirname(zipPath), { recursive: true });
  if (existsSync(zipPath)) await fs.rm(zipPath, { force: true });

  execFileSync('zip', ['-r', '-q', '-n', '.webp:.m4a', zipPath, '.', '-x', '*.DS_Store', '*/.DS_Store'], {
    cwd: stageDir,
    stdio: 'inherit',
  });

  const stat = await fs.stat(zipPath);
  const mb = (stat.size / (1024 * 1024)).toFixed(2);
  console.log(`[pack:zip] done: ${zipPath} (${mb} MB)`);

  // Clean staging dir to avoid lingering duplicate disk usage
  await fs.rm(stageDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
