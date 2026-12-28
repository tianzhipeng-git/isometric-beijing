# Cloud Wings 测试与验证体系

面向后续 Coding Agent 的验证门禁速查文档，用于在改动后快速选择合适的回归方式并防止同类问题复发。

## 1. 常用验证命令

全部在 `games/sky-beijing/` 下执行：

| 命令 | 作用 | 适用时机 |
| --- | --- | --- |
| `pnpm test` | 运行全量 27 个 Vitest 测试文件 | 合并前或大改动回归 |
| `pnpm exec vitest run <path>` | 定向运行单个/数个测试文件 | 日常开发快速迭代 |
| `pnpm typecheck` | `tsc --noEmit` 全量类型检查 | 任何 TS 改动后 |
| `pnpm ui:audit` | 无头浏览器 UI 布局与溢出审计（`scripts/ui-layout-audit.mjs`） | 修改 HUD、弹窗、移动端样式后 |
| `pnpm balance:report` | 输出全模式经济 VPM 与成长节奏审计报告（`scripts/balance-report.ts`） | 调整机型定价、掉落、奖励曲线后 |

---

## 2. 六层验证体系与文件索引

### 2.1 数值不变量与随机 Fuzz（防崩溃、防 NaN、防边界越界）

| 文件 | 覆盖范围 |
| --- | --- |
| `src/game/invariants.test.ts` | 8 机型 × 5 模式随机步进有限性（`NaN`/`Infinity`）与区间不变量；4 套定制飞行模型差异验证；探险模式全流程（搜箱、快换、悬赏、AI、撤离、HUD 快照）随机不变量 |
| `src/game/courier/courierInvariants.test.ts` | 快递模式载重、温控、易碎、时效与结算不变量 |
| `src/game/skywritingFuzz.test.ts` | 空中写字自动驾驶路径跟踪精度 Fuzz |
| `src/game/skywritingFramingFuzz.test.ts` | 空中写字画幅构图与世界边界裁限 Fuzz |
| `src/game/skywritingImportFuzz.test.ts` | SVG / 图像导入转笔画管线 Fuzz |

### 2.2 物理属性不变量（防积分耦合、防失速、防高刷畸变）

位于 `src/game/flightModels.test.ts` 的 `All-aircraft physics property invariants` 套件，对 **全部 8 架机型** 强制守住 3 条物理属性：

1. **帧率无关性（`dt-invariance`）**：同一初始条件、输入与逆风天气下，30Hz / 60Hz / 120Hz 模拟相同总时长后的空速、地速与位移偏差保持在容差内（6%~8%），拦截 `O(dt²)` 累加或每帧反写状态导致的帧率依赖。
2. **全天气无输入稳态下界（`no-stall`）**：8 机型 × 全部 6 种 `WEATHER_META` 天气顶风直飞 3 秒（120Hz），空速与正向地速均不低于巡航下界，防止逆风失速。
3. **扰动自恢复上界（`recovery`）**：强逆风 + 120Hz 下从低速横滑状态松开全部按键，2 秒内必须自动恢复至正常巡航速度。

### 2.3 经济与数值平衡验证（形式化 + 全矩阵 + 蒙特卡洛）

| 文件 | 覆盖范围 |
| --- | --- |
| `src/balance/balance.formal.test.ts` | 无套利、防短局刷钱、防自杀保险箱等经济漏洞形式化校验 |
| `src/balance/balance.matrix.test.ts` | 8 机型 × 4 升级档 × 4 模式 × 极限 Buff（256+ 组合）安全夹紧与机型定位保序 |
| `src/balance/balance.simulation.test.ts` | 5 类玩家画像 0~15h 确定性蒙特卡洛成长模拟（P10/P50/P90 节奏与防通胀） |

### 2.4 子系统行为与数据契约单测

- **飞行、技能与状态**：`src/game/flightModels.test.ts`、`src/game/game.test.ts`、`src/game/skills/aircraftSpecs.test.ts`、`src/game/statusEffects.test.ts`
- **模式玩法**：`src/game/modes/modes.test.ts`、`src/game/courier/courier.test.ts`、`src/game/skywriting.test.ts`、`src/game/economyIntegration.test.ts`
- **探险子系统**：`src/game/expedition/{cargoGrid,combat,expeditionPickups,metaProgression,simulation,worldSystems}.test.ts`
- **引擎、输入、音频与数据契约**：`src/engine/engine.test.ts`、`src/engine/__tests__/mobileProfile.test.ts`、`src/game/__tests__/inputManagerMobile.test.ts`、`src/audio/audio.test.ts`、`src/data/expeditionData.test.ts`

### 2.5 UI 布局自动化审计

- 入口：`scripts/ui-layout-audit.mjs` + `scripts/ui-audit-checks.mjs`（通过 `pnpm ui:audit` 运行）。
- 覆盖桌面与移动端横屏视口下的重叠、裁切、越界与按钮可点击区域检查。

### 2.6 Dev 运行时黑匣子与实时调试（仅 dev 模式生效，生产构建裁剪）

实现位于 `src/game/devDiagnostics.ts`：
- **错误黑匣子**：捕获 `window.error`、`unhandledrejection`、主循环异常与音频异常，附带状态快照和最近事件轨迹，通过 `POST /__dev/error` 追加至 `games/sky-beijing/.dev-errors.jsonl`（已 gitignore）。
- **早失败断言**：每帧后校验飞行/相机字段有限性，出现 `NaN`/`Infinity` 立即定位不扩散。
- **实时调试句柄**：挂载 `window.__GAME_DEBUG__`（提供 `getState()`、`getBreadcrumbs()`、`getErrors()`、`startRun()`、`switchAircraft()`、`setWeather()`、`teleport()`、`setVirtualInput()`、`stepFrames()` 等），配合 Chrome DevTools MCP 做真机冒烟与现场排障。

---

## 3. 新增验证的选型原则

为保持测试集精简、快速，新增验证应按问题性质归口到对应层，避免堆砌重复的窄用例：

| 改动 / Bug 类型 | 优先补充的验证层 |
| --- | --- |
| 物理积分、阻尼、风力、速度/转向手感异常 | `src/game/flightModels.test.ts` 全机型物理属性不变量（务必覆盖真实天气与多帧率 `dt`） |
| 新机型、新模式、新状态引入空值/`NaN`/越界风险 | `src/game/invariants.test.ts`（或对应模式 `*Invariants.test.ts`）随机 Fuzz 断言 |
| 经济数值、定价、掉落、奖励曲线改动 | `src/balance/balance.{formal,matrix,simulation}.test.ts` + `pnpm balance:report` |
| 单个技能/规则/状态机逻辑 | 对应模块 `*.test.ts` 的最小行为单测 |
| 布局错位、移动端遮挡 | `pnpm ui:audit` + Chrome DevTools MCP 实机检查 |
