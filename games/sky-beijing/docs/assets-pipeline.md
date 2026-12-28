# Sky Beijing 资源加工管线与静态发布说明

面向后续 Coding Agent 的速查文档。

## 1. 依赖边界与目录结构

子项目严格只读取父级最终发布产物 `../../public/scenes/<sceneId>/`（`scene.json`、`published.json`、`art.dzi`、`art_files/`），不依赖父级任何源码。

```text
games/sky-beijing/
├── assets-src/              # 游戏自有图/音无损母版（不打进 dist）
│   ├── icons/{courier,loot,relics,skills}/*.png
│   ├── sprites/{*.png,skins/*.png}
│   └── audio/{bgm-*,sfx-*}.mp3
├── public/assets/           # 管线生成的运行时压缩产物（全 .webp + .m4a）
├── dist/                    # Vite 构建产物（不含地图瓦片）
├── dist-tiles/<sceneId>/    # 地图瓦片 CDN 发布目录（已 gitignore）
├── release/                 # 一键打包生成的自包含 zip（已 gitignore）
├── .asset-cache/            # 各管线增量缓存（已 gitignore）
└── scripts/
    ├── build-images.mjs     # PNG -> WebP 增量压缩（默认仅告警孤儿，--prune 才清理）
    ├── build-audio.mjs      # MP3 -> AAC .m4a 增量转码 + 响度归一化
    ├── build-map-tiles.mjs  # 父级 DZI -> 优化 WebP + map-manifest.json
    └── pack-release-zip.mjs # 输出可分发/可静态托管的自包含 zip
```

## 2. 常用命令

全部在 `games/sky-beijing/` 下执行：

| 命令 | 作用 | 关键参数 / 规则 |
| --- | --- | --- |
| `pnpm assets:images` | `assets-src` PNG → `public/assets` WebP | 依赖 `cwebp`（回退 `vips`）；icons 128×128 `q=82`，普通 sprites 封顶 256×256 `q=85`，多层皮肤部件 `sprites/skins/armillary-roc/*.png` 封顶 512×512 `q=88`；默认仅对孤儿告警，传 `--prune` 才删除 |
| `pnpm assets:audio` | `assets-src/audio` → `public/assets/audio` `.m4a` | 依赖 `ffmpeg`；BGM 80k 立体声 + `loudnorm`，SFX 64k 单声道，`+faststart` |
| `pnpm assets:build` | 顺序执行 `assets:images` + `assets:audio` | sha256 增量缓存（`.asset-cache/{images,audio}.json`） |
| `pnpm assets:map` | 父级 `art_files` → `dist-tiles/<scene>/` | 依赖 `vips`；`--scene` `--quality 76` `--max-detail-level 15` `--min-level 8` `--out dist-tiles` |
| `pnpm pack:zip` | 输出自包含可运行 zip 到 `release/` | `--preset full\|light`（`light` 为精层 L14 + Q72）、`--no-launchers`、`--out <path>` |

### 新增或更新资源流程（单源原则）
- **严禁直接往 `public/assets/` 写入无母版产物**：`assets-src/` 是唯一真实来源（Single Source of Truth）。新增图标、精灵、皮肤或多层 2.5D 部件（如 `assets-src/sprites/skins/armillary-roc/*.png`）时，必须先将无损 `.png` 母版放入 `assets-src/` → 跑 `pnpm assets:images` 生成 `.webp` → 在 `src/` 注册路径。`src/art/assetIntegrity.test.ts` 会在 `pnpm test` 中强制校验双端齐备。
- **新增 BGM/SFX**：把原始音频放进 `assets-src/audio/` → 跑 `pnpm assets:audio` → 在 `src/audio/soundEngine.ts` 或 `bgmPlayer.ts` 注册 `.m4a`（区分核心 SFX 与模式 SFX）。
- **父级地图更新或新增 `detailRegions[]`**：直接重跑 `pnpm assets:map`，引擎通过 `map-manifest.json` 自动识别新版本与任意数量精区，无需改引擎代码。

## 3. 地图瓦片与多精层协议

- **裁剪与重编码**（`scripts/build-map-tiles.mjs`）：跳过 `L0~L7`、`guided_files`、`reference_files`；用 `vips stats` 剔除全透明精层瓦片（`alpha_max === 0`）和均匀 `#14181B` 粗层背景瓦片，并以 `vips webpsave --Q <q> --effort 6 --strip` 输出到 `<version>/<layerId>/<level>/<col>_<row>.webp`。
- **清单格式**（`map-manifest.json`, `schemaVersion: 1`）：包含 `baseLayer`、`detailLayers[]` 与每层级 base64 存在位图 `presence`（`cols * rows` bitset，`1` 存在 / `0` 已裁剪）。
- **引擎关键文件**：
  - `src/engine/mapManifest.ts`：`encodePresenceBitset` / `decodePresenceBitset` / `isTilePresent` / `fetchMapManifest`（CORS；404 时静默回退内置默认图层）。
  - `src/engine/dzi.ts`：`getDefaultTilesBaseUrl()`（读取 `VITE_TILES_BASE_URL`，默认 `/scenes/beijing-coarse-v2`）、`TileBudgetProfile`（内置 `DESKTOP_TILE_BUDGET` 与面向未来移动端的 `MOBILE_TILE_BUDGET`）。
  - `src/engine/tileCache.ts`：请求前 O(1) 判空跳过已裁剪瓦片；`fetch(..., { mode: 'cors' })`；支持 `setBudgetProfile()`、自定义 `TileImageLoader`（预留未来 Range 单包扩展点）和 `isOverviewReady()`。
  - `src/engine/mapRenderer.ts`：渲染全部与视口相交的 `detailLayers[]`，提供 `loadManifest()` / `isOverviewReady()` / `setBudgetProfile()`。

## 4. 运行期打包与发布环境变量

- **环境变量**：
  - `VITE_BASE_PATH`：静态资源前缀（默认 `/`；子路径托管或自包含 zip 用 `./`）。
  - `VITE_TILES_BASE_URL`：地图瓦片目录根地址（默认 `/scenes/beijing-coarse-v2`；外挂 CDN 填 `https://cdn.example.com/beijing-coarse-v2`，同源 zip 填 `./scenes/beijing-coarse-v2`）。
- **本地开发与预览**（`vite.config.ts`）：`/scenes/` 代理优先读取 `dist-tiles/`，缺失时回退父级 `../../public/scenes/`。
- **性能与内存约束**：
  - `src/ui/AppModals.tsx` 使用 `React.lazy` 拆分 14 个非首屏弹窗；`vite.config.ts` 将 `react`/`react-dom`/`scheduler`/`lucide-react` 拆入 `vendor`。
  - `src/audio/bgmPlayer.ts` 限制最多驻留 2 首已解码 `AudioBuffer`（LRU）；`src/audio/soundEngine.ts` 首帧仅加载核心 SFX + 当前天气 BGM，模式 SFX 在 `startRun()` 调 `preloadModeSfx(mode)` 懒加载。
  - `src/game/controllerRuntime.ts` 绑定 `visibilitychange` / `pagehide` 自动暂停并挂起/恢复音频；定位权限仅在用户点击后触发；顶层包裹 `src/ui/ErrorBoundary.tsx`。
- **CDN 托管要求**：若瓦片与站点跨域，CDN 必须返回 `Access-Control-Allow-Origin` 头（明信片 `toDataURL` 和天书录屏依赖非污染 Canvas）；带 `<version>/` 前缀的瓦片可设 `Cache-Control: public, max-age=31536000, immutable`，`map-manifest.json` 设短缓存。
