# SKY BEIJING · 京城飞翼 — Game Design & Contracts

Standalone 60 FPS aerial action-roguelite set over the full 2.5D pixel-art Greater Beijing DZI map (`public/scenes/beijing-coarse-v2/`).

## 1. Full Map Space, Water & Visual Alignment

- **Map Space**: All simulation & camera coordinates use **Coarse Pixel Space** (`17408 × 17408`, `1 px = 12.5 m`, `80 px = 1 km`). Fine 5th-Ring region occupies `[6016, 9344, 2432, 2432]` at `8×` scale (`19456 × 19456`).
- **Unlocked Playable Bounds**: Full Greater Beijing including all 16 districts and both SE Qinghe Exclaves (`MAP_CONSTANTS.FULL_WORLD_BOUNDS`: `x: 400..17000, y: 250..17200`, hard clamp `128..17280`).
- **Pixel-Aligned Water (`WaterZone`)**: Discriminated union supporting `'circle' | 'ring' | 'ellipse' | 'polygon' | 'polyline'` (e.g., hollow moat ring for 故宫筒子河, river polylines for 永定河/大运河/通惠河, ellipses/polygons for 密云/怀柔/昆明湖/中南海/奥海).
- **Organic Wind Corridors (`WindCorridor`)**: Multi-waypoint `points: WorldCoord[]` splines rendered as tapered aerodynamic streamlines.
- **Per-Aircraft Exhaust (`AircraftExhaustConfig`)**: Palette-matched propulsion across 8 styles (`ribbon_kite`, `radial_flame`, `mach_diamond`, `spirit_feather`, `rotor_wash`, `maglev_arc`, `rocket_pulse`, `clockwork_wing`).
- **Weather (`WeatherType`)**: `dawn`, `noon`, `sunset`, `night`, `storm`, and `snow` (瑞雪京城), defined centrally in `WEATHER_META`.

## 2. Controls, 5-Tier Altitude Breakthrough & Power Dive

| Action | Input | Behavior |
|---|---|---|
| Steer / Bank | `A/D`, `←/→`, pointer-steer, touch stick | Banking turn with signed perspective roll, shadow banking & craft `drift`/`turnAccel` |
| Climb / Dive | `W/S`, `↑/↓` | Steps across unlocked `AltitudeTier`s with pitch animation & tier-cross rings |
| **Power Dive** | `F` / `C` / HUD Button | From `high` or `stratosphere`, plunges to `low`/`ultra_low` with surge & shockwave (Meteor Drop from `stratosphere`; intercepts AI rivals in Mode 2) |
| Wind Boost | `Space` / `Shift` | Consumes Wind Gauge (`0..130`) with craft-specific `boostCurve` & palette-matched exhaust |
| Active Skill | `E` / `Q` / Right-Click / HUD | Signature craft skill (zero cooldown in Free Flight; knocks down AI rivals in Mode 2) |
| Cargo / Dispatch Drawer & Quick Action | `Tab` / `G` (Mode 2 & Mode 4) | `Tab` toggles slow-mo (`0.22×`) Cargo Drawer (Mode 2) or full-pause Tactical Dispatch/Pack Drawer (Mode 4); `G` accepts quick-swap (Mode 2) or recommended on-route order (Mode 4) |
| Sky-Canvas Brush | `P` / Free-Flight Dock | Toggle persistent world-space contrail painting in Free Flight |
| Pause / Radar | `Esc` / `M` | Translucent pause panel keeping HUD visible + "结束并结算" -> `RunSummaryModal` in all modes |

| Tier | Norm Alt | Base Zoom | Role & Unlock |
|---|---|---|---|
| `ultra_low` (穿巷贴地) | `0.04` | `6.0` | Ground-effect speed, supercharged water skim, extreme low-pass bonus (`swallow-kite` innate or `ground-effect-wings` relic) |
| `low` (低空掠影) | `0.15` | `4.6` | Precision Low-Pass (`+50%`), Water-Skimming refill, Kite hazards, Mode 2 crate scan/extract hover, Mode 4 pickup/dropoff/depot capture |
| `mid` (云端巡航) | `0.50` | `2.2` | Balanced cruise, Sky Rings, Rush Slalom Gates, Balloons & Flocks, Secret/Enclave crate scanning |
| `high` (高空急流) | `0.92` | `0.85` | Fast cruise, `[F]` Power Dive ready, Storm Cells & Lightning |
| `stratosphere` (九霄平流) | `1.35` | `0.42` | Panoramic Greater Beijing, clears low/mid hazards, `[F]` Meteor Power Dive (`imperial-crane` innate or `stratosphere-pinions` relic) |

## 3. Four Distinct Game Modes (`GameMode`)

1. **京城急递 · 三幕冲关 (`express`)**: 10-stop 3-Act escalating campaign (`EXPRESS_ACTS`):
   - **Act 1 · 皇城晨钟** (Stops 1–3, `dawn/noon`, Imperial Core): `+14s`, `+1 Hull`, Draft.
   - **Act 2 · 环城逐风** (Stops 4–6, `sunset/snow`, Mid-Ring): wind corridors, slalom gates, lightning telegraphs; `+16s`, `+1 Hull`, `+3000 pts`, Draft.
   - **Act 3 · 雷雪决战** (Stops 7–10, `storm/snow`, Greater Beijing): full-map storm & blizzard finale -> `express_victory` + optional Endless Overdrive (`act 4+`).
2. **全境寻珍 · 京城摸金撤离 (`expedition`)**: Extraction-raid mode (`RaidPrepModal` -> low-altitude crate scanning -> 2D cargo & safe box management -> Red-Loot bounty & AI interception -> timed extraction -> 京城珍宝馆 & 京钞 economy). See Section 4.
3. **京城专送 (`courier`)**: Real aerial logistics & delivery mode (`CourierPrepModal` -> live dispatch & route planning -> low-altitude pickup & 2D compartmentalized packing -> load/altitude-coupled transport -> dropoff settlement -> persistent courier career & rig upgrades). See Section 5.
4. **自由巡游 · 天际画布 (`free-flight`)**: Zero-stress sandbox with no hull bar, zero skill cooldown, instant `1–8` aircraft hot-swap, live 3-skin switcher, manual weather switcher (including `snow`), all 5 altitude tiers unlocked, and persistent **Sky-Canvas Contrail Painting** (`SKY_PAINT_PALETTE`, exported directly onto Souvenir Postcards).

## 4. Mode 2: 全境寻珍 · 京城摸金撤离

### 4.1 Pre-Run Raid Prep (`RaidPrepModal` & `src/data/expeditionZones.ts`)

| Difficulty (`RaidDifficultyId`) | Entry Fee | Duration | Loot Mult | Red Bonus | AI Rivals | Storm |
|---|---:|---:|---:|---:|---:|---:|
| `hutong_knife` (胡同跑刀场) | `¥0` | `180s` | `1.0×` | `+0%` | `3` | `0.25` |
| `ring_expedition` (五环进阶场) | `¥120,000` | `210s` | `1.35×` | `+4%` | `5` | `0.55` |
| `classified_beijing` (绝密京城场) | `¥450,000` | `240s` | `1.85×` | `+10%` | `7` | `0.90` |

- **4 Single-Raid Tactical Gear Items (`TACTICAL_GEAR_LIST`)**:
  - `red_radar` (大红探测雷达, `¥85,000`): reveals secret crates & red signals within `1400px`.
  - `titanium_safebox` (钛金扩容安全箱, `¥150,000`): expands safe box by `+1 col, +1 row`.
  - `ecm_chaff` (电子干扰箔条, `¥65,000`): delays Red-Loot bounty by `18s`, cuts hunter lock range by `35%`.
  - `heavy_armor_coat` (重甲防雷涂装, `¥95,000`): `+1` starting hull, halves lightning damage.

### 4.2 32 Beijing Collectibles & Low-Altitude Scan Suspense (`src/data/expeditionLoot.ts`)

- **4 Crate Tiers (`CRATE_DEFS`)**: `common` (青铜胡同空投箱, `low`), `royal` (朱红鎏金皇家密匣, `low`), `secret` (黑金绝密航空保险箱, `mid`), and `enclave_vault` (清河飞地绝密金库, `mid`, spawned on Qinghe enclave discovery).
- **5 Loot Rarities (`LOOT_RARITY_META`)** across **32 curated Beijing items** (`public/assets/icons/loot/<id>.png`) — scan reveal duration encodes rarity suspense:
  - `green` (寻常, 5 items, `0.3–0.4s`, `¥8k–¥22k`)
  - `blue` (精良, 5 items, `0.45–0.65s`, `¥32k–¥68k`)
  - `purple` (稀世, 6 items, `0.75–1.0s`, `¥95k–¥180k`)
  - `gold` (大金, 8 items, `1.2–1.55s`, `¥240k–¥520k`, `loot_gold` SFX + hitstop)
  - `red` (大红, 8 items, `2.0–2.45s`, `¥880k–¥2,200k`, `loot_red` SFX + shockwave + triggers citywide Red-Loot bounty)

### 4.3 2D Cargo Grid, Safe Box, AI Rivals & Extraction

- **2D Cargo Grid (`src/game/expedition/cargoGrid.ts`)**: Auto 90°-rotation packing, automatic Safe Box priority for `red`/`gold` loot, value-per-cell `[G]` quick-swap when full, and `[Tab]` slow-mo (`0.22×`) `CargoDrawer` for safe-box transfers/drops. Cargo load `> 80%` `maxWeight` slightly trims cruise accel (`-8%`).
- **7 AI Rival Pilots (`AI_RIVAL_PROFILES` & `src/game/expedition/aiRivals.ts`)**: Four archetypes (`rusher`, `camper`, `brawler`, `hunter`) loot crates, ambush pads, and pursue bounty targets. Carrying unprotected `red` loot triggers **Red-Loot Bounty** (`extract_alarm` SFX + radar pulse + hunter pursuit; cleared once secured in Safe Box and out of lock range). Knocking down AI via `[F]` Power Dive, `[E]` Active Skill, or Boost spawns a `45s` `DroppedLootBag`; taking unshielded AI hits drops 1 non-safe-box cargo item.
- **3 Active Extraction Points (`EXTRACTION_POINTS` & `src/game/expedition/extractionSystem.ts`)**: Drawn from 7 landmark-anchored sites per raid (**2 `standard`** + **1 conditional `lever` or `lightweight` (`<= 18kg`)**). Low-altitude hover (`3.0–4.0s`) extracts all Cargo + Safe Box loot (`extract_success`); crash/timeout/manual-finish loses Cargo Bay items while retaining **100% of Safe Box items**.
- **京城珍宝馆 & 京钞 Economy (`src/game/expeditionStash.ts` & `MuseumVaultModal`)**: Initial balance `¥200,000` (`INITIAL_EXPEDITION_JINGCHAO`); extracted & safe-box items automatically credit 京钞 and permanently unlock entries in the 32-item Museum Vault (`PersistedProgress.expeditionStash`).

## 5. Mode 4: 京城专送 (`courier`)

### 5.1 Shifts, Career & Persistent Rig Planning (`CourierPrepModal` & `src/data/courierCatalog.ts`)

| Shift (`CourierShiftId`) | Scope | Duration | Target | Weather | Base / Rush Surge |
|---|---|---:|---|---|---:|
| `morning_core` (早高峰 · 内城快送) | `core` + `mid_ring` | `210s` | `5单` / `¥2,400` | `dawn → noon` | `1.0×` / `1.30×` (`90s+`) |
| `noon_ring` (午高峰 · 环城爆单) | 5th Ring + 4 near-outer hubs | `240s` | `7单` / `¥4,800` | `noon → sunset` | `1.30×` / `1.55×` (`100s+`) |
| `storm_greater` (暴雨夜班 · 全境专送) | Full Greater Beijing (16 districts) | `270s` | `8单` / `¥8,500` | `night → storm → snow` | `1.75×` / `2.10×` (`120s+`) |

- **6 Upgradable Rig Modules (`COURIER_RIGS`, Lv.0–3)** + **2–3 Active Loadout Slots** (2 slots at Rank 1, 3 slots from Rank 2+, funded by persistent `courierProfile.courierFunds`, initial `¥600`, icons at `public/assets/icons/courier/rig-<id>.png`):
  - `cargo_expander` (扩容货箱): expands grid columns/rows & `+10/+20/+32 kg` max load.
  - `thermo_liner` (双层保温胆): converts `+2/+4/+6` standard slots to Insulated & cuts thermal decay `-10%/-18%/-26%`.
  - `gyro_cradle` (陀螺防震架): converts `+2/+4/+6` standard slots to Padded & cuts fragile shock `-12%/-22%/-32%`.
  - `heavy_thruster` (载重涡轮): reduces cargo weight drag penalty by `-30%/-55%/-80%`.
  - `smart_dispatch` (顺路雷达): `+1/+2/+3` max concurrent orders (base `4`), raises chain bonus cap to `+60%/+70%/+80%`.
  - `quick_winch` (速挂绞盘): `+25%/+45%/+65%` pickup/dropoff radius & capture speed, `-30%` depot cooldown.

### 5.2 Altitude/Load-Coupled Cargo Physics, 2D Pack & Route Planning

- **15 Beijing Cargo Items (`COURIER_CARGO_ITEMS`, `public/assets/icons/courier/<id>.png`)** across **5 Traits (`CARGO_TRAIT_META`)**:
  - `hot` (热食): cools faster at `high` (`2.2×`) / `stratosphere` (`3.2×`) & `snow`/`storm`; retains heat at `low`/`ultra_low` and **reheats inside thermals (`+6%/s`)**.
  - `cold` (冷链): warms faster at `low`/`ultra_low` & `noon`/`dawn`; stays chilled at `high`, **rechills in `stratosphere` (`+5%/s`), `snow` (`+3%/s`), and water-skimming (`+4%/s`)**.
  - `fragile` (易碎): zero passive decay; damaged by high-G turns (`gForce > 2.6`), storm turbulence, Power Dive impact (`-28%`), and hull hits (`-32%`).
  - `heavy` (重件): large `2×2`/`3×2` footprint (`14–21 kg`), high base fee; taxes speed, turn agility, upward climb (`climb_mult`), and boost burn (`boost_drain_mult`) above `40%` load across all 5 flight models (hard cap `125%`, offset by Wind Corridors & Thermals; `+12%` dive-surge momentum at `>= 50%` load).
  - `urgent` (加急): tight `40–48s` SLA with `1.50×` early-delivery tip multiplier.
- **Compartmentalized 2D Delivery Pack (`src/game/courier/cargoPack.ts`)**: Single grid with `standard` / `insulated` (`×0.42` full / `×0.68` half thermal decay) / `padded` (`×0.45` full / `×0.70` half fragile shock) slots; supports 90° auto-pack, manual move/rotate, smart re-pack, and order abandonment in the `[Tab]` full-pause `CourierTacticalDrawer` (`Esc` closes cleanly).
- **Live Dispatch, Waypoint Route Planner & Supply Depots (`src/game/courier/orderBoard.ts`)**: 5-order pool with wind-corridor alignment (`[G]` quick-accepts top on-route order), precedence-constrained waypoint queue (`pickup` before `dropoff`) with manual reorder + one-click smart route sort, and 5 landmark-anchored Supply Depots (`COURIER_SUPPLY_DEPOTS`, low-altitude pit-stop restores `+40%` boost, `+1` hull, `+25%` hot/cold condition, and refreshes nearby orders).
- **Shift Settlement & Rating (`1.0–5.0★`)**: Order payout `baseFee × surge × conditionMult × onTimeMult × chainMult`; reaching `targetOrders` with `>= 3.0★` completes the shift (`courier_shift_complete`) with `+15%` (`>= 4.3★`) / `+30%` (`>= 4.8★`) star bonuses, updating `PersistedProgress.courierProfile`.

## 6. Hidden Enclaves, Relics, Eight Aircraft & 24 Skins

- **2 Beijing Enclave Easter Eggs (`EnclaveDef`)**: Detached SE Qinghe exclaves (`qinghe-west-exclave` at `15362,16753` and `qinghe-east-exclave` at `16119,16541`), awarding Mythic bonuses, Passport/Postcard stamps, and Mode 2 `enclave_vault` crates.
- **20 Relics (`RARITY_META` & `src/data/upgrades.ts`)**: `common` (6), `rare` (6), `epic` (4, incl. `ground-effect-wings`), `legendary` (4, incl. `stratosphere-pinions`).
- **Eight Aircraft across Five Flight Models (`src/data/aircraft.ts`, `src/game/flightModels.ts`, `AIRCRAFT_CARGO_SPECS`, `AIRCRAFT_COURIER_SPECS`)**:

| Craft | Flight Model | Innate Tier | Active Skill (`E` / Right-Click) | Mode 2 Cargo / Safe / Load | Mode 4 Pack / Load / Courier Synergy |
|---|---|---|---|---|---|
| `swallow-kite` 沙燕风筝 | `fixed_wing` 经典气动 | `ultra_low` | `gale_snap` 御风旋涡 | `4×3` / `2×1` / `24 kg` | `4×3` (3温/3震) · `28 kg` · 旋风速取 (`+80%`半径瞬时取送) |
| `red-biplane` 红星双翼 | `fixed_wing` 经典气动 | — | `barrel_ram` 铁翼滚筒 | `6×4` / `2×2` / `48 kg` | `6×4` (4温/6震) · `62 kg` · 铁翼护货 (易碎免冲击) |
| `pigeon-jet` 京鸽喷气 | `fixed_wing` 经典气动 | — | `mach_burst` 音爆穿云 | `4×4` / `2×1` / `32 kg` | `4×4` (4温/2震) · `38 kg` · 音爆冻结 (暂停倒计时与温衰) |
| `imperial-crane` 御风仙鹤 | `fixed_wing` 经典气动 | `stratosphere` | `celestial_phase` 九霄灵域 | `5×4` / `2×2` / `38 kg` | `5×4` (6温/4震) · `46 kg` · 灵域稳态 (热冷品相 `+18%`) |
| `dragonfly-heli` 紫禁玄蜓 | `vtol` 垂起悬停 | — | `rotor_pulse` 旋翼震荡 | `5×5` / `2×2` / `52 kg` | `5×5` (5温/6震) · `58 kg` · 旋翼稳吊 (`+60%`半径瞬时悬停装卸+免震) |
| `maglev-dart` 磁浮飞梭 | `drift_slingshot` 三段漂移 | — | `rail_warp` 磁轨折跃 | `4×4` / `2×1` / `30 kg` | `4×4` (3温/3震) · `34 kg` · 磁轨无阻 (无视载重+暂停倒计时+免过载) |
| `rocket-pulse` 神机火龙 | `pulse_ballistic` 脉冲弹道 | `stratosphere` | `solar_nova` 炎龙冲霄 | `5×3` / `2×2` / `40 kg` | `5×3` (4温/2震) · `50 kg` · 炎龙免载 (无视载重+热食回温 `+12%/s`) |
| `mech-ornithopter` 墨家机关鹏 | `ornithopter` 振翼扑动 | `ultra_low` | `chrono_talon` 墨影时停 | `5×4` / `2×2` / `36 kg` | `5×4` (5温/5震) · `42 kg` · 墨影护箱 (冻结温控/时限+免冲击+品相 `+12%`) |

- **4 Bespoke Flight Models (`src/game/flightModels.ts` & `HudMechanicGauge`)**:
  - `vtol` (`dragonfly-heli`): near-zero auto-hover (`~7–15 px/s`), zero-radius 360° pivot, lateral strafe, coaxial rotor spin (`hasRotorBlur`), tilt-rotor vector dash + downwash.
  - `drift_slingshot` (`maglev-dart`): sustained-turn inward `visualSlipAngle` power-slide charging 3 tiers (cyan/gold/violet) into a slingshot speed/boost/magnetic-speed-shield burst (no damage blink); Boost engages Magnetic Rail-Lock.
  - `pulse_ballistic` (`rocket-pulse`): hold Boost (`Space`/`Shift`) to pressurize twin nozzles (`0.82×` aiming cruise), release (or auto-fire at `1.45s`) to detonate a fiery Rocket Blast surge + hazard-shattering shockwave; glides on low-drag inertia between blasts with fast boost regen.
  - `ornithopter` (`mech-ornithopter`): 3-charge active wing-flap propulsion (`wingFlapPhase` stroke + golden gust arcs + subtle objective pull on Boost; 3 consecutive flaps trigger 「鲲鹏扶摇」); releasing Boost spreads wings into a low-drag soaring glide that rapidly refills all 3 charges.
- **24-Skin Procedural Livery System (`src/data/skins.ts` & `src/art/skinBaker.ts`)**: 3 themed rarity-tiered skins per aircraft (`SkinLiverySpec` hue/saturation/brightness/contrast/tint/rim-glow + `matte|gloss|metallic|ink|holographic` finish) baked once per `SkinId` onto cached offscreen canvases preserving crisp alpha, selectable across Hangar, Free Flight dock, and Mode 2 Raid Prep (`PersistedProgress.selectedSkins`).

## 7. Key Contract Files

- `src/types.ts` (barrel for `src/types/core.ts`, `src/types/progression.ts`, `src/types/world.ts`, `src/types/expedition.ts`, `src/types/courier.ts`): All shared types & metadata tables (`RARITY_META`, `LOOT_RARITY_META`, `CARGO_TRAIT_META`, `CARGO_SLOT_META`, `ALTITUDE_TIER_META`, `WEATHER_META`, `EXPRESS_ACTS`, `SKY_PAINT_PALETTE`, `MAP_CONSTANTS`).
- `src/data/aircraft.ts`, `src/data/skins.ts`, `src/data/upgrades.ts`, `src/data/landmarks.ts`, `src/data/waterZones.ts`: 8-aircraft roster, 24-skin livery/exhaust catalog, 20 relics, landmarks, enclaves, wind corridors, thermals, and water zones.
- `src/game/flightModels.ts`, `src/game/physics.ts`, `src/game/skills/registry.ts`: 4 bespoke flight models, continuous altitude kinematics, load-coupled drag/climb, and unified 8-skill registry.
- `src/art/skinBaker.ts`, `src/art/imageSprites.ts`, `src/art/aircraftExhaust.ts`, `src/art/skillVfx.ts`, `src/art/aircraftVisualOverlays.ts`, `src/ui/HudMechanicGauge.tsx`: Procedural 24-skin canvas baker, 8 exhaust styles, bespoke rotor/drift/flap/skill VFX, and contextual mechanic HUD gauge.
- `src/data/expeditionLoot.ts` & `src/data/expeditionZones.ts`: 32 Beijing collectibles, weighted loot rolling, 3 raid difficulties, 4 tactical gear items, 4 crate tiers, 7 extraction points, per-aircraft cargo specs, and 7 AI rival profiles.
- `src/game/expedition/` (`cargoGrid.ts`, `crateSystem.ts`, `aiRivals.ts`, `extractionSystem.ts`), `src/game/expeditionStash.ts`, `src/game/modes/expeditionSession.ts`: Mode 2 simulation, 2D cargo packing, AI rivals/bounty, extraction loop, and persistent 京钞/珍宝馆 stash.
- `src/art/expeditionRenderer.ts`, `src/ui/ExpeditionHud.tsx`, `src/ui/CargoDrawer.tsx`, `src/ui/RaidPrepModal.tsx`, `src/ui/MuseumVaultModal.tsx`, `src/ui/ExpeditionSummaryPanel.tsx`, `src/styles/expedition-hud.css`, `src/styles/expedition-modals.css`: Mode 2 world rendering, HUD, cargo drawer, prep/museum/summary UI, and isolated styles.
- `src/data/courierCatalog.ts`, `src/game/courier/` (`cargoPack.ts`, `orderBoard.ts`, `cargoPhysics.ts`, `courier.test.ts`, `courierInvariants.test.ts`), `src/game/courierCareer.ts`, `src/game/modes/courierSession.ts`: Mode 4 catalog, 2D compartmentalized packing, order board & route planner, altitude/load cargo physics, persistent career/rigs, and unit/fuzz gates.
- `src/art/courierRenderer.ts`, `src/ui/CourierPrepModal.tsx`, `src/ui/CourierHud.tsx`, `src/ui/CourierTacticalDrawer.tsx`, `src/ui/CourierPackGrid.tsx`, `src/ui/CourierOrderBoard.tsx`, `src/ui/CourierSummaryPanel.tsx`, `src/styles/courier-hud.css`, `src/styles/courier-modals.css`: Mode 4 world rendering (route polyline, pickup/dropoff hubs, supply depots), HUD, full-pause tactical drawer, prep/summary UI, and isolated styles.
- `src/game/devDiagnostics.ts` & `src/game/invariants.test.ts`: Dev-only `window.__GAME_DEBUG__` (incl. `expedition` & `courier` helpers) & cross-mode randomized Fuzz invariant gate.
