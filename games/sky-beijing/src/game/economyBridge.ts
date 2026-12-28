/**
 * Runtime Economy Bridge between `src/balance/*` pure economy/stat contracts
 * and `PersistedProgress` / `GameController` / `WorldDirector`.
 */

import {
  EXPRESS_DIFFICULTY_BY_ID,
  applyHideoutToExpeditionBuild,
  applyRunEconomySettlement,
  canUseAircraftInMode,
  cloneEconomyState,
  creditSkyCoins,
  exchangeCourierFundsToSkyCoins,
  exchangeJingchaoToSkyCoins,
  getAircraftCompositeLevel,
  isAircraftUnlocked,
  purchaseAircraft,
  purchaseSkin,
  resolveAircraftBuild,
  settleCourierShiftSkyCoins,
  settleExpeditionRunSkyCoins,
  settleExpressRunSkyCoins,
  settleFreeFlightSkyCoins,
  STARTER_AIRCRAFT_IDS,
  upgradeAircraftTrack,
} from '../balance';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { SKIN_BY_ID } from '../data/skins';
import type {
  AircraftId,
  CourierLoadoutConfig,
  CourierShiftSettlement,
  EconomyRewardLine,
  EconomySettlementBreakdown,
  EconomyTransactionResult,
  ExchangeTransactionResult,
  ExpressDifficultyId,
  GameMode,
  ResolvedAircraftBuild,
  SkinId,
  UpgradeTrackId,
} from '../types';
import type { ExpeditionRunSettlement } from './expedition/cargoGrid';
import type { ExpeditionRaidConfig } from './modes/types';
import { getSkillSpec } from './skills/registry';
import { cloneProgress, saveProgress } from './storage';
import type { PersistedProgress } from './types';

function syncUnlockedMirror(next: PersistedProgress): PersistedProgress {
  next.unlockedAircraft = [...next.economy.unlockedAircraft];
  if (!isAircraftUnlocked(next.economy, next.selectedAircraft)) {
    next.selectedAircraft = next.economy.unlockedAircraft[0] ?? STARTER_AIRCRAFT_IDS[0];
  }
  return next;
}

/** Resolves an aircraft ID that is legal to launch in the given mode (Free Flight allows trial of all 8). */
export function resolvePlayableAircraftForMode(
  progress: PersistedProgress,
  mode: GameMode,
  requestedId?: AircraftId
): AircraftId {
  const candidate =
    requestedId && AIRCRAFT_BY_ID[requestedId] ? requestedId : progress.selectedAircraft;
  if (canUseAircraftInMode(progress.economy, candidate, mode)) {
    return candidate;
  }
  if (canUseAircraftInMode(progress.economy, progress.selectedAircraft, mode)) {
    return progress.selectedAircraft;
  }
  return progress.economy.unlockedAircraft[0] ?? STARTER_AIRCRAFT_IDS[0];
}

/** Resolves Base + Meta + Mode Loadout stats (without in-run relics so physics.ts never double-counts). */
export function resolveRuntimeAircraftBuild(params: {
  progress: PersistedProgress;
  mode: GameMode;
  aircraftId: AircraftId;
  expressDifficultyId?: ExpressDifficultyId;
  raidConfig?: ExpeditionRaidConfig;
  courierConfig?: CourierLoadoutConfig;
}): ResolvedAircraftBuild {
  const { progress, mode, aircraftId, expressDifficultyId, raidConfig, courierConfig } = params;
  const craft = AIRCRAFT_BY_ID[aircraftId] ?? AIRCRAFT_BY_ID[STARTER_AIRCRAFT_IDS[0]];
  const baseSkillCd = getSkillSpec(craft.skillId).cooldownSec;
  const resolved = resolveAircraftBuild({
    aircraftId: craft.id,
    mode,
    upgrades: progress.economy.aircraftUpgrades[craft.id],
    expressDifficultyId: expressDifficultyId ?? progress.economy.selectedExpressDifficulty,
    raidDifficultyId: raidConfig?.difficultyId ?? progress.expeditionStash.lastDifficultyId,
    tacticalGearIds: raidConfig?.equippedGear ?? [],
    courierShiftId: courierConfig?.shiftId ?? progress.courierProfile.lastShiftId,
    courierRigLevels: progress.courierProfile.rigLevels,
    equippedCourierRigs: courierConfig?.equippedRigs ?? progress.courierProfile.lastEquippedRigs,
    baseSkillCooldownSec: baseSkillCd,
  });
  if (mode === 'expedition') {
    return {
      ...resolved,
      expedition: applyHideoutToExpeditionBuild(resolved.expedition, progress.expeditionStash.hideoutLevels),
    };
  }
  return resolved;
}

export function purchaseAircraftAndSave(
  current: PersistedProgress,
  aircraftId: AircraftId
): { progress: PersistedProgress; result: EconomyTransactionResult } {
  const result = purchaseAircraft(current.economy, aircraftId);
  if (!result.ok) return { progress: current, result };
  const next = cloneProgress(current);
  next.economy = result.state;
  syncUnlockedMirror(next);
  saveProgress(next);
  return { progress: next, result };
}

export function upgradeAircraftTrackAndSave(
  current: PersistedProgress,
  aircraftId: AircraftId,
  track: UpgradeTrackId
): { progress: PersistedProgress; result: EconomyTransactionResult } {
  const result = upgradeAircraftTrack(current.economy, aircraftId, track);
  if (!result.ok) return { progress: current, result };
  const next = cloneProgress(current);
  next.economy = result.state;
  saveProgress(next);
  return { progress: next, result };
}

export function purchaseSkinAndSave(
  current: PersistedProgress,
  skinId: SkinId
): { progress: PersistedProgress; result: EconomyTransactionResult } {
  const result = purchaseSkin(current.economy, skinId, current.masteredAircraft);
  if (!result.ok) return { progress: current, result };
  const next = cloneProgress(current);
  next.economy = result.state;
  const skin = SKIN_BY_ID[skinId];
  if (skin && AIRCRAFT_BY_ID[skin.aircraftId]) {
    next.selectedSkins[skin.aircraftId] = skinId;
  }
  saveProgress(next);
  return { progress: next, result };
}

export function exchangeJingchaoAndSave(
  current: PersistedProgress,
  requestedAmount?: number
): { progress: PersistedProgress; result: ExchangeTransactionResult } {
  const result = exchangeJingchaoToSkyCoins(
    current.economy,
    current.expeditionStash.jingchao,
    requestedAmount
  );
  if (!result.ok) return { progress: current, result };
  const next = cloneProgress(current);
  next.economy = result.state;
  next.expeditionStash.jingchao = result.newSourceBalance;
  saveProgress(next);
  return { progress: next, result };
}

export function exchangeCourierFundsAndSave(
  current: PersistedProgress,
  requestedAmount?: number
): { progress: PersistedProgress; result: ExchangeTransactionResult } {
  const result = exchangeCourierFundsToSkyCoins(
    current.economy,
    current.courierProfile.courierFunds,
    requestedAmount
  );
  if (!result.ok) return { progress: current, result };
  const next = cloneProgress(current);
  next.economy = result.state;
  next.courierProfile.courierFunds = result.newSourceBalance;
  saveProgress(next);
  return { progress: next, result };
}

export function setExpressDifficultyAndSave(
  current: PersistedProgress,
  difficultyId: ExpressDifficultyId
): PersistedProgress {
  if (!(difficultyId in EXPRESS_DIFFICULTY_BY_ID)) return current;
  if (current.economy.selectedExpressDifficulty === difficultyId) return current;
  const next = cloneProgress(current);
  next.economy = {
    ...cloneEconomyState(next.economy),
    selectedExpressDifficulty: difficultyId,
  };
  saveProgress(next);
  return next;
}

export function grantSkyCoinsAndSave(
  current: PersistedProgress,
  amount: number
): PersistedProgress {
  const next = cloneProgress(current);
  next.economy = creditSkyCoins(next.economy, amount);
  saveProgress(next);
  return next;
}

export function getActiveAircraftCompositeLevel(
  progress: PersistedProgress,
  aircraftId: AircraftId
) {
  return getAircraftCompositeLevel(progress.economy, aircraftId);
}

export interface RunEconomyBridgeInput {
  mode: GameMode;
  durationSec: number;
  score: number;
  maxCombo: number;
  deliveries: number;
  expressDifficultyId?: ExpressDifficultyId;
  expressVictory?: boolean;
  expressPrecisionDeliveries?: number;
  expeditionSettlement?: ExpeditionRunSettlement | null;
  courierSettlement?: CourierShiftSettlement | null;
  newLandmarkIds?: readonly string[];
  newEnclaveIds?: readonly string[];
  newMuseumItemIds?: readonly string[];
  /** Discovery reward lines already credited immediately mid-run (merged into summary without double-crediting). */
  preCreditedDiscoveryLines?: readonly EconomyRewardLine[];
}

export function settleRunEconomyAndSave(
  current: PersistedProgress,
  input: RunEconomyBridgeInput
): { progress: PersistedProgress; breakdown: EconomySettlementBreakdown } {
  let direct = settleFreeFlightSkyCoins(input.durationSec);
  if (input.mode === 'express') {
    direct = settleExpressRunSkyCoins({
      difficultyId: input.expressDifficultyId ?? current.economy.selectedExpressDifficulty,
      deliveries: input.deliveries,
      victory: Boolean(input.expressVictory),
      score: input.score,
      maxCombo: input.maxCombo,
      precisionDeliveries: input.expressPrecisionDeliveries ?? 0,
      durationSec: input.durationSec,
    });
  } else if (input.mode === 'expedition' && input.expeditionSettlement) {
    const s = input.expeditionSettlement;
    direct = settleExpeditionRunSkyCoins({
      difficultyId: s.difficultyId,
      extracted: s.extracted,
      extractedValue: s.totalExtractedValue,
      keptItemCount: s.keptItems.length,
      redExtractedCount: s.redExtractedCount,
      durationSec: input.durationSec,
    });
  } else if (input.mode === 'courier' && input.courierSettlement) {
    const s = input.courierSettlement;
    direct = settleCourierShiftSkyCoins({
      shiftId: s.shiftId,
      passed: s.passed,
      deliveredCount: s.deliveredCount,
      totalPayout: s.totalPayout,
      finalRating: s.finalRating,
      durationSec: input.durationSec,
    });
  }

  const settled = applyRunEconomySettlement(current.economy, {
    mode: input.mode,
    direct,
    newLandmarkIds: input.newLandmarkIds,
    newEnclaveIds: input.newEnclaveIds,
    newMuseumItemIds: input.newMuseumItemIds,
  });

  const preLines = input.preCreditedDiscoveryLines ?? [];
  const preDiscAmount = preLines.reduce((sum, l) => sum + Math.max(0, Math.round(l.amount)), 0);
  const mergedLines: EconomyRewardLine[] = [
    ...settled.breakdown.lines.filter((l) => l.category === 'run' || l.category === 'bonus'),
    ...preLines,
    ...settled.breakdown.lines.filter((l) => l.category === 'discovery' || l.category === 'museum'),
  ];

  const breakdown: EconomySettlementBreakdown = {
    mode: input.mode,
    directSkyCoins: settled.breakdown.directSkyCoins,
    discoverySkyCoins: settled.breakdown.discoverySkyCoins + preDiscAmount,
    museumSkyCoins: settled.breakdown.museumSkyCoins,
    totalSkyCoins: settled.breakdown.totalSkyCoins + preDiscAmount,
    previousBalance: Math.max(0, settled.breakdown.previousBalance - preDiscAmount),
    newBalance: settled.breakdown.newBalance,
    lines: mergedLines,
  };

  const next = cloneProgress(current);
  next.economy = settled.state;
  syncUnlockedMirror(next);
  saveProgress(next);
  return { progress: next, breakdown };
}
