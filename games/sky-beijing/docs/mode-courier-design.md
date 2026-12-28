# SKY BEIJING · 京城专送 (`courier`) 设计与实现蓝图

Mode 4：**京城专送**（`mode: 'courier'`），与现有 `express`（京城急递）、`expedition`（全境寻珍）、`free-flight`（自由巡游）并列共存。

核心闭环：**班前整备与装备规划 → 实时接单与顺路排线 → 低空取件装仓 → 飞行载重与高度控温/防震护航 → 低空交付结算 → 骑手生涯与装备升级**。

---

## 1. 核心系统与数值公式

### 1.1 五类货物特性与高度/气象/物理耦合 (`CargoTrait`)

所有货物均具备 2D 占地尺寸（`gridW × gridH`）、重量（`weightKg`）、基础运价（`baseFee`）、SLA 时限（`slaSec`）及品相（`condition01`，初始 `1.00`）。取件后进入货箱并实时模拟品相：

| 特性 `CargoTrait` | 标签 | 主题色 | 实时品相演化公式（每秒） | 高度 / 气象 / 飞行耦合 | 专格防护（满覆盖 / ≥50%覆盖） |
|---|---|---|---|---|---|
| `hot` | 热食 | `#FF7A38` | `decay = 0.0155 * altMult * weatherMult * slotMult * rigMult` | `ultra_low: 0.60×`, `low: 0.75×`, `mid: 1.00×`, `high: 2.20×`, `stratosphere: 3.20×`；`snow: 1.45×`, `storm: 1.25×`；**热气流 `inThermal` 回温 `+0.06/s`** | **保温格 `insulated`**：`×0.42` / `×0.68` |
| `cold` | 冷链 | `#38C8FF` | `decay = 0.0150 * altMult * weatherMult * slotMult * rigMult` | `ultra_low: 1.80×`, `low: 1.45×`, `mid: 1.00×`, `high: 0.45×`；`noon/dawn: 1.25×`；**平流层 `stratosphere` 回冷 `+0.05/s`，`snow` 回冷 `+0.03/s`，掠水 `skimmingWater` 回冷 `+0.04/s`** | **保温格 `insulated`**：`×0.42` / `×0.68` |
| `fragile` | 易碎 | `#C985FF` | 平稳飞行 `0/s`；高过载 `gForce > 2.6` 时 `-0.065 * (gForce - 2.6) * shockMult`；暴风/强侧风 `-0.08/s * shockMult`；**高空俯冲冲击 `-0.28 * shockMult`**；**机身受击 `-0.32 * shockMult`** | 平缓压弯与柔和低空交付可保持 `100%` 完好；`red-biplane` 天生湍流冲击 `-30%` | **防震格 `padded`**：`×0.45` / `×0.70` |
| `heavy` | 重件 | `#F5B82E` | 常态 `0/s`；机身受击 `-0.15` | 占位 `2×2` 或 `2×3`、重 `12–22 kg`，显著拖慢爬升与转向；鼓励顺风走廊与重型机型 | 无特殊专格需求（自动装仓优先占通用格） |
| `urgent` | 加急 | `#FF4655` | 常态 `0/s`；超时扣星与大幅折价 | `1×1` 或 `1×2`，紧迫 SLA（`38–65s`），提前交付小费 `1.50×`；鼓励平流层俯冲与高速机型 | 无特殊专格需求（自动装仓优先占通用格） |

> **品相预警**：任意在途货物 `condition01 < 0.30` 或 `slaRemainingSec < 12` 时，HUD 显示定向操作提示（`↓低空保温` / `↑高空保冷` / `稳飞防震` / `加急冲刺`）并触发 `courier_warn`（每单限一次）。

### 1.2 载重飞行物理耦合（零侵入扩展 `statusEffects.ts`）

定义载重比 `loadRatio = clamp(carriedWeightKg / effectiveMaxWeightKg, 0, 1.35)`，装备「载重涡轮 `heavy_thruster`」提供拖累减免 `dragMitigation`（Lv.1 `0.30` / Lv.2 `0.55` / Lv.3 `0.80`）：

- **轻载 (`loadRatio <= 0.40`)**：无惩罚（`0%`）。
- **正常重载 (`0.40 < loadRatio <= 1.00`)**：令 `t = (loadRatio - 0.40) / 0.60`，乘以 `(1 - dragMitigation)`：
  - 巡航速度 `speed_mult`：`0` → `-0.16`
  - 转向敏捷 `turn_mult`：`0` → `-0.22`
  - 爬升速率 `climb_mult`：`0` → `-0.34`（仅作用于正爬升 `climbAxis > 0`，俯冲不受拖累）
  - 喷射耗能 `boost_drain_mult`：`0` → `+0.35`
- **超载 (`1.00 < loadRatio <= 1.25`，硬上限 `1.25×` 拒绝继续接取超重单)**：
  - `speed_mult` 最高 `-0.26`，`turn_mult` `-0.34`，`climb_mult` `-0.52`，`boost_drain_mult` `+0.60`。
- **重载俯冲动量**：当 `loadRatio >= 0.50` 且处于 `DIVE_SURGE` 时，额外施加 `speed_mult: +0.12`。
- **风廊与热气流价值**：进入对齐风廊（`+35%..+56%` 速度）直接抵消重载阻力；进入热气流绕过重载慢爬并同时给热食回温。

### 1.3 2D 分区专业配送箱 (`CourierCargoPack`)

每个格子具有固定类型 `CargoSlotKind = 'standard' | 'insulated' | 'padded'`：
- **自动装仓策略**：取件或点击「智能理货」时，支持 90° 自动旋转。按优先级 `hot/cold -> insulated`，`fragile -> padded`，`heavy/urgent -> standard`（保留专格给后续特殊单）。
- **手动微调 (`[Tab]` 战术抽屉，0.22× 慢动作)**：点击在途货物选中 → 点击目标格移动或按旋转按钮切换 90° 朝向；也可「弃单」（清空占位与重量，扣除 `0.45★` 评星）。
- **专格覆盖率计算**：遍历货物占据的所有格子，计算匹配专格占比 `coverage01`：`>= 0.99` 享满额减免（热冷 `×0.42` / 易碎 `×0.45`），`>= 0.50` 享半额减免（`×0.68` / `×0.70`），`< 0.50` 无专格减免。

### 1.4 四机专送定位与主动技联动 (`AIRCRAFT_COURIER_SPECS`)

| 机型 | 专送定位 | 基础货箱 | 专格分布（保温 / 防震 / 通用） | 最大载重 | 主动技专送联动 |
|---|---|---|---|---:|---|
| `swallow-kite` 沙燕风筝 | 胡同轻骑 | `4×3` (12格) | 3 保温 / 3 防震 / 6 通用 | `28 kg` | **旋风速取**：激活期间取送半径 `+80%`，且瞬时完成取件/交付 |
| `red-biplane` 红星双翼 | 重货专运 | `6×4` (24格) | 4 保温 / 6 防震 / 14 通用 | `62 kg` | **铁翼护货**：激活期间易碎货完全免疫湍流、高过载与撞击 |
| `pigeon-jet` 京鸽喷气 | 加急特快 | `4×4` (16格) | 4 保温 / 2 防震 / 10 通用 | `38 kg` | **音爆冻结**：激活期间暂停所有在途单 SLA 倒计时与温控衰减 |
| `imperial-crane` 御风仙鹤 | 冷链长航 | `5×4` (20格) | 6 保温 / 4 防震 / 10 通用 | `46 kg` | **灵域稳态**：激活瞬间为所有在途热食/冷链恢复 `+18%` 品相并稳定易碎货 |

### 1.5 15 种京城特色货品 (`COURIER_CARGO_ITEMS`)

所有图标为 `256×256` 透明 PNG，位于 `public/assets/icons/courier/<id>.png`：

| ID | 名称 | 特性 | 尺寸 | 重量(kg) | 基础运价(¥) | SLA(s) | 常见取件地标 |
|---|---|---|---|---:|---:|---:|---|
| `roast-duck-box` | 全聚德片皮烤鸭 | `hot` | `2×1` | 4.5 | 320 | 68 | `tiananmen`, `forbidden-city`, `drum-tower` |
| `copper-hotpot` | 铜锅涮肉外送 | `hot` | `2×2` | 8.0 | 460 | 72 | `drum-tower`, `beihai-park`, `yonghe-temple` |
| `zhajiang-noodles` | 老北京炸酱面 | `hot` | `1×1` | 2.5 | 210 | 58 | `sanlitun`, `workers-stadium`, `temple-of-heaven` |
| `iced-milk-tea` | 冰镇茉莉奶白 | `cold` | `1×1` | 2.0 | 220 | 56 | `sanlitun`, `cbd-china-zun`, `zhongguancun` |
| `artisan-gelato` | 手工意式冰激凌 | `cold` | `2×1` | 3.5 | 340 | 54 | `chaoyang-park`, `wangjing-soho`, `798-art-zone` |
| `fresh-seafood-crate` | 冰鲜海产礼箱 | `cold` | `2×2` | 9.5 | 540 | 76 | `beijing-south-stn`, `capital-airport`, `tongzhou-canal` |
| `imperial-pastry` | 宫廷酥点礼盒 | `fragile` | `2×1` | 3.0 | 360 | 70 | `forbidden-city`, `beihai-park`, `summer-palace` |
| `798-ceramic-vase` | 798 手工陶艺瓶 | `fragile` | `1×2` | 4.0 | 440 | 78 | `798-art-zone`, `yuanmingyuan`, `olympic-tower` |
| `floral-bouquet` | 鲜花永生礼篮 | `fragile` | `2×2` | 5.0 | 490 | 72 | `sanlitun`, `cbd-china-zun`, `universal-beijing` |
| `server-blade-rack` | 中关村算力机箱 | `heavy` | `2×2` | 15.0 | 620 | 88 | `zhongguancun`, `wangjing-soho`, `cbd-china-zun` |
| `airport-freight-case` | 航空货运大箱 | `heavy` | `3×2` | 21.0 | 880 | 105 | `capital-airport`, `daxing-airport`, `beijing-west-stn` |
| `stage-audio-trunk` | 演出音响重箱 | `heavy` | `2×2` | 14.0 | 580 | 90 | `workers-stadium`, `birds-nest`, `shougang-park` |
| `medical-cold-pack` | 急救血浆专盒 | `urgent` | `1×1` | 2.5 | 520 | 44 | `yonghe-temple`, `cctv-tower`, `beijing-west-stn` |
| `cbd-legal-seal` | 金融加急密封件 | `urgent` | `1×1` | 1.5 | 460 | 40 | `cbd-china-zun`, `zhongguancun`, `tiananmen` |
| `passport-express` | 航空急件护照袋 | `urgent` | `1×2` | 2.0 | 580 | 48 | `beijing-south-stn`, `capital-airport`, `daxing-airport` |

### 1.6 动态派单台、顺路排线与补给站

- **派单池 (`CourierOrderBoard`)**：
  - 同时展示 `5` 张待接订单（每 `16s` 自动补齐/淘汰过期未接单；初始开局提供 `4` 张围绕起飞区的顺路单，确保玩家起飞即可快速开跑）。
  - 并发接单上限：基础 `4` 单，装配「顺路雷达 `smart_dispatch`」后可增至 `5 / 6 / 7` 单。
  - **顺路评分 (`corridorAlignment`)**：检测订单起终点是否顺向贴合 11 条 `WIND_CORRIDORS` 或与当前航向/已有航线夹角 `<= 35°`，最高分订单标为 `顺路推荐` 并绑定 `[G]` 一键快捷接单。
- **航点路线规划 (`CourierWaypoint[]`)**：
  - 每接 1 单自动追加 `pickup` 与 `dropoff` 两个航点。
  - 抽屉内支持手动上移/下移/置顶（严格校验同一订单 `pickup` 必须排在 `dropoff` 之前），以及一键 **「智能顺路排序」**（带前置依赖的最近邻 + SLA 紧迫权重 + 风廊顺向奖励）。
- **取件与交付判定**：
  - 高度条件：`altitude01 <= 0.34`（低空或穿巷贴地）。
  - 取件基础半径 `64px`、悬停/低通耗时 `0.85s`（`ultra_low` 下 `0.45s`）；交付基础半径 `68px`、耗时 `0.65s`（`ultra_low` 下瞬时完成）。
  - 取件前若货箱容量或 `1.25×` 重量上限不足，弹出清晰提示「货箱空间/载重不足，按 Tab 理货」。
- **中途补给站 (`COURIER_SUPPLY_DEPOTS`，5 处)**：
  - 内城/五环（全班次启用）：`drum-tower` 鼓楼中转站、`cbd-china-zun` 国贸中转站、`summer-palace` 颐和园中转站。
  - 远郊（仅 `storm_greater` 班次启用）：`capital-airport` 首都机场枢纽、`daxing-airport` 大兴枢纽。
  - 低空通过 `0.9s` 触发补给（单站冷却 `25s`，装备速挂绞盘减至 `17.5s`）：回满 `+40%` 气流、修复 `+1` 耐久、所有在途热食/冷链品相 `+25%`，并立即刷新 2 张附近高价顺路单。

### 1.7 结算公式、三档班次与骑手装备规划

- **单笔订单收入**：
  ```ts
  orderPayout = Math.round(baseFee * surgeMult * conditionMult * onTimeMult * chainMult);
  ```
  - `conditionMult`：`>=0.90 -> 1.35`（`+0.15★`），`>=0.70 -> 1.10`（`+0.05★`），`>=0.40 -> 0.85`（`-0.10★`），`<0.40 -> 0.50`（`-0.35★`）。
  - `onTimeMult`：剩余 SLA `>35%` -> `1.25`（`urgent` 为 `1.50`）；`0..35%` -> `1.00`；超时（宽限 `-30s` 内送达）-> `0.60`（`-0.45★`）；超时超过 `30s` 强制退单（`¥0`，`-0.60★`，重置连单）。
  - `chainMult`：`1 + min(chainCap, chain * 0.10)`，默认上限 `+0.45`（5 连单），顺路雷达可提至 `+0.60 / +0.70 / +0.80`。
- **三档班次 (`COURIER_SHIFTS`)**：

| ID | 名称 | 解锁条件 | 时长 | 目标单量 / 目标营收 | 区域范围 | 气象演变 | 基础倍率 / 高峰浪潮 |
|---|---|---|---:|---|---|---|---:|
| `morning_core` | 早高峰 · 内城快送 | 初始解锁 | `210s` | `5单` / `¥2,400` | `core` + `mid_ring` | `dawn → noon` | `1.0×` / 90s 起 `1.30×` |
| `noon_ring` | 午高峰 · 环城爆单 | 完成1次早高峰 或 生涯 `≥3.8★` | `240s` | `7单` / `¥4,800` | 五环及近郊 4 站 | `noon → sunset` | `1.30×` / 100s 起 `1.55×` |
| `storm_greater` | 暴雨夜班 · 全境专送 | 完成1次午高峰 或 生涯 `≥4.3★` | `270s` | `8单` / `¥8,500` | 全大北京 16 区 | `night → storm → snow` | `1.75×` / 120s 起 `2.10×` |

- **班次结算与星级奖金**：
  - 时间归零：若 `deliveredCount >= shift.targetOrders && shiftRating >= 3.0`，判定 `courier_shift_complete`（达标）；否则 `clock_expired`（未达标，仍结算已送订单收入）。
  - 提前结束：按 `70%` 结算已送订单收入，扣 `0.3★`，无装备磨损。
  - **坠毁事故惩罚**：机身损毁（`hull_destroyed`）时按 `70%` 结算已送订单收入、扣 `0.3★`，并按本班实际装配装备的当前等级研发费的 `15%`（十元取整）收取**装备维修费**（正常完赛/超时/提前收工零磨损；余额下限钳制 `>= ¥0` 防止负债）。
  - 星级奖金：达标且 `>= 4.8★` 额外 `+30%` 五星奖；`>= 4.3★` 额外 `+15%` 优质奖。
- **6 项永久研发装备 (`COURIER_RIGS`，每项 Lv.0→Lv.3；班前可装配 `2` 槽，骑手 Lv.2 起解锁 `3` 槽)**：

| ID | 名称 | 升级费用 (Lv.1 / Lv.2 / Lv.3) | 效果 |
|---|---|---|---|
| `cargo_expander` | 扩容货箱 | `¥600 / ¥1,600 / ¥3,200` | Lv.1 `+1列/+10kg`，Lv.2 `+1列+1行/+20kg`，Lv.3 `+2列+1行/+32kg` |
| `thermo_liner` | 双层保温胆 | `¥550 / ¥1,400 / ¥2,800` | 转化 `+2 / +4 / +6` 通用格为保温格，热冷衰减额外 `-10% / -18% / -26%` |
| `gyro_cradle` | 陀螺防震架 | `¥550 / ¥1,400 / ¥2,800` | 转化 `+2 / +4 / +6` 通用格为防震格，易碎冲击额外 `-12% / -22% / -32%` |
| `heavy_thruster` | 载重涡轮 | `¥650 / ¥1,650 / ¥3,300` | 载重对速度/爬升/耗能拖累减免 `-30% / -55% / -80%` |
| `smart_dispatch` | 顺路雷达 | `¥500 / ¥1,350 / ¥2,700` | 并发接单上限 `+1 / +2 / +3`，连单上限提至 `+60% / +70% / +80%` |
| `quick_winch` | 速挂绞盘 | `¥500 / ¥1,300 / ¥2,600` | 取送半径与捕获速度 `+25% / +45% / +65%`，补给站冷却 `-30%` |

- **持久化 (`PersistedProgress.courierProfile`)**：初始资金 `courierFunds: 600`，初始等级 `rankLevel: 1`（5 级：见习飞手 / 城区专送 / 环线调度 / 京城王牌 / 首席空运官，按 `completedShifts` 与 `totalDelivered` 晋级），初始 `careerRating: 5.0`，`unlockedShiftIds: ['morning_core']`。

---

## 2. 跨模块共享契约与引擎接入点

### 2.1 类型与引擎扩展点

- `src/types/courier.ts`（新建）：导出全部 Mode 4 类型及常量元数据 `CARGO_TRAIT_META`、`CARGO_SLOT_META`、`COURIER_RANK_META`。
- `src/types/core.ts`：
  - `GameMode = 'express' | 'expedition' | 'courier' | 'free-flight'`
  - `RunOutcome` 增加 `'courier_shift_complete'`
  - `SoundEventId` 增加 `'courier_accept' | 'courier_pickup' | 'courier_dropoff' | 'courier_depot' | 'courier_warn' | 'courier_shift_done'`
  - `VfxEventKind` 增加 `'courier_pickup_burst' | 'courier_dropoff_burst' | 'courier_depot_burst'`
- `src/game/statusEffects.ts`、`src/game/flightZones.ts`、`src/game/physics.ts`：
  - `StatusEffectKind` 增加 `'climb_mult' | 'boost_drain_mult'`；`AggregatedStatusEffects` 增加 `climbMult`（默认 `1`）与 `boostDrainMult`（默认 `1`）。
  - `stepContinuousAltitude` 在 `climbAxis > 0` 时对 `maxClimbRate` 乘以 `climbMult`；`stepFlightPhysics` 中喷射耗能乘以 `statusAgg.boostDrainMult`。
- `src/game/modes/types.ts`：
  - `ModeMarkerVisual` 与 `ModeMarker.radarKind` 增加 `'courier_pickup' | 'courier_dropoff' | 'courier_depot'`。
  - `ModeAction` 增加 `courier_toggle_drawer`、`courier_accept_order`、`courier_cancel_order`、`courier_reorder_waypoint`、`courier_auto_route`、`courier_move_parcel`、`courier_auto_pack`。
  - `ModeSession` 增加可选 `getCourierState?(playerCoord: WorldCoord): CourierHudState | null` 与 `getCourierSettlement?(): CourierShiftSettlement | null`。
  - `GameModeDefinition.iconKind` 增加 `'package'`。
- `src/game/gameController.ts`（严格控行 `<= 595`）：
  - `startRun(mode, aircraftId?, raidConfig?, courierConfig?)` 支持传入 `CourierLoadoutConfig`。
  - 新增 `upgradeCourierRig(rigId: CourierRigId): boolean` 与 `setCourierLoadout(config: CourierLoadoutConfig): void`（逻辑委托至 `controllerHelpers.ts` 与 `storage.ts`）。
  - `Tab` / `G` 在 `mode === 'courier'` 下分别映射 `courier_toggle_drawer` 与 `courier_accept_order`。
- `src/game/devDiagnostics.ts`：
  - `window.__GAME_DEBUG__.courier` 暴露：`acceptTopOrder()`、`completeNextWaypoint()`、`addFunds(amount)`、`triggerRushWave()`、`finishShift()`。
- `src/ui/BeijingRadar.tsx` ↔ `src/ui/FlightHud.tsx` 跨 worker 接口契约：
  - `BeijingRadarProps` 新增可选属性：`courierRoute?: readonly WorldCoord[];`（`render-dev` 实现绘制，`ui-dev` 传入 `snapshot.courier?.routePreviewCoords`）。
- **测试与不变量门禁**：
  - `src/game/courier/courier.test.ts`：单测覆盖 2D 分区装仓与旋转、专格覆盖率、热/冷/易碎高度物理耦合、载重物理、前置依赖路线排序、结算公式与装备升级持久化。
  - `src/game/courier/courierInvariants.test.ts`：Mode 4 全班次 × 全机型随机步进 Fuzz 门禁，校验坐标、品相 `[0,1]`、重量 `>=0`、网格不重叠、航点前置合法与 HUD 快照有限性。
  - `src/game/invariants.test.ts`：将 `'courier'` 纳入跨模式随机步进循环；`src/game/modes/modes.test.ts` 更新注册表断言覆盖 4 模式。

---

## 3. 并行文件所有权矩阵（零重叠 · 全文件 < 600 行）

> **执行节奏**：`assets-dev` 与 `sim-dev` 立即并行启动；`sim-dev` 优先落盘 **契约检查点**（`src/types/courier.ts`、`src/types.ts`、`src/types/core.ts`、`src/game/types.ts`、`src/game/modes/types.ts`、`src/data/courierCatalog.ts`）并在消息板通知 `@render-dev @ui-dev`，随后 4 名 worker 全并行推进。

| Worker | 独占新建文件 | 独占修改文件 | 行数预算 |
|---|---|---|---|
| **`sim-dev`** | `src/types/courier.ts`<br>`src/data/courierCatalog.ts`<br>`src/game/courier/cargoPack.ts`<br>`src/game/courier/orderBoard.ts`<br>`src/game/courier/cargoPhysics.ts`<br>`src/game/courierCareer.ts`<br>`src/game/modes/courierSession.ts`<br>`src/game/courier/courier.test.ts`<br>`src/game/courier/courierInvariants.test.ts` | `src/types.ts`, `src/types/core.ts`, `src/game/types.ts`, `src/game/modes/types.ts`, `src/game/modes/registry.ts`, `src/data/entities.ts`, `src/game/statusEffects.ts`, `src/game/flightZones.ts`, `src/game/physics.ts`, `src/game/storage.ts`, `src/game/worldDirector.ts`, `src/game/gameController.ts`, `src/game/controllerHelpers.ts`, `src/game/hudBuilder.ts`, `src/game/inputManager.ts`, `src/game/worldSpawner.ts`, `src/game/devDiagnostics.ts`, `src/game/modes/modes.test.ts`, `src/game/invariants.test.ts` | 每文件 `< 595` 行（`gameController.ts` ≤ 592，`physics.ts` ≤ 578） |
| **`render-dev`** | `src/art/courierRenderer.ts` | `src/art/imageSprites.ts`, `src/game/sceneRenderer.ts`, `src/game/sceneFxDispatch.ts`, `src/audio/sfxBank.ts`, `src/audio/soundEngine.ts`, `src/ui/BeijingRadar.tsx` | 不改 `src/art/vfx.ts`（通过 `sceneFxDispatch.ts` 组合现有 `spawnShockwave`/`spawnBurst`）；每文件 `< 500` 行 |
| **`ui-dev`** | `src/ui/CourierPrepModal.tsx`<br>`src/ui/CourierHud.tsx`<br>`src/ui/CourierTacticalDrawer.tsx`<br>`src/ui/CourierSummaryPanel.tsx`<br>`src/styles/courier-hud.css`<br>`src/styles/courier-modals.css` | `src/styles/title.css`, `src/ui/ModeHudSlot.tsx`, `src/ui/TitleOverlay.tsx`, `src/ui/FlightHud.tsx`, `src/ui/RunSummaryModal.tsx`, `src/App.tsx` | 每文件 `< 500` 行；严守 AGENTS.md UI 与文案克制规范 |
| **`assets-dev`** | `public/assets/icons/courier/*.png` (21 张)<br>`public/assets/sprites/pickup-hub.png`<br>`public/assets/sprites/dropoff-hub.png`<br>`public/assets/sprites/supply-depot.png`<br>`public/assets/audio/sfx-courier-*.mp3` (6 个) | 无（仅写入 `public/assets/`） | 图标统一 `256×256` RGBA 透明 PNG；场景精灵 `256×256` 透明 PNG；音频 `44.1kHz` MP3 |

---

## 4. 美术与音效资源清单 (`assets-dev`)

视觉风格与现有 `public/assets/icons/loot/` 和 `public/assets/sprites/` 保持一致：京韵像素精绘 / 暖金深漆轮廓 / 干净透明背景（RGBA，无背景色块、无文字水印）。

### 4.1 货物与装备图标（`public/assets/icons/courier/`，21 张，`256×256` 透明 PNG）

**15 张货物图标**：
1. `roast-duck-box.png` — 朱红鎏金外卖烤鸭保温盒，飘散微热气
2. `copper-hotpot.png` — 老北京景泰蓝铜锅外送保温套盒
3. `zhajiang-noodles.png` — 青花瓷碗配漆盒装老北京炸酱面
4. `iced-milk-tea.png` — 冰霜凝结的国风冷饮杯与冰袋提袋
5. `artisan-gelato.png` — 淡蓝冷链保温盒装双球手工冰激凌
6. `fresh-seafood-crate.png` — 低温干冰冷链泡沫海鲜保鲜箱
7. `imperial-pastry.png` — 宫廷八角雕花糕点礼盒，附易碎酒杯微标
8. `798-ceramic-vase.png` — 艺术彩绘青瓷花瓶配气柱缓震护套
9. `floral-bouquet.png` — 透明礼篮装鲜花花束，系金色缎带
10. `server-blade-rack.png` — 黑色工业航空铝重型算力服务器箱
11. `airport-freight-case.png` — 黄黑警示条大型航空集装货运木箱
12. `stage-audio-trunk.png` — 金属包角滚轮大型舞台音响航空箱
13. `medical-cold-pack.png` — 白红十字密封急救医疗冷链手提箱
14. `cbd-legal-seal.png` — 暗红火漆封印加急商务文件手提公文箱
15. `passport-express.png` — 鎏金飞翼徽章航空特快加急密封袋

**6 张骑手装备图标**：
16. `rig-cargo_expander.png` — 模块化折叠扩展航空金属货箱框架
17. `rig-thermo_liner.png` — 双层真空铜银温控保温内胆舱
18. `rig-gyro_cradle.png` — 三轴青玉陀螺仪弹簧防震托架
19. `rig-heavy_thruster.png` — 双喷口高推力载重涡轮助推器
20. `rig-smart_dispatch.png` — 碧玉雷达波纹智能顺路调度仪
21. `rig-quick_winch.png` — 金钢缆磁吸高速悬停取货绞盘

### 4.2 场景世界精灵（`public/assets/sprites/`，3 张，`256×256` 透明 PNG，俯视 2.5D）

1. `pickup-hub.png` — 琥珀金与青玉配色空中快递取件坪，带清晰取件光框与包裹平台
2. `dropoff-hub.png` — 翠绿与鎏金配色收件停机坪，带发光收货标靶纹样
3. `supply-depot.png` — 天青与暖金配色京城中转补给站，带温控冷热舱与维修平台

### 4.3 音效资源（`public/assets/audio/`，6 个短促 MP3）

1. `sfx-courier-accept.mp3` (~0.35s) — 清脆派单确认提示音（电子铃声 + 轻木鱼击点）
2. `sfx-courier-pickup.mp3` (~0.55s) — 机械绞盘锁扣吸合 + 上扬清脆五声音阶提示
3. `sfx-courier-dropoff.mp3` (~0.75s) — 收款金币脆响 + 温暖国风编钟和弦交付成功
4. `sfx-courier-depot.mp3` (~0.80s) — 气压充能嘶鸣 + 冰火温控复位清澈铃音
5. `sfx-courier-warn.mp3` (~0.45s) — 克制双脉冲品相/超时提醒音（不刺耳）
6. `sfx-courier-shift-done.mp3` (~1.60s) — 班次达标收工庆典短号角（五声羽调收束）

---

## 5. UI 与文案克制检查清单（交付验收红线）

- 首页模式网格改为 `2×2`（`title.css`），`京城专送` 卡片仅保留「图标 + 标题 + 生涯徽章」与一句核心描述（`接单取送、控温减震，规划容量与航线`）。
- 禁止空洞宣传副标题与无意义英文后缀（如禁止写 `COURIER SHIFT`、`HOT FOOD`、`RIG LOADOUT`）；仅保留标准仪表单位（`km/h`、`km`、`kg`、`s`、`¥`、`★`、`Lv.`）。
- 订单卡片、装备卡片、班次卡片均严格不超过两层信息，不出现 `·` 拼接的同义重复标签。
- 所有货物与装备必须渲染生成的 PNG 图标，禁止使用单汉字方块替代图标。
