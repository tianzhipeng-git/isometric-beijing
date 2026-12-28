/**
 * Mode economy contracts, Express 3-tier difficulty definitions, performance-driven
 * skyCoins settlement formulas aligned to TARGET_VPM, and anti-arbitrage currency exchange.
 */

import { COURIER_SHIFTS, COURIER_SHIFT_BY_ID } from '../data/courierCatalog';
import { LOOT_BY_ID } from '../data/expeditionLoot';
import { RAID_DIFFICULTIES, RAID_DIFFICULTY_BY_ID } from '../data/expeditionLoadout';
import { ENCLAVE_BY_ID, LANDMARK_BY_ID } from '../data/landmarks';
import type {
  CourierShiftId,
  CurrencyExchangeSource,
  DifficultyTier,
  EconomyRewardLine,
  EconomySettlementBreakdown,
  EconomyState,
  ExchangePreview,
  ExchangeTransactionResult,
  ExpressDifficultyContract,
  ExpressDifficultyId,
  GameMode,
  ModeDifficultyMapping,
  ModeEconomyContract,
  RaidDifficultyId,
} from '../types';
import {
  DIFFICULTY_TIER_ANCHORS,
  DISCOVERY_REWARDS,
  EXCHANGE_CONTRACTS,
  SKY_COINS_MAX,
  TARGET_VPM,
  VPM_TOLERANCE_RATIO,
} from './anchors';
import {
  clampSkyCoins,
  cloneEconomyState,
  claimEnclaveDiscoveryReward,
  claimLandmarkDiscoveryReward,
  claimMuseumDiscoveryRewards,
} from './progression';

export const EXPRESS_DIFFICULTIES: readonly ExpressDifficultyContract[] = [
  {
    id: 'standard', tier: 1, nameZh: '标准航线', badgeZh: '标准',
    recommendedLevel: DIFFICULTY_TIER_ANCHORS[1].recommendedLevel,
    rewardMult: DIFFICULTY_TIER_ANCHORS[1].rewardMult,
    entryFee: 0, startingClockSec: 75, clockGainMult: 1.0,
    threatMult: 1.0, hazardDensityMult: 1.0, stormIntensityMult: 1.0, scoreMult: 1.0,
    expectedDurationSec: 240, accentColor: '#4CD98A',
  },
  {
    id: 'gale', tier: 2, nameZh: '疾风特快', badgeZh: '疾风',
    recommendedLevel: DIFFICULTY_TIER_ANCHORS[2].recommendedLevel,
    rewardMult: DIFFICULTY_TIER_ANCHORS[2].rewardMult,
    entryFee: 0, startingClockSec: 65, clockGainMult: 0.9,
    threatMult: 1.35, hazardDensityMult: 1.3, stormIntensityMult: 1.35, scoreMult: 1.25,
    expectedDurationSec: 240, accentColor: '#F5B82E',
  },
  {
    id: 'apex', tier: 3, nameZh: '雷雪决战', badgeZh: '雷雪',
    recommendedLevel: DIFFICULTY_TIER_ANCHORS[3].recommendedLevel,
    rewardMult: DIFFICULTY_TIER_ANCHORS[3].rewardMult,
    entryFee: 0, startingClockSec: 58, clockGainMult: 0.82,
    threatMult: 1.75, hazardDensityMult: 1.65, stormIntensityMult: 1.75, scoreMult: 1.6,
    expectedDurationSec: 250, accentColor: '#FF4655',
  },
] as const;

export const EXPRESS_DIFFICULTY_BY_ID: Record<ExpressDifficultyId, ExpressDifficultyContract> = {
  standard: EXPRESS_DIFFICULTIES[0],
  gale: EXPRESS_DIFFICULTIES[1],
  apex: EXPRESS_DIFFICULTIES[2],
};

export const EXPEDITION_DIFFICULTY_TIER: Record<RaidDifficultyId, DifficultyTier> = {
  hutong_knife: 1,
  ring_expedition: 2,
  classified_beijing: 3,
  blackout_apex: 3,
};

/** Reference gross extracted 京钞 haul per raid tier for smooth performance scaling. */
export const EXPEDITION_REFERENCE_HAUL: Record<RaidDifficultyId, number> = {
  hutong_knife: 450_000,
  ring_expedition: 1_100_000,
  classified_beijing: 2_350_000,
  blackout_apex: 3_200_000,
};

export const COURIER_SHIFT_TIER: Record<CourierShiftId, DifficultyTier> = {
  morning_core: 1,
  noon_ring: 2,
  storm_greater: 3,
};

export const MODE_ECONOMY_CONTRACTS: Record<GameMode, ModeEconomyContract> = {
  express: {
    mode: 'express', labelZh: '极速冲关', internalCurrency: 'none',
    directSkyCoins: true, allowsTrialAircraft: false, supportsTimeFarming: false,
    difficulties: EXPRESS_DIFFICULTIES.map((d) => ({
      mode: 'express', difficultyId: d.id, tier: d.tier, nameZh: d.nameZh,
      recommendedLevel: d.recommendedLevel, rewardMult: d.rewardMult,
      entryFee: d.entryFee, expectedDurationSec: d.expectedDurationSec,
    })),
  },
  expedition: {
    mode: 'expedition', labelZh: '全境寻珍', internalCurrency: 'jingchao',
    directSkyCoins: true, allowsTrialAircraft: false, supportsTimeFarming: false,
    difficulties: RAID_DIFFICULTIES.map((d) => {
      const tier = EXPEDITION_DIFFICULTY_TIER[d.id];
      const anchor = DIFFICULTY_TIER_ANCHORS[tier];
      return {
        mode: 'expedition', difficultyId: d.id, tier, nameZh: d.nameZh,
        recommendedLevel: anchor.recommendedLevel, rewardMult: anchor.rewardMult,
        entryFee: d.entryFee, expectedDurationSec: d.durationSec,
      };
    }),
  },
  courier: {
    mode: 'courier', labelZh: '云端专送', internalCurrency: 'courierFunds',
    directSkyCoins: true, allowsTrialAircraft: false, supportsTimeFarming: false,
    difficulties: COURIER_SHIFTS.map((s) => {
      const tier = COURIER_SHIFT_TIER[s.id];
      const anchor = DIFFICULTY_TIER_ANCHORS[tier];
      return {
        mode: 'courier', difficultyId: s.id, tier, nameZh: s.nameZh,
        recommendedLevel: anchor.recommendedLevel, rewardMult: anchor.rewardMult,
        entryFee: 0, expectedDurationSec: s.durationSec,
      };
    }),
  },
  'free-flight': {
    mode: 'free-flight', labelZh: '自由巡游', internalCurrency: 'none',
    directSkyCoins: false, allowsTrialAircraft: true, supportsTimeFarming: false,
    difficulties: [],
  },
  skywriting: {
    mode: 'skywriting', labelZh: '天际彩绘', internalCurrency: 'none',
    directSkyCoins: false, allowsTrialAircraft: true, supportsTimeFarming: false,
    difficulties: [],
  },
};

export function getModeDifficultyMapping(mode: GameMode, difficultyId: string): ModeDifficultyMapping | null {
  return MODE_ECONOMY_CONTRACTS[mode]?.difficulties.find((d) => d.difficultyId === difficultyId) ?? null;
}

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));
const safeNonNeg = (v: number): number => (Number.isFinite(v) ? Math.max(0, v) : 0);

/** Linear up to 1.0, then smooth diminishing square-root above 1.0 up to `maxOutput`. */
function smoothPerformanceScale(ratio: number, excessSlope: number, maxOutput: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  return ratio <= 1 ? ratio : Math.min(maxOutput, 1 + excessSlope * Math.sqrt(ratio - 1));
}

/**
 * Duration-bounded direct ceiling ensuring `direct + exchange <= TARGET_VPM * tierMult * (1 + VPM_TOLERANCE_RATIO)`
 * even under micro-extract, early-quit, or safebox-crash strategies, while leaving normal runs untouched.
 */
function capSettlementToDurationEnvelope(
  rawLines: EconomyRewardLine[],
  maxDirectCoins: number
): ModeSettlementOutput {
  const cap = Math.max(0, Math.floor(maxDirectCoins));
  const rawTotal = rawLines.reduce((s, l) => s + Math.max(0, Math.round(l.amount)), 0);
  if (cap <= 0 || rawTotal <= 0) return { directSkyCoins: 0, lines: [] };
  if (rawTotal <= cap) return { directSkyCoins: rawTotal, lines: rawLines };

  const scale = cap / rawTotal;
  const scaled: EconomyRewardLine[] = rawLines.map((l) => ({
    ...l,
    amount: Math.floor(Math.max(0, l.amount) * scale),
  }));
  let sum = scaled.reduce((s, l) => s + l.amount, 0);
  let rem = cap - sum;
  for (let i = 0; i < scaled.length && rem > 0; i++) {
    scaled[i].amount += 1;
    rem -= 1;
  }
  const filtered = scaled.filter((l) => l.amount > 0);
  sum = filtered.reduce((s, l) => s + l.amount, 0);
  return { directSkyCoins: sum, lines: filtered };
}

export interface ExpressSettlementInput {
  difficultyId: ExpressDifficultyId;
  deliveries: number;
  victory: boolean;
  score: number;
  maxCombo: number;
  precisionDeliveries: number;
  durationSec: number;
}

export interface ModeSettlementOutput {
  directSkyCoins: number;
  lines: EconomyRewardLine[];
}

export function settleExpressRunSkyCoins(input: ExpressSettlementInput): ModeSettlementOutput {
  const diff = EXPRESS_DIFFICULTY_BY_ID[input.difficultyId] ?? EXPRESS_DIFFICULTY_BY_ID.standard;
  const deliveries = Math.round(safeNonNeg(input.deliveries));
  const durationSec = safeNonNeg(input.durationSec);
  if (deliveries <= 0 || durationSec <= 0) return { directSkyCoins: 0, lines: [] };

  const score = Math.round(safeNonNeg(input.score));
  const maxCombo = Math.round(safeNonNeg(input.maxCombo));
  const precision = Math.min(deliveries, Math.round(safeNonNeg(input.precisionDeliveries)));
  const budgetBase = TARGET_VPM * diff.rewardMult * (diff.expectedDurationSec / 60);
  const campaignStops = Math.min(10, deliveries);
  const overdriveStops = Math.max(0, deliveries - 10);

  const deliveryCoins = Math.round(budgetBase * (0.65 * (campaignStops / 10)));
  const overdriveCoins = Math.round(budgetBase * (0.062 * overdriveStops));
  const victoryCoins = input.victory && deliveries >= 10 ? Math.round(budgetBase * 0.22) : 0;

  const perfGate = Math.min(1, deliveries / 10);
  const scoreRatio = clamp(score / (22_000 * diff.scoreMult), 0, 1.3);
  const precisionRatio = clamp(precision / Math.max(1, deliveries), 0, 1);
  const comboRatio = clamp(Math.max(0, maxCombo - 2) / 8, 0, 1);
  const perfCoins = Math.round(budgetBase * perfGate * (0.09 * scoreRatio + 0.03 * precisionRatio + 0.03 * comboRatio));

  const lines: EconomyRewardLine[] = [];
  if (deliveryCoins > 0) lines.push({ id: 'express_deliveries', labelZh: `急递站次 (${campaignStops}/10)`, amount: deliveryCoins, category: 'run' });
  if (overdriveCoins > 0) lines.push({ id: 'express_overdrive', labelZh: `无尽超频 (+${overdriveStops}站)`, amount: overdriveCoins, category: 'bonus' });
  if (victoryCoins > 0) lines.push({ id: 'express_victory', labelZh: `${diff.badgeZh}三幕凯旋`, amount: victoryCoins, category: 'bonus' });
  if (perfCoins > 0) lines.push({ id: 'express_perf', labelZh: '精准与连击评价', amount: perfCoins, category: 'bonus' });

  const maxDirect = Math.floor(TARGET_VPM * diff.rewardMult * (1 + VPM_TOLERANCE_RATIO - 0.01) * (durationSec / 60));
  return capSettlementToDurationEnvelope(lines, maxDirect);
}

export interface ExpeditionSettlementInput {
  difficultyId: RaidDifficultyId;
  extracted: boolean;
  extractedValue: number;
  keptItemCount: number;
  redExtractedCount: number;
  durationSec: number;
}

export function settleExpeditionRunSkyCoins(input: ExpeditionSettlementInput): ModeSettlementOutput {
  const diff = RAID_DIFFICULTY_BY_ID[input.difficultyId] ?? RAID_DIFFICULTY_BY_ID.hutong_knife;
  const extractedValue = safeNonNeg(input.extractedValue);
  const keptCount = Math.round(safeNonNeg(input.keptItemCount));
  const durationSec = safeNonNeg(input.durationSec);
  if (extractedValue <= 0 || keptCount <= 0 || durationSec <= 0) return { directSkyCoins: 0, lines: [] };

  const tier = EXPEDITION_DIFFICULTY_TIER[diff.id];
  const anchor = DIFFICULTY_TIER_ANCHORS[tier];
  const redCount = Math.round(safeNonNeg(input.redExtractedCount));
  const budgetBase = TARGET_VPM * anchor.rewardMult * (diff.durationSec / 60) * 0.93;
  const refHaul = EXPEDITION_REFERENCE_HAUL[diff.id];
  const haulGate = clamp(extractedValue / (0.65 * refHaul), 0, 1);
  const perfRatio = smoothPerformanceScale(extractedValue / refHaul, 0.35, 1.32);

  const extractCoins = Math.round(budgetBase * (input.extracted ? 0.50 : 0.10) * haulGate);
  const valueCoins = Math.round(budgetBase * 0.45 * perfRatio);
  const redCoins = input.extracted && redCount > 0 ? Math.round(budgetBase * Math.min(0.15, redCount * 0.06)) : 0;

  const lines: EconomyRewardLine[] = [];
  if (extractCoins > 0) lines.push({ id: 'exp_extract', labelZh: input.extracted ? `${diff.nameZh}撤离结算` : '安全箱保底结算', amount: extractCoins, category: 'run' });
  if (valueCoins > 0) lines.push({ id: 'exp_value', labelZh: '带出珍宝估价', amount: valueCoins, category: 'run' });
  if (redCoins > 0) lines.push({ id: 'exp_red', labelZh: `大红带出奖励 (×${redCount})`, amount: redCoins, category: 'bonus' });

  const estExchangeCoins = Math.max(0, extractedValue - diff.entryFee) / EXCHANGE_CONTRACTS.jingchao.sourcePerSkyCoin;
  const maxTotalCoins = TARGET_VPM * anchor.rewardMult * (1 + VPM_TOLERANCE_RATIO - 0.01) * (durationSec / 60);
  const maxDirect = Math.max(0, Math.floor(maxTotalCoins - estExchangeCoins));
  return capSettlementToDurationEnvelope(lines, maxDirect);
}

export interface CourierSettlementEconomyInput {
  shiftId: CourierShiftId;
  passed: boolean;
  deliveredCount: number;
  totalPayout: number;
  finalRating: number;
  durationSec: number;
}

export function settleCourierShiftSkyCoins(input: CourierSettlementEconomyInput): ModeSettlementOutput {
  const shift = COURIER_SHIFT_BY_ID[input.shiftId] ?? COURIER_SHIFT_BY_ID.morning_core;
  const delivered = Math.round(safeNonNeg(input.deliveredCount));
  const payout = safeNonNeg(input.totalPayout);
  const durationSec = safeNonNeg(input.durationSec);
  if (delivered <= 0 || payout <= 0 || durationSec <= 0) return { directSkyCoins: 0, lines: [] };

  const tier = COURIER_SHIFT_TIER[shift.id];
  const anchor = DIFFICULTY_TIER_ANCHORS[tier];
  const rating = clamp(Number.isFinite(input.finalRating) ? input.finalRating : 1.0, 1.0, 5.0);
  const budgetBase = TARGET_VPM * anchor.rewardMult * (shift.durationSec / 60) * 0.92;

  const orderRatio = smoothPerformanceScale(delivered / shift.targetOrders, 0.25, 1.28);
  const earningsRatio = smoothPerformanceScale(payout / shift.targetEarnings, 0.25, 1.28);
  const deliveryGate = Math.min(1, delivered / shift.targetOrders);
  const ratingFactor = clamp((rating - 1.0) / 4.0, 0, 1);

  const orderCoins = Math.round(budgetBase * (0.42 * orderRatio + 0.30 * earningsRatio));
  const passCoins = input.passed ? Math.round(budgetBase * 0.22) : 0;
  const ratingCoins = Math.round(budgetBase * 0.08 * ratingFactor * deliveryGate);

  const lines: EconomyRewardLine[] = [];
  if (orderCoins > 0) lines.push({ id: 'courier_orders', labelZh: `专送完成 (${delivered}/${shift.targetOrders}单)`, amount: orderCoins, category: 'run' });
  if (passCoins > 0) lines.push({ id: 'courier_pass', labelZh: `${shift.badgeZh}班次达标`, amount: passCoins, category: 'bonus' });
  if (ratingCoins > 0) lines.push({ id: 'courier_rating', labelZh: `口碑评价 (${rating.toFixed(1)}★)`, amount: ratingCoins, category: 'bonus' });

  const estExchangeCoins = payout / EXCHANGE_CONTRACTS.courierFunds.sourcePerSkyCoin;
  const maxTotalCoins = TARGET_VPM * anchor.rewardMult * (1 + VPM_TOLERANCE_RATIO - 0.01) * (durationSec / 60);
  const maxDirect = Math.max(0, Math.floor(maxTotalCoins - estExchangeCoins));
  return capSettlementToDurationEnvelope(lines, maxDirect);
}

/** Free Flight never awards time-based farming skyCoins — only one-time discovery bonuses. */
export function settleFreeFlightSkyCoins(_durationSec: number): ModeSettlementOutput {
  return { directSkyCoins: 0, lines: [] };
}

export interface RunEconomySettlementRequest {
  mode: GameMode;
  direct: ModeSettlementOutput;
  newLandmarkIds?: readonly string[];
  newEnclaveIds?: readonly string[];
  newMuseumItemIds?: readonly string[];
}

/** Applies a complete run settlement (direct + one-time discovery/museum rewards) atomically. */
export function applyRunEconomySettlement(
  state: EconomyState,
  req: RunEconomySettlementRequest
): { state: EconomyState; breakdown: EconomySettlementBreakdown } {
  const previousBalance = clampSkyCoins(state.skyCoins);
  let next = cloneEconomyState(state);
  const lines: EconomyRewardLine[] = [...req.direct.lines];

  const directSkyCoins = Math.round(safeNonNeg(req.direct.directSkyCoins));
  if (directSkyCoins > 0) next.skyCoins = clampSkyCoins(next.skyCoins + directSkyCoins);

  let discoverySkyCoins = 0;
  for (const lmId of req.newLandmarkIds ?? []) {
    const res = claimLandmarkDiscoveryReward(next, lmId);
    if (res.ok && res.gained > 0) {
      next = res.state;
      discoverySkyCoins += res.gained;
      lines.push({ id: `landmark_${lmId}`, labelZh: `首探地标 · ${LANDMARK_BY_ID[lmId]?.nameZh ?? lmId}`, amount: res.gained, category: 'discovery' });
    }
  }
  for (const enclaveId of req.newEnclaveIds ?? []) {
    const res = claimEnclaveDiscoveryReward(next, enclaveId);
    if (res.ok && res.gained > 0) {
      next = res.state;
      discoverySkyCoins += res.gained;
      lines.push({ id: `enclave_${enclaveId}`, labelZh: `首探飞地 · ${ENCLAVE_BY_ID[enclaveId]?.nameZh ?? enclaveId}`, amount: res.gained, category: 'discovery' });
    }
  }

  let museumSkyCoins = 0;
  if (req.newMuseumItemIds && req.newMuseumItemIds.length > 0) {
    const museumRes = claimMuseumDiscoveryRewards(next, req.newMuseumItemIds);
    next = museumRes.state;
    museumSkyCoins = museumRes.gained;
    for (const itemId of museumRes.newlyClaimedIds) {
      const def = LOOT_BY_ID[itemId];
      if (!def) continue;
      lines.push({ id: `museum_${itemId}`, labelZh: `珍宝首入馆 · ${def.nameZh}`, amount: DISCOVERY_REWARDS.museumByRarity[def.rarity] ?? 20, category: 'museum' });
    }
  }

  return {
    state: next,
    breakdown: {
      mode: req.mode,
      totalSkyCoins: directSkyCoins + discoverySkyCoins + museumSkyCoins,
      directSkyCoins,
      discoverySkyCoins,
      museumSkyCoins,
      previousBalance,
      newBalance: next.skyCoins,
      lines,
    },
  };
}

// ---------------------------------------------------------------------------
// Controlled Overflow Currency Exchange (One-Way, Reserve-Floor Protected)
// ---------------------------------------------------------------------------

export function previewCurrencyExchange(
  source: CurrencyExchangeSource,
  currentSourceBalance: number,
  requestedSourceAmount?: number,
  currentSkyCoins?: number
): ExchangePreview {
  const contract = EXCHANGE_CONTRACTS[source];
  const safeBalance = Math.floor(safeNonNeg(currentSourceBalance));
  const headroom =
    currentSkyCoins === undefined
      ? SKY_COINS_MAX
      : Number.isFinite(currentSkyCoins)
        ? Math.max(0, SKY_COINS_MAX - clampSkyCoins(currentSkyCoins))
        : 0;
  const surplus = Math.max(0, safeBalance - contract.reserveFloor);
  const maxSteps = Math.min(
    contract.maxSkyCoinsPerTx,
    Math.floor(surplus / contract.sourcePerSkyCoin),
    headroom
  );
  const maxExchangeableSource = maxSteps * contract.sourcePerSkyCoin;

  if (headroom <= 0) {
    return {
      canExchange: false, source, currentSourceBalance: safeBalance, reserveFloor: contract.reserveFloor,
      maxExchangeableSource: 0, maxSkyCoinsGain: 0, sourceToSpend: 0, skyCoinsToGain: 0, remainingSource: safeBalance,
      error: 'INVALID_AMOUNT',
      reasonZh: '航券已达上限，暂无需兑换',
    };
  }

  if (maxSteps <= 0) {
    return {
      canExchange: false, source, currentSourceBalance: safeBalance, reserveFloor: contract.reserveFloor,
      maxExchangeableSource: 0, maxSkyCoinsGain: 0, sourceToSpend: 0, skyCoinsToGain: 0, remainingSource: safeBalance,
      error: 'BELOW_RESERVE_FLOOR',
      reasonZh: `需保留至少 ${contract.reserveFloor.toLocaleString()} ${contract.unitNameZh}周转底金`,
    };
  }

  const rawRequested = requestedSourceAmount === undefined
    ? maxExchangeableSource
    : Math.floor(safeNonNeg(requestedSourceAmount));
  if (rawRequested < contract.minStepSource) {
    return {
      canExchange: false, source, currentSourceBalance: safeBalance, reserveFloor: contract.reserveFloor,
      maxExchangeableSource, maxSkyCoinsGain: maxSteps, sourceToSpend: 0, skyCoinsToGain: 0, remainingSource: safeBalance,
      error: 'INVALID_AMOUNT',
      reasonZh: `单次至少兑换 ${contract.minStepSource.toLocaleString()} ${contract.unitNameZh}`,
    };
  }

  const steps = Math.min(maxSteps, Math.floor(rawRequested / contract.sourcePerSkyCoin));
  const sourceToSpend = steps * contract.sourcePerSkyCoin;
  const remainingSource = safeBalance - sourceToSpend;
  if (steps <= 0 || remainingSource < contract.reserveFloor) {
    return {
      canExchange: false, source, currentSourceBalance: safeBalance, reserveFloor: contract.reserveFloor,
      maxExchangeableSource, maxSkyCoinsGain: maxSteps, sourceToSpend: 0, skyCoinsToGain: 0, remainingSource: safeBalance,
      error: 'BELOW_RESERVE_FLOOR',
      reasonZh: `兑换后余额不得低于 ${contract.reserveFloor.toLocaleString()} ${contract.unitNameZh}`,
    };
  }

  return {
    canExchange: true, source, currentSourceBalance: safeBalance, reserveFloor: contract.reserveFloor,
    maxExchangeableSource, maxSkyCoinsGain: maxSteps, sourceToSpend, skyCoinsToGain: steps, remainingSource,
  };
}

function executeOverflowExchange(
  source: CurrencyExchangeSource,
  economy: EconomyState,
  currentSourceBalance: number,
  requestedSourceAmount?: number
): ExchangeTransactionResult {
  const safeState = cloneEconomyState(economy);
  if (
    typeof economy.skyCoins !== 'number' ||
    !Number.isFinite(economy.skyCoins) ||
    !Number.isFinite(currentSourceBalance)
  ) {
    return {
      ok: false, error: 'INVALID_AMOUNT', reasonZh: '余额数值异常',
      sourceSpent: 0, skyCoinsGained: 0, newSourceBalance: Math.floor(safeNonNeg(currentSourceBalance)),
      newSkyCoins: safeState.skyCoins, state: safeState,
    };
  }
  const preview = previewCurrencyExchange(source, currentSourceBalance, requestedSourceAmount, safeState.skyCoins);
  if (!preview.canExchange) {
    return {
      ok: false, error: preview.error, reasonZh: preview.reasonZh,
      sourceSpent: 0, skyCoinsGained: 0, newSourceBalance: preview.currentSourceBalance,
      newSkyCoins: safeState.skyCoins, state: safeState,
    };
  }
  const next = cloneEconomyState(economy);
  next.skyCoins = clampSkyCoins(next.skyCoins + preview.skyCoinsToGain);
  return {
    ok: true, sourceSpent: preview.sourceToSpend, skyCoinsGained: preview.skyCoinsToGain,
    newSourceBalance: preview.remainingSource, newSkyCoins: next.skyCoins, state: next,
  };
}

export function exchangeJingchaoToSkyCoins(
  economy: EconomyState,
  currentJingchao: number,
  requestedJingchao?: number
): ExchangeTransactionResult {
  return executeOverflowExchange('jingchao', economy, currentJingchao, requestedJingchao);
}

export function exchangeCourierFundsToSkyCoins(
  economy: EconomyState,
  currentCourierFunds: number,
  requestedCourierFunds?: number
): ExchangeTransactionResult {
  return executeOverflowExchange('courierFunds', economy, currentCourierFunds, requestedCourierFunds);
}
