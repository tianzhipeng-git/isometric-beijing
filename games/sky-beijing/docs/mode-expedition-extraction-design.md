# 全境寻珍 · 京城摸金撤离 — 架构与实现契约

> 适用子项目：`games/sky-beijing/`（Mode 2 `expedition` 深度重构）
> 目标：将 Mode 2 重构为三角洲式「战前整备 → 低空搜箱悬念 → 网格货舱与安全箱 → 大红通缉与 AI 猎手截击 → 限时撤离 → 京城珍宝馆与京钞经济」完整摸金撤离闭环，零破坏 Mode 1（`express`）与 Mode 3（`free-flight`）。

---

## 1. 核心游戏闭环与数值契约

### 1.1 战前整备（Pre-Run Raid Prep）

点击主界面「全境寻珍」卡片后打开 `RaidPrepModal`（不直接进图），完成战局配置并扣除入场费与装备费后启动 `controller.startRun('expedition', aircraftId, raidConfig)`。

| 难度 ID | 中文名 | 入场费（京钞） | 航时上限 | 爆率倍率 | 大红加成 | AI 对手数 | 威胁倍率 | 风暴强度 |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| `hutong_knife` | 胡同跑刀场 | `¥0`（永不破产保底） | `180s` | `1.0×` | `+0%` | `3` | `0.85×` | `0.25` |
| `ring_expedition` | 五环进阶场 | `¥120,000` | `210s` | `1.35×` | `+4%` | `5` | `1.15×` | `0.55` |
| `classified_beijing` | 绝密京城场 | `¥450,000` | `240s` | `1.85×` | `+10%` | `7` | `1.55×` | `0.90` |

**战术装备槽（单局消耗，出击扣除京钞）** — 契约位于 `src/data/expeditionZones.ts`（`TACTICAL_GEAR_LIST`）：
- `red_radar`（大红探测雷达，`¥85,000`）：`revealRedRadiusPx: 1400`，雷达探测 1400px 内绝密箱与大红信号方位。
- `titanium_safebox`（钛金扩容安全箱，`¥150,000`）：`extraSafeCols: 1, extraSafeRows: 1`，本局安全箱横纵各扩 1 格，坠毁/超时仍保藏品。
- `ecm_chaff`（电子干扰箔条，`¥65,000`）：`bountyDelaySec: 18, hunterLockMult: 0.65`，大红通缉延迟 18 秒广播，猎手索敌距离缩减 35%。
- `heavy_armor_coat`（重甲防雷涂装，`¥95,000`）：`extraHull: 1, lightningDamageReduction: 0.5`，本局初始耐久 `+1`，雷暴直击伤害减半。

### 1.2 搜箱与稀缺度悬念（Flight Search & Suspense）

箱子分布于 4 个区域层级（`LootZoneTier`）：`core`（内城）、`mid_ring`（五环）、`outer`（远郊）、`enclave`（东南清河飞地，触发飞地发现后解锁保底金/红金库）。

- **4 级容器（`CrateTier`，见 `CRATE_DEFS`）**：
  - `common`（青铜胡同空投箱，`crate-common.png`）：`slotCountRange: [2, 3]`，`searchRadius: 82`，`maxSearchAlt: 'low'`。
  - `royal`（朱红鎏金皇家密匣，`crate-royal.png`）：`slotCountRange: [3, 4]`，`searchRadius: 92`，`maxSearchAlt: 'low'`。
  - `secret`（黑金绝密航空保险箱，`crate-secret.png`）：`slotCountRange: [3, 5]`，`searchRadius: 104`，`maxSearchAlt: 'mid'`。
  - `enclave_vault`（清河飞地绝密金库，`crate-secret.png` + 鎏金光环）：`slotCountRange: [4, 5]`，`searchRadius: 125`，`maxSearchAlt: 'mid'`，清河东西飞地专属，高权重产出 `qinghe-secret-dossier`。
- **低空盘旋搜索条件**：玩家位于箱体半径内（`dist <= crateDef.searchRadius`）且高度不高于 `crateDef.maxSearchAlt`（`low` / `mid`）即自动锁定并推进搜索进度；爬升超限或飞出范围时进度在 `1.5s` 内缓慢衰减（不瞬清，鼓励绕圈盘旋）。
- **“转圈时长即悬念”机制**：箱子生成时通过 `rollCrateLoot` 预掷各槽位物品（`LootScanSlot` 对引擎可见、未揭示前 UI 隐藏品阶），扫描耗时严格绑定物品品阶（`LootItemDef.scanDurationSec`，对应 `LOOT_RARITY_META`）：

| 品阶 `LootRarity` | 中文标签 | 扫描耗时范围 | 估值区间（京钞） | 揭示反馈（音频 / VFX / 相机） |
|---|---|---:|---:|---|
| `green` | 寻常 | `0.3s – 0.4s` | `¥8k – ¥22k` | `token` 瞬开轻点提示，自动入舱 |
| `blue` | 精良 | `0.45s – 0.65s` | `¥32k – ¥68k` | `token` 轻快收尾，蓝光闪烁 |
| `purple` | 稀世 | `0.75s – 1.0s` | `¥95k – ¥180k` | `vault_claim` 紫晶光环 + 浮字 |
| `gold` | 大金 | `1.2s – 1.55s` | `¥240k – ¥520k` | 慢速蓄力停顿 → `loot_gold`（`sfx-loot-gold.mp3`）+ 金光爆发 + `hitstop 0.04s` |
| `red` | 大红 | `2.0s – 2.45s` | `¥880k – ¥2,200k` | 低频心跳式慢转 → `loot_red`（`sfx-loot-red.mp3`）+ 全屏猩红金震波 + `hitstop 0.08s` + `zoomPunch` + **触发全城大红通缉** |

### 1.3 网格货舱与安全箱（Grid Cargo Bay & Safe Box）

4 款战机在 `AIRCRAFT_CARGO_SPECS`（`src/data/expeditionZones.ts`）中具备差异化货舱、安全箱与载重上限：

| 战机 `AircraftId` | 货舱尺寸（列×行） | 默认安全箱（列×行） | 载重上限 | 定位特点 |
|---|---:|---:|---:|---|
| `swallow-kite`（沙燕风筝） | `4 × 3`（12 格） | `2 × 1`（2 格） | `24 kg` | 轻载跑刀首选，贴地钻巷快搜快撤 |
| `red-biplane`（红星双翼） | `6 × 4`（24 格） | `2 × 2`（4 格） | `48 kg` | 重甲超大货舱，硬撞猎手稳运多件大红 |
| `pigeon-jet`（京鸽喷气） | `4 × 4`（16 格） | `2 × 1`（2 格） | `32 kg` | 极速截击飞地，抢先洗劫远郊保险箱 |
| `imperial-crane`（御风仙鹤） | `5 × 4`（20 格） | `2 × 2`（4 格） | `38 kg` | 九霄避险加双倍安全箱，高危局稳保大红 |

**货舱交互规则（`src/game/expedition/cargoGrid.ts`）**：
1. **自动 90° 旋转装箱**：拾取物品按 `(gridW, gridH)` 及旋转 `(gridH, gridW)` 扫描首个合法空位。
2. **安全箱自动优先（高价值直保）**：抽中 `red` / `gold` 物品时，若安全箱有空位则直接入安全箱；若安全箱已满但安全箱内存在单格价值更低物品，允许一键替换并把被替物品移入货舱。
3. **满舱智能快换（Auto Quick-Swap）**：货舱空间不足时，计算新物品与现有占用区域内可置换组合的「单格均价（`baseValue / (gridW * gridH)`）」；若新物品价值更高，弹出紧凑浮层按钮（`[G]` 一键替换 / 忽略），或按 `[Tab]` 呼出 `CargoDrawer`（触发 `0.22×` 慢动作时间膨胀，支持点击转入安全箱、丢弃、换位，再次按 `[Tab]` 或移动 3 秒自动收起）。
4. **载重手感**：当 `currentWeight > maxWeight * 0.8` 时，轻微降低巡航加速（`-8%`）并在货舱条显示「满载」，同时影响轻载撤离点资格。

### 1.4 全城大红通缉与 AI 竞争者/猎手（AI Rivals & Bounty）

7 名京城 AI 飞行员配置位于 `src/data/expeditionZones.ts`（`AiRivalProfile`），涵盖 4 种行为原型：
- `rusher`（疾风摸金手）：优先冲刺附近未开启的 `royal`/`secret` 密匣，搜刮后携带真实战利品飞向撤离点。
- `camper`（撤离点蹲守手）：在标准撤离点外围盘旋巡逻，伏击低速进场的目标。
- `brawler`（铁翼掠夺者）：主动接近携带高价值货舱的玩家或低血量 AI 进行空中撞击。
- `hunter`（绝密拦截猎手，使用 `hunter-interceptor.png`）：大红通缉触发后高速升空锁敌追击。

**大红通缉（Red-Loot Bounty）**：
- 当玩家普通货舱（不含已锁入安全箱的物品，或首次抽中大红后的警报期内）持有 `red` 物品时，经过装备延迟后（无装备 `0s`，携带 `ecm_chaff` 延迟 `bountyDelaySec: 18s`）触发全城通缉：播放 `sfx-extract-alarm.mp3`，雷达向全图广播红色脉冲，带有 `bountyHunter: true` 的 AI（含 `hunter` 原型）切换至 `chasing_player` 状态高速追击（携 `ecm_chaff` 时索敌距离乘 `hunterLockMult: 0.65`）。
- 玩家将大红安全装入 **安全箱** 并脱离索敌视距后，解除通缉追踪。

**空中拦截与反杀机制**：
- **玩家击溃 AI**：使用 `[F]` 高空俯冲震波、任意战机主动技 `[E]`（`barrel_ram` / `mach_burst` / `gale_snap` / `celestial_phase`）或 Boost 撞破命中 AI 时，立即击溃该 AI（进入 `downed` 状态等待 `respawnTimerSec`）：播放 `sfx-hunter-intercept.mp3` + `hitstop 0.05s` + 爆炸 VFX，并将其 `carriedItemIds` 全部战利品（至少保底掉落 1 件蓝/紫/金物资）散落为可拾取的 `DroppedLootBag`（`dropped-loot-bag.png`，存活 `45s`）。
- **AI 撞击玩家**：玩家未开无敌技且被 `brawler`/`hunter` 近身撞击时，扣除 `1` 点耐久（优先消耗玉盾）；若无护盾保护，额外从**普通货舱**随机震落 1 件非安全箱物品形成 `DroppedLootBag`（玩家可返身反杀捡回；**安全箱内物品绝对免疫掉落**）。

### 1.5 限时撤离点与结算（Timed Extraction & Settlement）

每局从 `EXTRACTION_POINTS`（`src/data/expeditionZones.ts`，共 7 个锚定真实地标坐标的点位：4 标准、2 拉闸、1 轻载）中激活 **3 个撤离点**：
1. **2 个标准撤离点（`standard`）**：如天安门南停机坪（`openAfterSec: 30`，`4.0s`）、奥森停机坪（`4.0s`）、首都机场跑道（`3.5s`）、大兴凤凰跑道（`3.5s`）。
2. **1 个条件撤离点（`lever` 或 `lightweight`）**：
   - `lever`（拉闸撤离，如颐和园水上接应点 ← 圆明园拉闸、密云库区拉闸停机坪 ← 雁栖湖拉闸）：需先低空掠过 `leverCoord` 激活停机坪，激活后伴随 `sfx-extract-alarm.mp3` 广播并开放 `hoverDurationSec: 4.0s` 撤离通道。
   - `lightweight`（轻载滑翔撤离，永定河轻载滑翔点）：仅当当前总载重 `<= maxCargoWeight`（`18 kg`）时可启用，快速悬停 `hoverDurationSec: 3.0s` 撤离。

**撤离判定与生死结算**：
- 进入已开启撤离点半径（`radius`）且维持不高于 `maxAlt`（`low`）连续达到该点 `hoverDurationSec`（`3.0s – 4.0s`）即完成撤离；飞离或爬升超限时进度按 `1.5×` 速率回退。
- **成功撤离（`outcome = 'expedition_complete'`，`extracted = true`）**：播放 `sfx-extract-success.mp3`，**普通货舱 + 安全箱**全部物品带出，计入京城珍宝馆解锁与总撤离产值，可直接折现入账京钞（`jingchao`）。
- **撤离失败（`hull_destroyed` / `clock_expired` / 中途强退 `manual_finish`）**：**普通货舱全部丢失**，仅**安全箱内物品** 100% 保留入账（`RunSummaryModal` 清晰对比「安全箱保底带出」与「货舱遗失清单」）。

### 1.6 京城珍宝馆与京钞经济（Museum Vault & Economy）

持久化状态 `ExpeditionStashState`（定义于 `src/types/expedition.ts`）通过 `src/game/expeditionStash.ts` 管理，并挂载在 `PersistedProgress.expeditionStash`：
- `jingchao: number`：京钞余额（初始 `INITIAL_EXPEDITION_JINGCHAO = 200_000`，确保首次即可体验装备购置与五环进阶场）。
- `totalRaids` / `totalExtractions` / `redExtractedCount` / `bestRaidValue`：累计出击、成功撤离、大红带出次数与单局最高产值。
- `lastDifficultyId: RaidDifficultyId` & `lastGearIds: TacticalGearId[]`：记忆上次战前配置。
- `museum: Record<string, MuseumEntry>`：记录 32 件藏品的 `{ itemId, firstExtractedAt, extractedCount, highestValue }`。
  - **结算变现策略**：成功带出（或安全箱保底带出）的每件藏品自动写入 `museum`（更新 `extractedCount` 与 `highestValue`），**同时将其本局成交估值直接折算计入 `jingchao` 余额**（首件自动永久入驻珍宝馆陈列，无需玩家手动倒卖，保持单局爽感闭环）；若 Phase 2 额外支持「馆藏复件手动囤放/变现」，可在 `MuseumEntry` 追加可选字段 `storedCount?: number`（默认 `0`）。
- `MuseumVaultModal`（主界面导航入口「珍宝馆」）：按红/金/紫/蓝/绿筛选展示 32 件藏品实体 PNG 图标（未解锁呈剪影）、已收集进度 `X/32`、累计带出件数与最高成交估值。

---

## 2. Phase 1 数据、美术与音频资产对齐表

### 2.1 32 件京城藏品契约（`src/data/expeditionLoot.ts` + `public/assets/icons/loot/<id>.png`）

| 品阶 | 数量 | 物品 ID（图标文件为 `<id>.png`，`256×256` 透明 RGBA） | 中文名 | 格数 |
|---|---:|---|---|---:|
| `red` | 8 | `imperial-nine-dragon-seal` | 紫禁九龙玉玺 | `2×2` |
| `red` | | `qinghe-secret-dossier` | 清河飞地绝密印匣 | `2×3` |
| `red` | | `yuanmingyuan-bronze-head` | 圆明园十二兽首 | `2×2` |
| `red` | | `daxing-phoenix-core` | 大兴凤凰金芯 | `2×2` |
| `red` | | `great-wall-dragon-blade` | 居庸镇关龙纹剑 | `1×3` |
| `red` | | `armillary-sphere-gold` | 鎏金古观象浑天仪 | `2×2` |
| `red` | | `miyun-jade-dragon-vessel` | 燕山翠玉龙纹尊 | `2×2` |
| `red` | | `cbd-vault-gold-case` | 国贸绝密金砖箱 | `2×3` |
| `gold` | 8 | `temple-cobalt-finial` | 天坛蓝琉璃宝顶 | `2×2` |
| `gold` | | `olympic-torch-gold` | 双奥金羽圣火炬 | `1×2` |
| `gold` | | `shichahai-gold-whistle` | 沉底鎏金鸽哨 | `1×1` |
| `gold` | | `summer-palace-jade-boat` | 昆明湖白玉石舫 | `2×1` |
| `gold` | | `lama-gold-vajra` | 雍和宫鎏金金刚杵 | `1×2` |
| `gold` | | `beihai-white-stupa-relic` | 琼华白塔舍利匣 | `1×2` |
| `gold` | | `shougang-titanium-medal` | 首钢冬奥纯金勋章 | `1×1` |
| `gold` | | `canal-tribute-ledger` | 通州漕运金册 | `2×1` |
| `purple` | 6 | `cloisonne-vase` | 景泰蓝缠枝赏瓶 | `1×2` |
| `purple` | | `peking-opera-crown` | 鎏金点翠凤冠 | `2×2` |
| `purple` | | `hutong-bronze-knocker` | 王府椒图铜门环 | `1×1` |
| `purple` | | `798-neon-sculpture` | 798赛博青铜像 | `1×2` |
| `purple` | | `fragrant-hills-amber` | 香山红叶琥珀印 | `1×1` |
| `purple` | | `rail-brass-pocketwatch` | 京张老怀表 | `1×1` |
| `blue` | 5 | `swallow-silk-kite` | 手绘真丝沙燕风筝 | `2×1` |
| `blue` | | `snuff-bottle-jade` | 内画鼻烟壶 | `1×1` |
| `blue` | | `cricket-gourd` | 雕花蛐蛐葫芦 | `1×1` |
| `blue` | | `porcelain-tea-set` | 官窑青花盖碗 | `1×1` |
| `blue` | | `aviation-flight-log` | 南苑航校铜罗盘 | `1×1` |
| `green` | 5 | `sugar-hulu-charm` | 冰糖葫芦挂件 | `1×1` |
| `green` | | `brick-tile-rubbing` | 鼓楼瓦当拓片 | `1×1` |
| `green` | | `vintage-bus-ticket` | 老北京怀旧车票册 | `1×1` |
| `green` | | `copper-tea-can` | 茉莉花茶锡罐 | `1×1` |
| `green` | | `hutong-pigeon-feather` | 银哨白鸽翎 | `1×1` |

### 2.2 6 个世界精灵资产（`public/assets/sprites/`）

| 文件名 | 尺寸 | 用途与朝向要求 |
|---|---:|---|
| `crate-common.png` | `256×256` | 青铜胡同空投木箱（俯视 2.5D） |
| `crate-royal.png` | `256×256` | 朱红鎏金皇家密匣（俯视 2.5D） |
| `crate-secret.png` | `256×256` | 黑金绝密航空保险箱（俯视 2.5D） |
| `extract-helipad.png` | `512×512` | 航空撤离信标停机坪（圆形发光，圆外全透明） |
| `hunter-interceptor.png` | `256×256` | AI 猎手拦截机（**机头朝北 `-Y`，与 `pigeon-jet.png` 朝向严格一致**） |
| `dropped-loot-bag.png` | `256×256` | AI 击溃/玩家受击掉落的金色战利品空投包 |

在 `src/art/imageSprites.ts` 中新增 `getLootIconUrl(itemId)` 以及 6 个 `EntitySpriteKey`（`crate-common`、`crate-royal`、`crate-secret`、`extract-helipad`、`hunter-interceptor`、`dropped-loot-bag`），同步预加载并烘焙地面阴影。

### 2.3 6 个新增音频资产（`public/assets/audio/`）

| 文件名 | 新增 `SoundEventId` | 触发场景与 Ducking |
|---|---|---|
| `sfx-loot-scan.mp3` | `loot_scan` | 搜索进度节拍脉冲（按品阶随进度小幅升调） |
| `sfx-loot-gold.mp3` | `loot_gold` | 抽出鎏金（`gold`）藏品，短时轻压 BGM |
| `sfx-loot-red.mp3` | `loot_red` | 抽出绝密大红（`red`）藏品，强压 BGM (`[0.2, 2.2, 0.8]`) |
| `sfx-extract-alarm.mp3` | `extract_alarm` | 大红全城通缉警报 / 拉闸撤离点激活广播 |
| `sfx-extract-success.mp3` | `extract_success` | 4s 悬停撤离成功凯旋，压低 BGM (`[0.18, 2.4, 0.8]`) |
| `sfx-hunter-intercept.mp3` | `hunter_intercept` | `[F]` 俯冲/主动技击溃 AI 竞争者或猎手 |

`src/audio/sfxBank.ts` 同步为上述 6 个 `SoundEventId` 提供轻量程序化回退，确保 Node/Vitest 或音频未解码时永不抛错。

---

## 3. 架构集成接口与硬性约束

### 3.1 仓库红线约束（来自根目录 `AGENTS.md`）

1. **单文件严禁超过 600 行**：
   - `src/game/gameController.ts`（现 538L）、`src/game/worldDirector.ts`（现 495L）、`src/game/storage.ts`（现 431L）仅做极薄转发，新增业务全部落入 `src/game/expedition/*` 与 `src/game/expeditionStash.ts`。
   - `src/styles/modals.css`（现 604L）**禁止新增任何样式**；所有 Mode 2 样式统一写入新文件 `src/styles/expedition.css`（严格 `< 450` 行）。
2. **零破坏 Mode 1（`express`）与 Mode 3（`free-flight`）**：
   - Mode 2 全部新增运行态封装在 `HudSnapshot.expedition: ExpeditionHudState | null`（Mode 1/3 为 `null`）。
   - `GameController.startRun(mode, aircraftId?, raidConfig?)` 的第 3 参数可选，Express / Free Flight 现有调用点与行为完全不变。
   - `enclaveSystem.ts` 保留清河飞地发现逻辑；在 Mode 2 中由 `ExpeditionSession` 监听 `enclave_discover` 事件并刷新对应 `enclave_vault` 绝密箱。
3. **UI 与文案克制规范**：
   - 严禁堆砌宣传语与空洞副标题（如“解锁全境……”）；数据与控件自解释。
   - 卡片信息不超过两层（标题 + 一句核心数值/效果），禁止主/次描述与底部标签同义重复。
   - 中文 UI 不加无意义英文后缀（仅保留 `km`、`m`、`s`、`¥`、`[E]`/`[F]`/`[Tab]` 等标准单位与键位）。
   - 藏品、箱子、撤离点与装备图标全部使用生成 PNG 或 `lucide-react` 矢量图标，禁用单汉字方块凑数。
4. **排障与自测门禁**：
   - `src/game/devDiagnostics.ts` 在 `window.__GAME_DEBUG__` 挂载 `expedition` 调试子句柄（仅 dev）：`spawnLoot(itemId)`、`triggerBounty()`、`completeExtract()`、`addJingchao(amount)`。
   - `src/game/invariants.test.ts` 维持全模式随机步进 Fuzz 门禁，确保 Mode 2 含 AI 对手/箱子/撤离点更新下所有物理、相机与货舱数值保持有限（无 `NaN`/`Infinity`）。

### 3.2 核心跨层接口契约

```ts
// 1. 出击配置（UI -> GameController -> WorldDirector -> ExpeditionSession）
export interface ExpeditionRaidConfig {
  difficultyId: RaidDifficultyId;
  equippedGear: TacticalGearId[];
}

// 2. ModeSession 新增可选投影与 ModeAction 扩展（src/game/modes/types.ts）
// ModeAction 新增分支：
//   | { type: 'cargo_toggle_drawer'; open?: boolean }
//   | { type: 'cargo_accept_swap' }
//   | { type: 'cargo_dismiss_swap' }
//   | { type: 'cargo_move_to_safe'; instanceId: string }
//   | { type: 'cargo_move_to_bay'; instanceId: string }
//   | { type: 'cargo_drop_item'; instanceId: string }
//
// ModeSession 新增可选方法：
//   getExpeditionState?(playerCoord: WorldCoord): ExpeditionHudState | null;
//   getExpeditionSettlement?(): ExpeditionRunSettlement | null;

// 3. RadarBlipKind 扩展（src/game/types.ts）
// 新增: 'loot_crate' | 'extract_point' | 'extract_lever' | 'ai_rival' | 'ai_hunter' | 'dropped_loot'
//
// 4. WorldEvent['kind'] 扩展（src/game/worldSpawner.ts）
// 新增: 'loot_reveal' | 'red_bounty' | 'rival_smash' | 'extract_ready' | 'extract_complete'
```

**Mode 2 帧步进顺序（`ExpeditionSession.update`）**：
1. 推进气象梯度（按难度 `stormIntensity` 调制）与货舱抽屉慢动作（`drawerOpen` 时临时设置 `flight.timeScale = 0.22`，关闭恢复 `1.0`）。
2. `crateSystem.update(...)`：检测低空盘旋扫描、推进 `scanState`、物品揭示触发对应品阶音效/VFX/自动装箱或弹出快换提示、以及 `DroppedLootBag` 拾取与过期清理。
3. `aiRivals.update(...)`：更新 AI 竞争者/猎手导航与搜箱、检测大红通缉锁定、处理玩家 `[F]`/`[E]` 击溃 AI 与 AI 撞击玩家掉货。
4. `extractionSystem.update(...)`：检测拉闸电闸激活、计算当前低空撤离点 `4.0s` 悬停进度；达 `100%` 立即置 `host.outcome = 'expedition_complete'` 并触发 `extract_complete` 结算。
5. 监听 `enclave_discover`：首次飞抵清河东西飞地时，生成 `enclave_vault` 绝密箱并推送高光播报。

**遗留清理**：
- 删除旧版纯分数宝匣文件 `src/game/expeditionMode.ts`，将其调用点彻底切换为 `src/game/expedition/*` 模块；更新 `src/game/modes/registry.ts` 中 `expedition` 的文案、图标与标题徽章（显示当前京钞余额与珍宝馆进度 `X/32`）。

---

## 4. Phase 2 / Phase 3 / Phase 4 并行分工与零冲突文件所有权

所有子任务按目录与文件严格切片，**同一阶段内任意两名 Worker 严禁编辑同一文件**。每个文件均标明目标行数上限（统一 `< 600` 行）。

### Phase 2 — 仿真引擎、音频接入与持久化（3 路并行 + 1 路串联集成）

| Worker | 独占写权限文件 | 行数预算 | 核心职责 |
|---|---|---:|---|
| `p2-cargo-stash` | `src/game/expedition/cargoGrid.ts`（新）<br>`src/game/expeditionStash.ts`（新）<br>`src/game/expedition/cargoGrid.test.ts`（新） | `< 320`<br>`< 260`<br>`< 220` | 2D 网格货舱/安全箱旋转装箱、单格均价智能快换、载重计算；京钞与 32 件珍宝馆持久化、出售与战前扣费结算 |
| `p2-world-sim` | `src/game/expedition/crateSystem.ts`（新）<br>`src/game/expedition/aiRivals.ts`（新）<br>`src/game/expedition/extractionSystem.ts`（新）<br>`src/game/expedition/simulation.test.ts`（新） | `< 340`<br>`< 380`<br>`< 280`<br>`< 260` | 搜箱悬念状态机与掉落包；AI 竞争者/大红通缉猎手/空中击溃与掉货；2标准+1条件拉闸/轻载撤离点与 4s 悬停撤离 |
| `p2-audio-sprites` | `src/types/core.ts`<br>`src/audio/soundEngine.ts`<br>`src/audio/sfxBank.ts`<br>`src/art/imageSprites.ts` | `< 440`<br>`< 385`<br>`< 470`<br>`< 300` | 注册 6 个新 `SoundEventId` 及 MP3 预加载/Ducking/回退；注册 6 个新世界精灵与 `getLootIconUrl(id)` |
| `p2-integrator`<br>*(等前 3 者完成)* | `src/types.ts`<br>`src/game/modes/types.ts`<br>`src/game/modes/registry.ts`<br>`src/game/modes/expeditionSession.ts`<br>`src/game/worldSpawner.ts`<br>`src/game/worldDirector.ts`<br>`src/game/gameController.ts`<br>`src/game/controllerHelpers.ts`<br>`src/game/storage.ts`<br>`src/game/types.ts`<br>`src/game/hudBuilder.ts`<br>`src/game/sceneFxDispatch.ts`<br>`src/game/devDiagnostics.ts`<br>删除 `src/game/expeditionMode.ts`<br>更新 `src/game/game.test.ts` & `src/game/modes/modes.test.ts` | 全部 `< 580` | 将 `expedition/*` 接入 `ExpeditionSession`、`WorldDirector`、`GameController`、`storage.ts`、`hudBuilder.ts`、`sceneFxDispatch.ts` 与 `__GAME_DEBUG__`；全套 `tsc --noEmit` + `vitest run` 100% 通过 |

### Phase 3 — 世界渲染与全套摸金 UI（3 路并行 + 1 路串联集成）

| Worker | 独占写权限文件 | 行数预算 | 核心职责 |
|---|---|---:|---|
| `p3-world-render` | `src/art/expeditionRenderer.ts`（新）<br>`src/game/sceneRenderer.ts`<br>`src/ui/BeijingRadar.tsx` | `< 360`<br>`< 410`<br>`< 410` | 渲染 4 级箱体、低空扫描环形进度与品阶光柱、AI 竞争者/红通猎手（含朝向与通缉锁敌连线）、掉落包、停机坪/拉闸信标与 4s 撤离光束；扩展雷达 Blips |
| `p3-hud-cargo` | `src/ui/ExpeditionHud.tsx`（新）<br>`src/ui/CargoDrawer.tsx`（新）<br>`src/styles/expedition.css`（新） | `< 340`<br>`< 320`<br>`< 440` | 局内摸金 HUD（货舱估值、安全箱速览、大红通缉红警条、搜箱品阶揭晓卡、满舱 `[G]` 快换条、撤离倒计时圆环）；`[Tab]` 慢动作网格货舱与安全箱管理抽屉；全套 Mode 2 样式（零修改 `modals.css`） |
| `p3-modals` | `src/ui/RaidPrepModal.tsx`（新）<br>`src/ui/MuseumVaultModal.tsx`（新）<br>`src/ui/ExpeditionSummaryPanel.tsx`（新） | `< 340`<br>`< 320`<br>`< 260` | 战前整备弹窗（3 难度 + 4 战术装备 + 战机货舱对比 + 京钞扣费）；京城珍宝馆（32 藏品网格 + 筛选 + 重复件一键变现）；结算页摸金专属明细（撤离清单 vs 遗失清单 + 安全箱保底） |
| `p3-ui-wire`<br>*(等前 3 者完成)* | `src/App.tsx`<br>`src/ui/TitleOverlay.tsx`<br>`src/ui/ModeHudSlot.tsx`<br>`src/ui/HudSkillDock.tsx`<br>`src/ui/RunSummaryModal.tsx`<br>`src/game/inputManager.ts` | 全部 `< 450` | 接通主界面「珍宝馆」入口与点击 Mode 2 打开 `RaidPrepModal`；在 `ModeHudSlot` 渲染 `ExpeditionHud` + `CargoDrawer`；接入 `[Tab]` 货舱与 `[G]` 快换快捷键；在 `RunSummaryModal` 嵌入 `ExpeditionSummaryPanel` |

### Phase 4 — 端到端真机自测、打磨与文档同步（2 路协作）

| Worker | 独占写权限文件 | 核心职责 |
|---|---|---|
| `p4-qa-e2e` | `src/game/invariants.test.ts`<br>Chrome DevTools MCP 真机冒烟（只读/报告） | 运行 `pnpm exec tsc --noEmit`、`pnpm exec vitest run`、`pnpm run build`；启动 dev server 使用 Chrome DevTools MCP + `window.__GAME_DEBUG__` 实测完整链路（整备扣费 → 低空搜出大红触发通缉 → `[F]` 击溃猎手拾取掉落包 → `[Tab]` 调整安全箱 → 4s 悬停撤离 → 珍宝馆入库变现，以及坠机保留安全箱），验证 Mode 1 & Mode 3 零回归，确认 `.dev-errors.jsonl` 为空并附带关键节点截图 |
| `p4-polish-docs` | `games/sky-beijing/DESIGN.md`<br>QA 发现的定向修复文件 | 根因修复 QA 报告问题，同步更新 `DESIGN.md` 对齐 Mode 2 最新契约，校验全仓库所有受改动文件 `< 600` 行 |

---

## 5. 验收门禁清单

1. **类型与单测**：`cd games/sky-beijing && pnpm exec tsc --noEmit && pnpm exec vitest run && pnpm run build` 全绿。
2. **文件行数门禁**：所有新增及修改的 `.ts` / `.tsx` / `.css` 文件严格 `< 600` 行。
3. **资产完整性**：32 张 `public/assets/icons/loot/<id>.png`、6 张新增 `public/assets/sprites/*.png`、6 个新增 `public/assets/audio/sfx-*.mp3` 全部加载无 404。
4. **三模式共存**：Mode 1（`express`）与 Mode 3（`free-flight`）核心流程、HUD、明信片与存档零退化。
5. **文案与视觉合规**：所有新增 UI 遵循克制中文规范（无宣传口号、无英文冗余后缀、卡片 ≤ 2 层信息、藏品全 PNG 图标）。
