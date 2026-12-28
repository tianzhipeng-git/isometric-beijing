# Sky Beijing · 京城飞翼（Agent 开发接手指南）

基于父级 2.5D 大北京 DZI 地图的独立 60fps 飞行动作小游戏（React 19 + TypeScript + Vite 8 + Canvas 2D）。本文档面向后续 Coding Agent，用于快速定位架构、修改点、验证门禁与资源/排障流程。玩法与数值细节见 [DESIGN.md](DESIGN.md) 与 `docs/`。

---

## 1. 依赖边界与运行环境

- **严格单向依赖**：只消费父级最终发布的地图产物 `../../public/scenes/<sceneId>/`（`scene.json`、`published.json`、`art.dzi`、`art_files/`），不引用父级任何源码。
- **开发/预览瓦片代理**（[vite.config.ts](vite.config.ts)）：`/scenes/` 请求优先读本目录 `dist-tiles/`，缺失时回退到 `../../public/scenes/`；`/dist-tiles/` 仅读 `dist-tiles/`。
- **发布环境变量**：
  - `VITE_BASE_PATH`：静态资源前缀（默认 `/`；自包含 zip 或子路径部署用 `./`）。
  - `VITE_TILES_BASE_URL`：地图瓦片根路径（默认 `/scenes/beijing-coarse-v2`）。
- **包管理器**：`pnpm`（在 `games/sky-beijing/` 下执行所有命令）。

---

## 2. 常用命令与验证门禁

| 命令 | 用途 | 什么时候跑 |
| --- | --- | --- |
| `pnpm dev` | 启动开发服（`http://127.0.0.1:5174`） | 本地联调 / DevTools 真机验证 |
| `pnpm typecheck` | `tsc --noEmit` 严格类型检查 | 每次改动后 |
| `pnpm test` | 运行 Vitest 全量单测与不变量/Fuzz 测试（27 个测试文件） | 每次改动后 |
| `pnpm build` | `tsc -b && vite build` 生产构建 | 提交/发版前 |
| `pnpm ui:audit` | 无头 Chrome 桌面 + 移动横屏多视口布局与交互门禁（`scripts/ui-layout-audit.mjs`） | 改动 HUD、弹窗、触控或样式后 |
| `pnpm balance:report` | 输出经济与数值平衡报告（`scripts/balance-report.ts`） | 改动数值/经济公式后 |
| `pnpm assets:build` | 增量压缩 `assets-src/` → `public/assets/`（`assets:images` + `assets:audio`） | 新增/替换图音母版后 |
| `pnpm assets:map` | 从父级地图生成优化 WebP 瓦片 + `map-manifest.json` 到 `dist-tiles/`（移动端用 `assets:map:mobile`） | 父级地图更新或发包前 |
| `pnpm pack:zip` | 打包自包含可运行 zip 到 `release/`（移动端用 `pack:mobile`） | 交付/上线打包 |

---

## 3. 架构总览与修改定位

### 目录结构

```text
src/
├── App.tsx                 # React 顶层容器：挂载 GameController、管理弹窗开关与竖屏暂停
├── types/                  # 领域类型定义（由 src/types.ts 统一导出）
├── engine/                 # 地图瓦片、DZI 清单、相机、地理定位、画风着色器、移动端档位
├── game/                   # 主循环控制器、物理、输入、存档、调试句柄与各模式状态机
│   ├── modes/              # 5 个游戏模式的 Session 实现与统一注册表
│   ├── expedition/         # 模式 2（摸金撤离）子系统：背包、战斗、AI 对手、撤离、契约
│   ├── courier/            # 模式 4（京城专送）子系统：分格货箱、载重/温控物理、派单
│   └── skills/             # 机型主动技能注册表
├── data/                   # 静态配置表（机型、皮肤、地标、水域、遗物、战利品、货物等）
├── balance/                # 统一经济、属性解算（statResolver）、进度与模拟测试
├── art/                    # Canvas 2D 实体/特效/天气/地形/皮肤烘焙渲染器
├── audio/                  # Web Audio 引擎（核心/模式 SFX 懒加载 + 2 首 BGM LRU）
├── ui/                     # HUD、雷达、触控摇杆、懒加载弹窗（AppModals.tsx）
└── styles/                 # 按模块拆分的 CSS（含 mobile-landscape.css / touch-controls.css）
```

### 按需求快速找文件

| 改动目标 | 核心文件 |
| --- | --- |
| 主循环、快照推送、生命周期（含切后台暂停） | `src/game/gameController.ts`、`src/game/controllerRuntime.ts`、`src/game/hudBuilder.ts` |
| 飞行物理、5 种气动模型、5 层高度与俯冲 | `src/game/physics.ts`、`src/game/flightModels.ts`、`src/game/flightPrecision.ts` |
| 键鼠 / 指针转向 / 移动端摇杆与左右舵输入 | `src/game/inputManager.ts`、`src/ui/VirtualJoystick.tsx`、`src/ui/HudTouchControls.tsx` |
| 新增或修改游戏模式（`express` / `expedition` / `courier` / `free-flight` / `skywriting`） | `src/game/modes/registry.ts` + 对应 `src/game/modes/*Session.ts` |
| 机型 / 皮肤 / 主动技能 | `src/data/aircraft.ts`、`src/data/skins.ts`、`src/game/skills/registry.ts`、`src/art/skinBaker.ts` |
| 数值、经济、升级属性解算 | `src/balance/{anchors,statResolver,progression,modeContracts}.ts`、`src/game/economyBridge.ts` |
| 地图瓦片加载、精区清单、画风后处理、移动端降载 | `src/engine/{dzi,mapManifest,tileCache,mapRenderer,mapPostProcessor,mobileProfile}.ts` |
| 存档结构与迁移（`localStorage` key：`sky_beijing_progress_v2`） | `src/game/storage.ts`、`src/game/expeditionStash.ts`、`src/game/courierCareer.ts` |
| 弹窗入口与按需分包 | `src/ui/AppModals.tsx`（14 个非首屏弹窗 `React.lazy`）、`vite.config.ts`（`manualChunks`） |

---

## 4. 排障、调试句柄与开发后门（Dev-Only）

生产构建会通过 `import.meta.env.DEV` 自动裁剪以下能力：

- **错误黑匣子日志**：前端捕获 `window.error`、`unhandledrejection`、主循环异常与音频异常，附带状态快照和事件轨迹 `POST /__dev/error` 追加到 `.dev-errors.jsonl`。人工反馈报错时直接读取 `.dev-errors.jsonl` 末尾定位。
- **实时调试句柄 `window.__GAME_DEBUG__`**（[src/game/devDiagnostics.ts](src/game/devDiagnostics.ts)）：
  - 检查：`getState()`、`getBreadcrumbs()`、`getErrors()`、`stepFrames(n, dt)`
  - 快捷操作：模式专属 `expedition` / `courier` 调试方法、自动驾驶（`devAutopilot.ts`）
  - 开发后门 `window.__GAME_DEBUG__.dev`（[src/game/devBackdoor.ts](src/game/devBackdoor.ts)）：一键解锁全机型/皮肤、满级改装、全成就、全珍宝馆、满级摸金藏身处、回满血/气/技能、重置存档（也可在开发模式设置面板中点击触发）。
- **早失败门禁**：物理与相机更新在 dev 模式下检查 `NaN` / `Infinity`；全模式不变量由 `src/game/invariants.test.ts` 与 `src/game/courier/courierInvariants.test.ts` 守住。

---

## 5. 接手开发注意事项

1. **统一坐标系**：所有仿真、实体与相机坐标均使用**粗层像素空间**（`17408 × 17408`，`1 px = 12.5 m`，`80 px = 1 km`），切勿混用精层像素。
2. **文件大小红线**：单文件严禁超过 600 行。`src/game/storage.ts`、`src/game/devDiagnostics.ts`、`src/App.tsx` 等已接近上限，扩展功能时优先拆分子模块。
3. **素材管线规范**：原始无损 PNG / MP3 只放 `assets-src/`，通过 `pnpm assets:images` / `pnpm assets:audio` 生成 `public/assets/` 下的 `.webp` / `.m4a`，不要手改 `public/assets/`。
4. **Canvas 跨域与内存预算**：外挂瓦片 CDN 必须带 `Access-Control-Allow-Origin`（明信片 `toDataURL` 和天书录屏依赖非污染 Canvas）；BGM 仅缓存 2 首 LRU，模式 SFX 需通过 `preloadModeSfx(mode)` 懒加载。
5. **UI 与文案克制**：遵循仓库根目录 [AGENTS.md](../../AGENTS.md) 规范——不堆砌宣传语/冗余副标题、卡片信息不超过两层、中文 UI 不强拼英文后缀、技能/道具图标使用图形资源而非单字方块。

---

## 6. 专题文档索引

- [DESIGN.md](DESIGN.md)：核心玩法、键位、高度层与模式契约总览
- [docs/assets-pipeline.md](docs/assets-pipeline.md)：图/音/瓦片加工脚本、多精层 `map-manifest.json` 协议与发布配置
- [docs/economy-balance-system.md](docs/economy-balance-system.md)：双/多货币经济与数值平衡框架
- [docs/mobile-adaptation.md](docs/mobile-adaptation.md)：移动端横屏适配、触控与渲染档位说明
- [docs/mode-expedition-extraction-design.md](docs/mode-expedition-extraction-design.md)：模式 2（全境寻珍·摸金撤离）设计文档
- [docs/mode-courier-design.md](docs/mode-courier-design.md)：模式 4（京城专送）设计文档
- [docs/mode-skywriting-studio.md](docs/mode-skywriting-studio.md)：天书绘空（Skywriting）模式设计文档
- [docs/todo.md](docs/todo.md)：待办玩法想法与已知待修问题清单

---

# 关于图片素材和声音素材加工

前者你可以使用你内置的nano banana生图工具(它现在能生成各种透明的，还有深度图/法线之类的, 还能把一个图完整地拆分成多个图层，反正各种东西都特别强);  


声音素材我不知道下面这个火山音频能不能派上用场
```
 curl https://ark.cn-beijing.volces.com/api/v3/contents/generations \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ARK_API_KEY" \
  -d '{
    "model": "doubao-seed-audio-1-5-261128",
    "content": [
      {
        "type": "text",
        "text": "音频以悠长线条合成器开始，电子鼓组进入，合成器铃类乐器点缀，整体营造舒缓优雅的音乐氛围。广告播音员（二十五岁左右年轻女子，声音优雅甜美，普通话，吐字清晰）语速慢、平缓、柔和且富有吸引力地说道：[2.7s:5.7s]“美丽的旅程，值得一个璀璨的开始。”广告播音员继续以专业、舒缓、有说服力的语调介绍产品，音量增大，语速稍有加快：[6.6s:18.9s]“Pocara 面霜，专为年轻肌肤定制的第一瓶高端养护。深海精粹与智能水润科技交融，瞬间渗透，24 小时超强锁水，让肌肤如晨露般透亮饱满。”句首伴随一声水流音效，随后出现两声短暂、轻微的水滴撞击声，紧接着出现一阵气泡声。广告播音员用清晰柔美但坚定的声音念出品牌名称和广告语：[22.1s:24.3s]“Pocara，开启你的高光时刻。”结尾响起一段空灵的风铃质感合成器音效。"
      }
    ],
    "output_format": "wav",
    "audio_config": {
      "sample_rate": 44100,
      "speech_rate": 0,
      "loudness_rate": 0,
      "pitch_rate": 0
    },
    "include": [
      "subtitles.srt",
      "subtitles.jsonl"
    ],
    "watermark": true
  }'
```
