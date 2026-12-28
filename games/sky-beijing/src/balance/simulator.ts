/**
 * Deterministic & Monte Carlo economy/progression simulator, cross-mode VPM fairness
 * analyzer, and exhaustive no-arbitrage auditor across 5 distinct player archetypes (0h..15h).
 */

import { ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { COURIER_RIGS, COURIER_SHIFT_BY_ID } from '../data/courierCatalog';
import { LOOT_TABLE } from '../data/expeditionLoot';
import { INITIAL_EXPEDITION_JINGCHAO, RAID_DIFFICULTY_BY_ID, TACTICAL_GEAR_LIST } from '../data/expeditionZones';
import { BEIJING_ENCLAVES, LANDMARKS } from '../data/landmarks';
import type {
  AircraftId,
  ArbitrageAuditResult,
  ArchetypeMonteCarloSummary,
  ArchetypeSimulationResult,
  CourierRigId,
  CourierShiftId,
  EconomyState,
  ExpressDifficultyId,
  MonteCarloSuiteSummary,
  PercentileTriple,
  PlayerArchetypeId,
  RaidDifficultyId,
  SimulationMilestoneHours,
  UpgradeTrackId,
  VpmAuditRow,
} from '../types';
import { DIFFICULTY_TIER_ANCHORS, EXCHANGE_CONTRACTS, TARGET_VPM, UPGRADE_TRACK_ORDER, VPM_TOLERANCE_RATIO } from './anchors';
import {
  COURIER_SHIFT_TIER,
  EXPEDITION_DIFFICULTY_TIER,
  EXPEDITION_REFERENCE_HAUL,
  EXPRESS_DIFFICULTIES,
  applyRunEconomySettlement,
  exchangeCourierFundsToSkyCoins,
  exchangeJingchaoToSkyCoins,
  settleCourierShiftSkyCoins,
  settleExpeditionRunSkyCoins,
  settleExpressRunSkyCoins,
  settleFreeFlightSkyCoins,
} from './modeContracts';
import {
  AIRCRAFT_UNLOCK_SPECS,
  SKIN_UNLOCK_SPECS,
  createDefaultEconomyState,
  getAircraftCompositeLevel,
  getTrackUpgradeCost,
  isAircraftUnlocked,
  purchaseAircraft,
  purchaseSkin,
  upgradeAircraftTrack,
} from './progression';

export const ALL_PLAYER_ARCHETYPES: readonly PlayerArchetypeId[] = [
  'express_only',
  'expedition_greedy',
  'expedition_cautious',
  'courier_specialist',
  'balanced_multi',
] as const;

/** Deterministic Mulberry32 PRNG for reproducible balance reports & verifier tests. */
export function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeVpmRow(
  mode: VpmAuditRow['mode'],
  difficultyId: string,
  tier: VpmAuditRow['tier'],
  directVpm: number,
  exchangeVpm: number
): VpmAuditRow {
  const targetVpm = DIFFICULTY_TIER_ANCHORS[tier].targetVpm;
  const totalVpm = directVpm + exchangeVpm;
  const directDev = (directVpm - targetVpm) / targetVpm;
  const totalDev = (totalVpm - targetVpm) / targetVpm;
  return {
    mode, difficultyId, tier, targetVpm,
    directVpm: Number(directVpm.toFixed(2)),
    exchangeVpm: Number(exchangeVpm.toFixed(2)),
    totalVpm: Number(totalVpm.toFixed(2)),
    directDeviationRatio: Number(directDev.toFixed(4)),
    totalDeviationRatio: Number(totalDev.toFixed(4)),
    withinEnvelope: Math.abs(directDev) <= VPM_TOLERANCE_RATIO && Math.abs(totalDev) <= VPM_TOLERANCE_RATIO,
  };
}

/** Evaluates nominal direct & exchange-augmented VPM across all 3 active modes × 3 tiers. */
export function analyzeCrossModeVpm(): VpmAuditRow[] {
  const rows: VpmAuditRow[] = [];

  for (const diff of EXPRESS_DIFFICULTIES) {
    const durMin = diff.expectedDurationSec / 60;
    const res = settleExpressRunSkyCoins({
      difficultyId: diff.id, deliveries: 10, victory: true,
      score: Math.round(22_000 * diff.scoreMult), maxCombo: 7, precisionDeliveries: 5,
      durationSec: diff.expectedDurationSec,
    });
    rows.push(makeVpmRow('express', diff.id, diff.tier, res.directSkyCoins / durMin, 0));
  }

  const expRuns: readonly { id: RaidDifficultyId; gross: number; gear: number; red: number }[] = [
    { id: 'hutong_knife', gross: EXPEDITION_REFERENCE_HAUL.hutong_knife, gear: 0, red: 0 },
    { id: 'ring_expedition', gross: EXPEDITION_REFERENCE_HAUL.ring_expedition, gear: 85_000, red: 1 },
    { id: 'classified_beijing', gross: EXPEDITION_REFERENCE_HAUL.classified_beijing, gear: 235_000, red: 1 },
  ];
  for (const r of expRuns) {
    const diff = RAID_DIFFICULTY_BY_ID[r.id];
    const durMin = diff.durationSec / 60;
    const res = settleExpeditionRunSkyCoins({
      difficultyId: r.id, extracted: true, extractedValue: r.gross,
      keptItemCount: 5, redExtractedCount: r.red, durationSec: diff.durationSec,
    });
    const netJingchao = Math.max(0, r.gross - diff.entryFee - r.gear);
    const exVpm = netJingchao / EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin / durMin;
    rows.push(makeVpmRow('expedition', r.id, EXPEDITION_DIFFICULTY_TIER[r.id], res.directSkyCoins / durMin, exVpm));
  }

  const courierRuns: readonly { id: CourierShiftId; payout: number }[] = [
    { id: 'morning_core', payout: 2_600 },
    { id: 'noon_ring', payout: 5_200 },
    { id: 'storm_greater', payout: 9_200 },
  ];
  for (const r of courierRuns) {
    const shift = COURIER_SHIFT_BY_ID[r.id];
    const durMin = shift.durationSec / 60;
    const res = settleCourierShiftSkyCoins({
      shiftId: r.id, passed: true, deliveredCount: shift.targetOrders,
      totalPayout: r.payout, finalRating: 4.5, durationSec: shift.durationSec,
    });
    const exVpm = r.payout / EXCHANGE_CONTRACTS.courierFunds.sourcePerSkyCoin / durMin;
    rows.push(makeVpmRow('courier', r.id, COURIER_SHIFT_TIER[r.id], res.directSkyCoins / durMin, exVpm));
  }

  return rows;
}

/** Exhaustively checks zero-exploit / no-arbitrage envelopes across all modes & exchange paths. */
export function analyzeArbitrageEnvelope(): ArbitrageAuditResult {
  const violations: string[] = [];
  let maxObservedVpmRatio = 0;

  for (const row of analyzeCrossModeVpm()) {
    maxObservedVpmRatio = Math.max(maxObservedVpmRatio, row.totalVpm / row.targetVpm);
    if (!row.withinEnvelope) {
      violations.push(`${row.mode}/${row.difficultyId} totalVpm=${row.totalVpm} outside ±${Math.round(VPM_TOLERANCE_RATIO * 100)}% of ${row.targetVpm}`);
    }
  }

  if (settleFreeFlightSkyCoins(3600).directSkyCoins !== 0) violations.push('free-flight yielded time farming skyCoins');
  if (settleExpressRunSkyCoins({ difficultyId: 'apex', deliveries: 0, victory: false, score: 0, maxCombo: 0, precisionDeliveries: 0, durationSec: 180 }).directSkyCoins !== 0) {
    violations.push('express zero-delivery AFK yielded non-zero skyCoins');
  }
  if (settleExpeditionRunSkyCoins({ difficultyId: 'classified_beijing', extracted: true, extractedValue: 0, keptItemCount: 0, redExtractedCount: 0, durationSec: 60 }).directSkyCoins !== 0) {
    violations.push('expedition empty-extract yielded non-zero skyCoins');
  }
  if (settleCourierShiftSkyCoins({ shiftId: 'storm_greater', passed: false, deliveredCount: 0, totalPayout: 0, finalRating: 5.0, durationSec: 270 }).directSkyCoins !== 0) {
    violations.push('courier zero-order AFK yielded non-zero skyCoins');
  }

  const microExp = settleExpeditionRunSkyCoins({ difficultyId: 'hutong_knife', extracted: true, extractedValue: 22_000, keptItemCount: 1, redExtractedCount: 0, durationSec: 45 });
  const microExpVpm = (microExp.directSkyCoins + 22_000 / EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin) / 0.75;
  if (microExpVpm > TARGET_VPM * (1 + VPM_TOLERANCE_RATIO)) violations.push(`expedition micro-extract VPM=${microExpVpm.toFixed(1)}`);

  const microCour = settleCourierShiftSkyCoins({ shiftId: 'morning_core', passed: false, deliveredCount: 1, totalPayout: 360, finalRating: 4.8, durationSec: 42 });
  const microCourVpm = (microCour.directSkyCoins + 360 / EXCHANGE_CONTRACTS.courierFunds.sourcePerSkyCoin) / 0.7;
  if (microCourVpm > TARGET_VPM * (1 + VPM_TOLERANCE_RATIO)) violations.push(`courier early-quit VPM=${microCourVpm.toFixed(1)}`);

  const baseEcon = createDefaultEconomyState();
  if (exchangeJingchaoToSkyCoins(baseEcon, EXCHANGE_CONTRACTS.jingchao.reserveFloor, 20_000).ok) violations.push('jingchao exchange violated reserve floor');
  if (exchangeCourierFundsToSkyCoins(baseEcon, EXCHANGE_CONTRACTS.courierFunds.reserveFloor, 100).ok) violations.push('courierFunds exchange violated reserve floor');

  return { passed: violations.length === 0, maxObservedVpmRatio: Number(maxObservedVpmRatio.toFixed(4)), violations };
}

export interface SimulateJourneyOptions {
  seed?: number;
  simulatedHours?: number;
}

const ORDERED_UNLOCK_IDS = AIRCRAFT_UNLOCK_SPECS.filter((s) => s.price > 0).map((s) => s.aircraftId);
const MID_AIRCRAFT_IDS = AIRCRAFT_UNLOCK_SPECS.filter((s) => s.tier === 'mid').map((s) => s.aircraftId);

function findLowestTrack(state: EconomyState, craftId: AircraftId): UpgradeTrackId | null {
  let best: UpgradeTrackId | null = null;
  let bestLv = 99;
  for (const track of UPGRADE_TRACK_ORDER) {
    const lv = state.aircraftUpgrades[craftId][track];
    if (lv < 3 && lv < bestLv) { bestLv = lv; best = track; }
  }
  return best;
}

function getBestUnlockedLevel(state: EconomyState): number {
  let best = 1;
  for (const id of state.unlockedAircraft) {
    const lv = getAircraftCompositeLevel(state, id);
    if (lv > best) best = lv;
  }
  return best;
}

function spendSkyCoinsSmartly(
  state: EconomyState,
  primaryCraft: AircraftId
): { state: EconomyState; spent: number; primaryCraft: AircraftId } {
  let cur = state;
  let spent = 0;
  let main = primaryCraft;

  for (let guard = 0; guard < 64; guard++) {
    const mainLv = getAircraftCompositeLevel(cur, main);
    const unlocked = cur.unlockedAircraft.length;

    if (unlocked === 2) {
      const res = purchaseAircraft(cur, ORDERED_UNLOCK_IDS[0]);
      if (!res.ok) break;
      cur = res.state; spent += res.spent; main = ORDERED_UNLOCK_IDS[0];
      continue;
    }
    if (mainLv < 3) {
      const t = findLowestTrack(cur, main);
      const res = t ? upgradeAircraftTrack(cur, main, t) : null;
      if (!res?.ok) break;
      cur = res.state; spent += res.spent;
      continue;
    }
    const nextLocked = ORDERED_UNLOCK_IDS.find((id) => !isAircraftUnlocked(cur, id));
    if (nextLocked && (unlocked < 5 || mainLv >= 5)) {
      const res = purchaseAircraft(cur, nextLocked);
      if (!res.ok) break;
      cur = res.state; spent += res.spent;
      continue;
    }
    if (mainLv < 5) {
      const t = findLowestTrack(cur, main);
      const res = t ? upgradeAircraftTrack(cur, main, t) : null;
      if (!res?.ok) break;
      cur = res.state; spent += res.spent;
      continue;
    }
    if (nextLocked) {
      const res = purchaseAircraft(cur, nextLocked);
      if (!res.ok) break;
      cur = res.state; spent += res.spent;
      continue;
    }

    let acted = false;
    for (const id of ALL_AIRCRAFT_IDS) {
      const t = findLowestTrack(cur, id);
      if (!t) continue;
      const cost = getTrackUpgradeCost(id, t, cur.aircraftUpgrades[id][t]);
      if (cost !== null && cur.skyCoins >= cost) {
        const res = upgradeAircraftTrack(cur, id, t);
        if (res.ok) { cur = res.state; spent += res.spent; acted = true; break; }
      }
    }
    if (acted) continue;

    for (const rule of SKIN_UNLOCK_SPECS) {
      if (rule.isDefault || cur.unlockedSkins.includes(rule.skinId)) continue;
      const res = purchaseSkin(cur, rule.skinId, []);
      if (res.ok) { cur = res.state; spent += res.spent; acted = true; break; }
    }
    if (!acted) break;
  }

  return { state: cur, spent, primaryCraft: main };
}

export function simulatePlayerJourney(
  archetype: PlayerArchetypeId,
  options: SimulateJourneyOptions = {}
): ArchetypeSimulationResult {
  const seed = options.seed ?? 20260401;
  const rng = createSeededRng(seed);
  const simulatedHours = Math.max(1, options.simulatedHours ?? 12);
  const maxMinutes = simulatedHours * 60;

  let economy = createDefaultEconomyState();
  let primaryCraft: AircraftId = 'swallow-kite';
  let jingchao = INITIAL_EXPEDITION_JINGCHAO;
  let courierFunds = 600;
  let completedCourierShifts = 0;
  const rigLevels: Record<CourierRigId, number> = {
    cargo_expander: 0, thermo_liner: 0, gyro_cradle: 0,
    heavy_thruster: 0, smart_dispatch: 0, quick_winch: 0,
  };

  const seenLandmarks = new Set<string>();
  const seenEnclaves = new Set<string>();
  const seenMuseum = new Set<string>();
  let elapsedMin = 0;
  let runsCompleted = 0;
  let bankruptcies = 0;
  let totalSkyCoinsEarned = 0;
  let totalSkyCoinsSpent = 0;

  const milestones: SimulationMilestoneHours = {
    firstNewAircraftHr: null, firstLevel3Hr: null, firstLevel5Hr: null,
    allMidAircraftHr: null, all8AircraftHr: null, fullCompletionHr: null,
  };

  const sampleDiscoveries = (tries: number, allowEnclave: boolean) => {
    const lms: string[] = [];
    const encs: string[] = [];
    for (let i = 0; i < tries; i++) {
      const rem = LANDMARKS.filter((l) => !seenLandmarks.has(l.id));
      if (rem.length === 0) break;
      if (rng() < 0.45) {
        const picked = rem[Math.floor(rng() * rem.length)];
        seenLandmarks.add(picked.id);
        lms.push(picked.id);
      }
    }
    if (allowEnclave && seenEnclaves.size < BEIJING_ENCLAVES.length && rng() < 0.08) {
      const rem = BEIJING_ENCLAVES.filter((e) => !seenEnclaves.has(e.id));
      if (rem.length > 0) { seenEnclaves.add(rem[0].id); encs.push(rem[0].id); }
    }
    return { lms, encs };
  };

  while (elapsedMin < maxMinutes) {
    const activeLv = getBestUnlockedLevel(economy);
    let mode: 'express' | 'expedition' | 'courier' | 'free-flight' = 'express';
    if (archetype === 'expedition_greedy' || archetype === 'expedition_cautious') mode = 'expedition';
    else if (archetype === 'courier_specialist') mode = 'courier';
    else if (archetype === 'balanced_multi') {
      const r = rng();
      mode = r < 0.34 ? 'express' : r < 0.66 ? 'expedition' : r < 0.95 ? 'courier' : 'free-flight';
    }

    if (mode === 'free-flight') {
      const durMin = 2.0 + rng() * 1.5;
      elapsedMin += durMin;
      const disc = sampleDiscoveries(3, true);
      const s = applyRunEconomySettlement(economy, {
        mode: 'free-flight', direct: settleFreeFlightSkyCoins(durMin * 60),
        newLandmarkIds: disc.lms, newEnclaveIds: disc.encs,
      });
      economy = s.state; totalSkyCoinsEarned += s.breakdown.totalSkyCoins;
    } else if (mode === 'express') {
      const diffId: ExpressDifficultyId = activeLv >= 5 ? 'apex' : activeLv >= 3 ? 'gale' : 'standard';
      const diff = EXPRESS_DIFFICULTIES.find((d) => d.id === diffId)!;
      const victory = rng() < (activeLv >= diff.recommendedLevel ? 0.84 : 0.62);
      const deliveries = victory ? 10 : Math.max(4, Math.floor(4 + rng() * 6));
      const durMin = (diff.expectedDurationSec / 60) * (victory ? 0.92 + rng() * 0.16 : 0.55 + rng() * 0.3);
      elapsedMin += durMin;
      const disc = sampleDiscoveries(1, false);
      const s = applyRunEconomySettlement(economy, {
        mode: 'express',
        direct: settleExpressRunSkyCoins({
          difficultyId: diffId, deliveries, victory,
          score: Math.round((deliveries / 10) * (18_000 + rng() * 10_000) * diff.scoreMult),
          maxCombo: Math.round(4 + rng() * 6),
          precisionDeliveries: Math.round(deliveries * (0.35 + rng() * 0.45)),
          durationSec: durMin * 60,
        }),
        newLandmarkIds: disc.lms, newEnclaveIds: disc.encs,
      });
      economy = s.state; totalSkyCoinsEarned += s.breakdown.totalSkyCoins;
    } else if (mode === 'expedition') {
      const greedy = archetype === 'expedition_greedy';
      let diffId: RaidDifficultyId = 'hutong_knife';
      if (greedy) {
        if (jingchao >= 600_000 && activeLv >= 4) diffId = 'classified_beijing';
        else if (jingchao >= 200_000 && activeLv >= 2) diffId = 'ring_expedition';
      } else {
        if (jingchao >= 800_000 && activeLv >= 5) diffId = 'classified_beijing';
        else if (jingchao >= 320_000 && activeLv >= 3) diffId = 'ring_expedition';
      }
      const diff = RAID_DIFFICULTY_BY_ID[diffId];
      const gearBudget = greedy && diffId !== 'hutong_knife'
        ? TACTICAL_GEAR_LIST[0].cost + TACTICAL_GEAR_LIST[2].cost
        : diffId === 'classified_beijing' ? TACTICAL_GEAR_LIST[0].cost : 0;
      const cost = diff.entryFee + (jingchao >= diff.entryFee + gearBudget ? gearBudget : 0);
      if (jingchao < cost) diffId = 'hutong_knife';
      const actualDiff = RAID_DIFFICULTY_BY_ID[diffId];
      jingchao = Math.max(0, jingchao - (diffId === 'hutong_knife' ? 0 : cost));

      const recLv = DIFFICULTY_TIER_ANCHORS[EXPEDITION_DIFFICULTY_TIER[diffId]].recommendedLevel;
      const surviveProb = Math.min(0.95, Math.max(0.5, (greedy ? 0.72 : 0.86) + (activeLv - recLv) * 0.06));
      const extracted = rng() < surviveProb;
      const refHaul = EXPEDITION_REFERENCE_HAUL[diffId];
      const extractedValue = Math.round(refHaul * (extracted ? 0.78 + rng() * 0.44 : 0.18 + rng() * 0.14));
      const redCount = extracted && rng() < (diffId === 'classified_beijing' ? 0.72 : diffId === 'ring_expedition' ? 0.35 : 0.08) ? 1 : 0;
      const durMin = (actualDiff.durationSec / 60) * (extracted ? 0.88 + rng() * 0.2 : 0.65 + rng() * 0.2);
      elapsedMin += durMin;
      jingchao += extractedValue;

      const newMuseum: string[] = [];
      if (extracted && seenMuseum.size < LOOT_TABLE.length && rng() < 0.35) {
        const rem = LOOT_TABLE.filter((i) => !seenMuseum.has(i.id));
        if (rem.length > 0) { const p = rem[Math.floor(rng() * rem.length)]; seenMuseum.add(p.id); newMuseum.push(p.id); }
      }
      const disc = sampleDiscoveries(1, diffId === 'classified_beijing');
      const s = applyRunEconomySettlement(economy, {
        mode: 'expedition',
        direct: settleExpeditionRunSkyCoins({
          difficultyId: diffId, extracted, extractedValue,
          keptItemCount: extracted ? 5 : 2, redExtractedCount: redCount, durationSec: durMin * 60,
        }),
        newLandmarkIds: disc.lms, newEnclaveIds: disc.encs, newMuseumItemIds: newMuseum,
      });
      economy = s.state; totalSkyCoinsEarned += s.breakdown.totalSkyCoins;

      const keepBuffer = activeLv >= 4 ? 750_000 : 300_000;
      if (jingchao > keepBuffer + EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin) {
        const ex = exchangeJingchaoToSkyCoins(economy, jingchao, jingchao - keepBuffer);
        if (ex.ok) { economy = ex.state; jingchao = ex.newSourceBalance; totalSkyCoinsEarned += ex.skyCoinsGained; }
      }
    } else {
      const shiftId: CourierShiftId =
        completedCourierShifts >= 2 && activeLv >= 5 ? 'storm_greater'
          : completedCourierShifts >= 1 && activeLv >= 3 ? 'noon_ring' : 'morning_core';
      const shift = COURIER_SHIFT_BY_ID[shiftId];
      const passed = rng() < 0.85;
      const deliveredCount = passed ? shift.targetOrders + (rng() < 0.35 ? 1 : 0) : Math.max(2, shift.targetOrders - 2);
      const totalPayout = Math.round(shift.targetEarnings * (passed ? 0.96 + rng() * 0.24 : 0.55 + rng() * 0.2));
      const finalRating = Number((passed ? 4.2 + rng() * 0.7 : 3.2 + rng() * 0.6).toFixed(1));
      elapsedMin += shift.durationSec / 60;
      courierFunds += totalPayout;
      if (passed) completedCourierShifts += 1;

      const disc = sampleDiscoveries(1, false);
      const s = applyRunEconomySettlement(economy, {
        mode: 'courier',
        direct: settleCourierShiftSkyCoins({
          shiftId, passed, deliveredCount, totalPayout, finalRating, durationSec: shift.durationSec,
        }),
        newLandmarkIds: disc.lms, newEnclaveIds: disc.encs,
      });
      economy = s.state; totalSkyCoinsEarned += s.breakdown.totalSkyCoins;

      let allRigsMaxed = true;
      for (const rig of COURIER_RIGS) {
        const lv = rigLevels[rig.id];
        if (lv < 3) {
          allRigsMaxed = false;
          if (courierFunds >= rig.costs[lv]) { courierFunds -= rig.costs[lv]; rigLevels[rig.id] = lv + 1; }
        }
      }
      if (allRigsMaxed && courierFunds > EXCHANGE_CONTRACTS.courierFunds.reserveFloor + 100) {
        const ex = exchangeCourierFundsToSkyCoins(economy, courierFunds, courierFunds - EXCHANGE_CONTRACTS.courierFunds.reserveFloor);
        if (ex.ok) { economy = ex.state; courierFunds = ex.newSourceBalance; totalSkyCoinsEarned += ex.skyCoinsGained; }
      }
    }

    runsCompleted += 1;
    if (!Number.isFinite(economy.skyCoins) || economy.skyCoins < 0 || !Number.isFinite(jingchao) || jingchao < 0) {
      bankruptcies += 1;
    }

    const spentRes = spendSkyCoinsSmartly(economy, primaryCraft);
    economy = spentRes.state; primaryCraft = spentRes.primaryCraft; totalSkyCoinsSpent += spentRes.spent;

    const hr = Number((elapsedMin / 60).toFixed(2));
    if (milestones.firstNewAircraftHr === null && economy.unlockedAircraft.length >= 3) milestones.firstNewAircraftHr = hr;
    if (milestones.firstLevel3Hr === null && economy.unlockedAircraft.some((id) => getAircraftCompositeLevel(economy, id) >= 3)) milestones.firstLevel3Hr = hr;
    if (milestones.firstLevel5Hr === null && economy.unlockedAircraft.some((id) => getAircraftCompositeLevel(economy, id) >= 5)) milestones.firstLevel5Hr = hr;
    if (milestones.allMidAircraftHr === null && MID_AIRCRAFT_IDS.every((id) => isAircraftUnlocked(economy, id))) milestones.allMidAircraftHr = hr;
    if (milestones.all8AircraftHr === null && economy.unlockedAircraft.length >= ALL_AIRCRAFT_IDS.length) milestones.all8AircraftHr = hr;
    if (
      milestones.fullCompletionHr === null &&
      economy.unlockedAircraft.length >= ALL_AIRCRAFT_IDS.length &&
      ALL_AIRCRAFT_IDS.every((id) => getAircraftCompositeLevel(economy, id) >= 5) &&
      economy.unlockedSkins.length >= SKIN_UNLOCK_SPECS.length
    ) {
      milestones.fullCompletionHr = hr;
    }
  }

  return {
    archetype, seed, simulatedHours, runsCompleted, bankruptcies,
    totalSkyCoinsEarned, totalSkyCoinsSpent, endingSkyCoins: economy.skyCoins,
    unlockedAircraftCount: economy.unlockedAircraft.length,
    maxedAircraftCount: ALL_AIRCRAFT_IDS.filter((id) => getAircraftCompositeLevel(economy, id) >= 5).length,
    unlockedSkinsCount: economy.unlockedSkins.length,
    effectiveAvgVpm: Number((totalSkyCoinsEarned / Math.max(1, elapsedMin)).toFixed(2)),
    milestones,
  };
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))].toFixed(2));
}

function nullablePercentiles(values: readonly (number | null)[]): PercentileTriple {
  const valid = values.filter((v): v is number => v !== null);
  return valid.length === 0 ? { p10: null, p50: null, p90: null } : { p10: percentile(valid, 0.1), p50: percentile(valid, 0.5), p90: percentile(valid, 0.9) };
}

export interface MonteCarloSuiteOptions {
  trialsPerArchetype?: number;
  simulatedHours?: number;
  baseSeed?: number;
}

export function runMonteCarloSuite(options: MonteCarloSuiteOptions = {}): MonteCarloSuiteSummary {
  const trialsPerArchetype = Math.max(1, Math.round(options.trialsPerArchetype ?? 40));
  const simulatedHours = Math.max(1, options.simulatedHours ?? 12);
  const baseSeed = options.baseSeed ?? 133700;
  const archetypes = {} as Record<PlayerArchetypeId, ArchetypeMonteCarloSummary>;

  for (let aIdx = 0; aIdx < ALL_PLAYER_ARCHETYPES.length; aIdx++) {
    const archetype = ALL_PLAYER_ARCHETYPES[aIdx];
    const results: ArchetypeSimulationResult[] = [];
    for (let t = 0; t < trialsPerArchetype; t++) {
      results.push(simulatePlayerJourney(archetype, { seed: baseSeed + aIdx * 10_000 + t * 97, simulatedHours }));
    }
    const bankruptTrials = results.filter((r) => r.bankruptcies > 0).length;
    archetypes[archetype] = {
      archetype, trials: trialsPerArchetype, simulatedHours,
      bankruptcyRate: Number((bankruptTrials / results.length).toFixed(4)),
      avgEffectiveVpm: Number((results.reduce((s, r) => s + r.effectiveAvgVpm, 0) / results.length).toFixed(2)),
      firstNewAircraftHr: nullablePercentiles(results.map((r) => r.milestones.firstNewAircraftHr)),
      firstLevel3Hr: nullablePercentiles(results.map((r) => r.milestones.firstLevel3Hr)),
      all8AircraftHr: nullablePercentiles(results.map((r) => r.milestones.all8AircraftHr)),
      endingSkyCoins: {
        p10: Math.round(percentile(results.map((r) => r.endingSkyCoins), 0.1)),
        p50: Math.round(percentile(results.map((r) => r.endingSkyCoins), 0.5)),
        p90: Math.round(percentile(results.map((r) => r.endingSkyCoins), 0.9)),
      },
      unlockedAircraftAtEnd: {
        p10: Math.round(percentile(results.map((r) => r.unlockedAircraftCount), 0.1)),
        p50: Math.round(percentile(results.map((r) => r.unlockedAircraftCount), 0.5)),
        p90: Math.round(percentile(results.map((r) => r.unlockedAircraftCount), 0.9)),
      },
    };
  }

  return { trialsPerArchetype, simulatedHours, archetypes };
}
