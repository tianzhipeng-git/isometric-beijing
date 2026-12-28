# Sky Beijing — Unified Economy & Balance System

Reference architecture, formulas, safety envelopes, and verification gates for `games/sky-beijing`.

## Module Map

| File | Responsibility |
| --- | --- |
| `src/types/economy.ts` | Economy, progression, difficulty tier, stat pipeline, and simulation contracts (re-exported via `src/types.ts`). |
| `src/balance/anchors.ts` | Single source of truth: `TARGET_VPM`, difficulty tier multipliers, unlock hour anchors, upgrade curves, exchange rates, and `SAFETY_CLAMPS`. |
| `src/balance/progression.ts` | Formula-derived aircraft/upgrade/skin pricing, composite level (`1..5`), legacy save migration, and atomic immutable transactions. |
| `src/balance/modeContracts.ts` | Express 3-tier contracts (`standard`/`gale`/`apex`), performance-driven `skyCoins` settlement with duration VPM cap, and reserve-protected overflow exchange. |
| `src/balance/statResolver.ts` | Pure stat pipeline (`resolveAircraftBuild`) from Base stats → Meta upgrades → Mode adapters → Run/Loadout buffs → Soft/Hard safety clamps. |
| `src/balance/simulator.ts` | Cross-mode VPM audit, arbitrage audit, and seeded Monte Carlo simulator across 5 player archetypes. |
| `src/balance/index.ts` | Public barrel export consumed by `src/game/*`, `src/ui/*`, and `scripts/balance-report.ts`. |
| `scripts/balance-report.ts` | Executable audit CLI (`pnpm balance:report`). |

## Currency & VPM Architecture

- **Unified outer currency**: **航券** (`skyCoins`, integer `0..999,999`). Used for aircraft unlocks, 3-track upgrades, and skins.
- **Mode-internal currencies (preserved)**: Mode 2 **京钞** (`jingchao`) and Mode 4 **专送运费** (`courierFunds`) remain independent working-capital economies. Mode 4 persistent rigs have zero wear on normal shifts and charge an accident-only repair fee (`15%` of current-level rig cost per equipped rig, rounded to `¥10`, balance floored at `¥0`) when the hull is destroyed.
- **Direct mode settlement**: All 3 active modes settle `skyCoins` on run completion anchored to `TARGET_VPM = 100 航券/min` with a `±18%` cross-mode fairness envelope (`VPM_TOLERANCE_RATIO = 0.18`).
- **Zero-AFK + Anti-Micro-Session Enforcement**: Zero-activity or non-positive-duration runs settle `0 航券`. `capSettlementToDurationEnvelope` bounds `direct + estimated exchange` VPM within `TARGET_VPM * tierMult * 1.17` across all durations while leaving nominal runs untouched.
- **Free Flight (`free-flight`)**: `0` time-based farming; allows free trial flights of all 8 aircraft; awards non-repeatable first-discovery bonuses.

### Cross-Mode Difficulty Alignment

| Tier | Rec. Level | Mult | Target VPM | Express | Expedition | Courier |
| --- | --- | --- | --- | --- | --- | --- |
| Tier 1 | Lv.1+ | `1.00×` | `100 / min` | `standard` (标准航线) | `hutong_knife` (胡同跑刀场) | `morning_core` (早高峰·内城) |
| Tier 2 | Lv.3+ | `1.45×` | `145 / min` | `gale` (疾风特快) | `ring_expedition` (五环进阶场) | `noon_ring` (午高峰·环城) |
| Tier 3 | Lv.5 | `2.00×` | `200 / min` | `apex` (雷雪决战) | `classified_beijing` (绝密京城场) | `storm_greater` (暴雨夜班·全境) |

### Controlled One-Way Overflow Exchange

| Source | Exchange Rate | Reserve Floor | Per-Tx Cap | Conservation Guarantee |
| --- | --- | --- | --- | --- |
| `jingchao` → `skyCoins` | `20,000 : 1` | `100,000` 京钞 | `500` 航券 | Steps capped by `SKY_COINS_MAX - skyCoins`; never burns source currency at cap. |
| `courierFunds` → `skyCoins` | `100 : 1` | `1,000` 运费 | `500` 航券 | Steps capped by `SKY_COINS_MAX - skyCoins`; never drops below reserve floor. |

### One-Time Discovery Bonuses

- **Landmarks (38)**: core `20`, mid_ring `30`, outer `45` 航券.
- **Hidden Enclaves (2)**: `150` 航券 each.
- **Museum First-Extraction (32)**: green `20`, blue `35`, purple `60`, gold `100`, red `180` 航券.

## Progression & Pricing

### Aircraft Unlocks (Formula-Derived via `deriveAircraftUnlockPrice`)

| Aircraft | Tier | Target Cumulative Hr | Price (航券) | Max Upgrades (9 steps) |
| --- | --- | --- | --- | --- |
| `swallow-kite` | starter | `0.00h` | `0` | `7,500` |
| `red-biplane` | starter | `0.00h` | `0` | `7,500` |
| `pigeon-jet` | mid | `0.27h` | `1,300` | `8,550` |
| `dragonfly-heli` | mid | `0.57h` | `1,600` | `8,550` |
| `imperial-crane` | mid | `0.97h` | `2,200` | `8,550` |
| `maglev-dart` | flagship | `1.57h` | `3,500` | `9,750` |
| `rocket-pulse` | flagship | `2.27h` | `4,400` | `9,750` |
| `mech-ornithopter` | flagship | `3.12h` | `5,700` | `9,750` |

### 3-Track Upgrades & Skins

- **Tracks**: `propulsion` (推进), `airframe` (气动), `avionics` (航电), each Lv `0..3` (9 total steps/aircraft).
- **Composite `aircraftLevel` (`1..5`)**: step thresholds `[0, 2, 4, 7, 9]`.
- **Track Step Costs (Lv 1 / 2 / 3)**: starter `350 / 750 / 1,400`, mid `400 / 850 / 1,600`, flagship `450 / 1,000 / 1,800`. Marginal power-per-coin decreases strictly across Lv `1 → 2 → 3`.
- **Skins (24)**: `default` free with aircraft; `epic` `800 / 1,000 / 1,200`; `legendary` `1,800 / 2,200 / 2,600` (requires `aircraftLevel >= 5` or aircraft mastered).
- **Total Completion Sink**: `18,700` (aircraft) + `69,900` (upgrades) + `26,200` (skins) = `114,800` 航券.

## Unified Stat Pipeline & Safety Envelopes

`resolveAircraftBuild` executes 5 deterministic stages:
1. **Base Stats** (`src/data/aircraft.ts`)
2. **Meta Track Bonuses** bounded by `META_GROWTH_CAPS`: speed `≤ +10%`, boost cap/regen `≤ +18%`, skill CD `≤ -18%`, pickup/delivery `≤ +15%`, payload weight `≤ +18%`, airframe hull `≤ +1`.
3. **Mode Adapter**: Express difficulty contract, Expedition cargo/safebox/gear, Courier grid/slots/thermo/shock/rigs, or Free Flight sandbox overrides (`skillCooldown = 0`, all altitudes unlocked).
4. **Optional Run Relics** (omitted in live `FlightState` so `physics.ts` applies relics once without double-counting; folded via `softCapMultiplier` during matrix audits).
5. **Hard Safety Clamps (`SAFETY_CLAMPS`)**: `maxHull [1..7]`, `cruiseSpeed [48..125]`, `boostSpeed [90..250]`, `turnRate [2.0..5.2]`, `skillCooldownScale [0.45..1.0]`, `effectiveSkillCooldownSec >= 2.5s` (active modes), `expedition.maxWeight [18..85]`, `courier.maxWeightKg [24..110]`, `thermoDecayMult [0.45..1.0]`, `fragileShockMult [0.45..1.0]`.

**Identity Preservation**: Strict pairwise stat orderings across all 8 aircraft at Lv.1 (`cruiseSpeed`, `boostSpeed`, `turnRate`, `expedition.maxWeight`, `courier.maxWeightKg`) remain invariant at Lv.5 and under max buff loads.

## Persistence & Runtime Hooks

- `PersistedProgress.economy` (`src/game/storage.ts`) persists `EconomyState`; `unlockedAircraft` mirrors `economy.unlockedAircraft`. Legacy saves without `economy` auto-migrate via `migrateLegacyProgressToEconomy`.
- `GameControllerApi` (`src/game/controller.ts`) exposes `purchaseAircraft`, `upgradeAircraftTrack`, `purchaseSkin`, `exchangeJingchaoToSkyCoins`, `exchangeCourierFundsToSkyCoins`, and `setExpressDifficulty`.
- Dev-only debug helper: `window.__GAME_DEBUG__.grantSkyCoins(amount)`.

## Verification Gates

Run inside `games/sky-beijing`:

```bash
pnpm balance:report   # Prints pricing, VPM matrix, identity checks, and 5-archetype Monte Carlo report
pnpm test -- --run    # Runs formal invariants, 256-build matrix, Monte Carlo simulations, and game tests
npx tsc --noEmit      # Full TypeScript typecheck
```

### Verification Suites

- `src/balance/balance.formal.test.ts` — No-arbitrage proof (all 16 Expedition gear loadouts, Courier rigs, micro-session/early-extract/suicide-safebox blocks), cross-mode VPM fairness & risk-adjusted tier monotonicity, pricing/marginal-value monotonicity, zero-currency bankruptcy recovery proof, and 600-op conservation fuzzing.
- `src/balance/balance.matrix.test.ts` — Exhaustive `8 aircraft × 4 upgrade profiles × 4 modes × baseline/max buffs` (256 builds) clamp checks, `META_GROWTH_CAPS` enforcement, and pairwise Identity Preservation Theorem.
- `src/balance/balance.simulation.test.ts` — Seeded Monte Carlo simulations (`40 trials × 5 personas = 200 journeys`, 0h→12h & 15h completion): asserts `0%` bankruptcy, first new craft P50 `0.20h–0.50h`, all 8 craft `2.0h–4.5h`, bounded cross-persona VPM spread (`≤ 1.45×`), and zero inflation runaway.
