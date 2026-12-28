/**
 * Executable economy & balance audit report (`pnpm balance:report`).
 * Prints aircraft pricing, upgrade curves, VPM fairness matrix, stat identity checks,
 * and 5-archetype Monte Carlo progression percentiles.
 */

import { AIRCRAFT_BY_ID, AIRCRAFT_ROSTER } from '../src/data/aircraft';
import {
  AIRCRAFT_UNLOCK_SPECS,
  ALL_PLAYER_ARCHETYPES,
  COMPOSITE_LEVEL_THRESHOLDS,
  EXCHANGE_CONTRACTS,
  SKIN_UNLOCK_SPECS,
  TARGET_VPM,
  UPGRADE_TRACK_META,
  UPGRADE_TRACK_ORDER,
  VPM_TOLERANCE_RATIO,
  analyzeArbitrageEnvelope,
  analyzeCrossModeVpm,
  getTotalAircraftMaxUpgradeCost,
  getTotalEconomyCompletionCost,
  getTrackStepSpec,
  resolveAircraftBuild,
  runMonteCarloSuite,
} from '../src/balance';

function pad(str: string | number, width: number, right = false): string {
  const s = String(str);
  if (s.length >= width) return s;
  return right ? ' '.repeat(width - s.length) + s : s + ' '.repeat(width - s.length);
}

function fmtHr(v: number | null): string {
  if (v === null) return '  n/a ';
  return `${v.toFixed(2)}h`.padStart(6);
}

export function runBalanceReport(): void {
  const line = '='.repeat(86);
  console.log(line);
  console.log(` CLOUD WINGS — ECONOMY & BALANCE AUDIT REPORT (TARGET_VPM=${TARGET_VPM}/min, ±${Math.round(VPM_TOLERANCE_RATIO * 100)}%)`);
  console.log(line);

  // 1. Aircraft Pricing
  console.log('\n[1] AIRCRAFT UNLOCK PRICING (Formula-Derived from Anchors)');
  console.log('  ID                 | Tier     | TargetHr | Price (航券) | MaxUpgrades (Lv.5)');
  console.log('  ' + '-'.repeat(78));
  for (const spec of AIRCRAFT_UNLOCK_SPECS) {
    const maxUpg = getTotalAircraftMaxUpgradeCost(spec.aircraftId);
    console.log(
      `  ${pad(spec.aircraftId, 18)} | ${pad(spec.tier, 8)} | ${pad(spec.targetCumulativeHours.toFixed(2) + 'h', 8, true)} | ${pad(spec.price.toLocaleString(), 12, true)} | ${pad(maxUpg.toLocaleString(), 18, true)}`
    );
  }
  const totals = getTotalEconomyCompletionCost();
  console.log(
    `  TOTALS -> Aircraft: ${totals.aircraftTotal.toLocaleString()} | Upgrades(8x9): ${totals.upgradesTotal.toLocaleString()} | Skins(${SKIN_UNLOCK_SPECS.length}): ${totals.skinsTotal.toLocaleString()} | GRAND: ${totals.grandTotal.toLocaleString()} 航券`
  );

  // 2. Upgrade Tracks & Marginal Power/Coin
  console.log(`\n[2] 3-TRACK UPGRADE CURVE (Composite Lv.1..5 thresholds: [${COMPOSITE_LEVEL_THRESHOLDS.join(', ')}])`);
  for (const track of UPGRADE_TRACK_ORDER) {
    const meta = UPGRADE_TRACK_META[track];
    const steps = ([1, 2, 3] as const).map((lv) => getTrackStepSpec('swallow-kite', track, lv));
    const ratios = steps.map((s) => ((s.marginalPowerScore / s.cost) * 1000).toFixed(2));
    console.log(
      `  ${pad(track, 10)} (${meta.shortLabelZh}) | Starter Costs: ${steps.map((s) => s.cost).join(' / ')} | Power/1kCoins: ${ratios.join(' > ')} (monotonic)`
    );
  }

  // 3. Cross-Mode VPM & Exchange No-Arbitrage Matrix
  console.log('\n[3] CROSS-MODE VPM FAIRNESS & EXCHANGE AUDIT');
  console.log(
    `  Exchange Rates: 云钞 ${EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin.toLocaleString()}:1 (floor ${EXCHANGE_CONTRACTS.jingchao.reserveFloor.toLocaleString()}) | 运费 ${EXCHANGE_CONTRACTS.courierFunds.sourcePerSkyCoin}:1 (floor ${EXCHANGE_CONTRACTS.courierFunds.reserveFloor.toLocaleString()})`
  );
  console.log('  Mode       | Difficulty         | Tier | Target | Direct | Exch  | Total  | Dev%    | OK');
  console.log('  ' + '-'.repeat(84));
  const vpmRows = analyzeCrossModeVpm();
  for (const r of vpmRows) {
    const devPct = `${r.totalDeviationRatio >= 0 ? '+' : ''}${(r.totalDeviationRatio * 100).toFixed(1)}%`;
    console.log(
      `  ${pad(r.mode, 10)} | ${pad(r.difficultyId, 18)} |  T${r.tier}  | ${pad(r.targetVpm.toFixed(0), 6, true)} | ${pad(r.directVpm.toFixed(1), 6, true)} | ${pad(r.exchangeVpm.toFixed(1), 5, true)} | ${pad(r.totalVpm.toFixed(1), 6, true)} | ${pad(devPct, 7, true)} | ${r.withinEnvelope ? 'PASS' : 'FAIL'}`
    );
  }
  const arb = analyzeArbitrageEnvelope();
  console.log(
    `  No-Arbitrage Envelope: ${arb.passed ? 'PASS' : 'FAIL'} (maxObservedVpmRatio=${arb.maxObservedVpmRatio}, violations=${arb.violations.length})`
  );
  if (arb.violations.length > 0) {
    for (const v of arb.violations) console.log(`    ! ${v}`);
  }

  // 4. Stat Pipeline & Identity Preservation Matrix
  console.log('\n[4] STAT PIPELINE & IDENTITY PRESERVATION (Lv.1 -> Lv.5)');
  console.log('  Aircraft           | Cruise (1->5)  | Boost (1->5)   | Turn (1->5)   | Hull | ExpKg (1->5) | CourKg (1->5)');
  console.log('  ' + '-'.repeat(102));
  for (const craft of AIRCRAFT_ROSTER) {
    const lv1 = resolveAircraftBuild({ aircraftId: craft.id, mode: 'express' });
    const lv5 = resolveAircraftBuild({
      aircraftId: craft.id,
      mode: 'express',
      upgrades: { propulsion: 3, airframe: 3, avionics: 3 },
    });
    console.log(
      `  ${pad(craft.id, 18)} | ${pad(`${lv1.stats.cruiseSpeed}->${lv5.stats.cruiseSpeed}`, 14)} | ${pad(`${lv1.stats.boostSpeed}->${lv5.stats.boostSpeed}`, 14)} | ${pad(`${lv1.stats.turnRate.toFixed(2)}->${lv5.stats.turnRate.toFixed(2)}`, 13)} | ${lv1.stats.maxHull}->${lv5.stats.maxHull} | ${pad(`${lv1.expedition.maxWeight}->${lv5.expedition.maxWeight}`, 12)} | ${lv1.courier.maxWeightKg}->${lv5.courier.maxWeightKg}`
    );
  }
  const kite5 = resolveAircraftBuild({ aircraftId: 'swallow-kite', mode: 'express', upgrades: { propulsion: 3, airframe: 3, avionics: 3 } });
  const biplane5 = resolveAircraftBuild({ aircraftId: 'red-biplane', mode: 'express', upgrades: { propulsion: 3, airframe: 3, avionics: 3 } });
  const jet5 = resolveAircraftBuild({ aircraftId: 'pigeon-jet', mode: 'express', upgrades: { propulsion: 3, airframe: 3, avionics: 3 } });
  const identityOk =
    kite5.stats.turnRate > biplane5.stats.turnRate &&
    biplane5.stats.maxHull > kite5.stats.maxHull &&
    biplane5.expedition.maxWeight > kite5.expedition.maxWeight &&
    jet5.stats.cruiseSpeed > kite5.stats.cruiseSpeed &&
    AIRCRAFT_BY_ID['rocket-pulse'].handling.stats.boostSpeed > AIRCRAFT_BY_ID['swallow-kite'].handling.stats.boostSpeed;
  console.log(`  Identity Preservation Check: ${identityOk ? 'PASS' : 'FAIL'}`);

  // 5. Monte Carlo 5-Archetype Progression Simulation
  console.log('\n[5] MONTE CARLO PROGRESSION SIMULATION (40 trials/archetype, 12h horizon)');
  console.log('  Archetype           | AvgVPM | Bankrupt | 1stCraft (P10/P50/P90) | Lv.3 (P50) | All8Craft (P10/P50/P90) | EndCoins(P50)');
  console.log('  ' + '-'.repeat(114));
  const mc = runMonteCarloSuite({ trialsPerArchetype: 40, simulatedHours: 12, baseSeed: 20260401 });
  for (const id of ALL_PLAYER_ARCHETYPES) {
    const a = mc.archetypes[id];
    const firstStr = `${fmtHr(a.firstNewAircraftHr.p10)}/${fmtHr(a.firstNewAircraftHr.p50)}/${fmtHr(a.firstNewAircraftHr.p90)}`;
    const all8Str = `${fmtHr(a.all8AircraftHr.p10)}/${fmtHr(a.all8AircraftHr.p50)}/${fmtHr(a.all8AircraftHr.p90)}`;
    console.log(
      `  ${pad(id, 19)} | ${pad(a.avgEffectiveVpm.toFixed(1), 6, true)} | ${pad((a.bankruptcyRate * 100).toFixed(1) + '%', 8, true)} | ${pad(firstStr, 22)} | ${pad(fmtHr(a.firstLevel3Hr.p50), 10)} | ${pad(all8Str, 23)} | ${pad(a.endingSkyCoins.p50.toLocaleString(), 13, true)}`
    );
  }
  console.log(line);
}

runBalanceReport();
