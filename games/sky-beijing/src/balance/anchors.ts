/**
 * Economy & Balance Design Constitution (Single Source of Truth).
 * Every aircraft price, upgrade cost, skin price, VPM payout, exchange rate,
 * and physical safety clamp across Cloud Wings derives strictly from these anchors.
 */

import type {
  AircraftCompositeLevel,
  AircraftId,
  AircraftTier,
  AircraftUnlockSpec,
  CurrencyExchangeContract,
  CurrencyExchangeSource,
  DifficultyTier,
  LootRarity,
  RegionTier,
  UpgradeTrackId,
  UpgradeTrackLevel,
  UpgradeTrackMeta,
  UpgradeTrackStatBonuses,
} from '../types';

export const ECONOMY_VERSION = 1;

/** Hard integer cap for unified outer currency (航券). */
export const SKY_COINS_MAX = 999_999;

/** Global base Value-Per-Minute anchor (航券 / min at Tier 1 nominal clear). */
export const TARGET_VPM = 100;

/** Maximum allowed relative VPM deviation across modes at matching tiers (±18%). */
export const VPM_TOLERANCE_RATIO = 0.18;

export interface DifficultyTierAnchor {
  tier: DifficultyTier;
  recommendedLevel: AircraftCompositeLevel;
  rewardMult: number;
  targetVpm: number;
}

export const DIFFICULTY_TIER_ANCHORS: Record<DifficultyTier, DifficultyTierAnchor> = {
  1: { tier: 1, recommendedLevel: 1, rewardMult: 1.0, targetVpm: TARGET_VPM * 1.0 },
  2: { tier: 2, recommendedLevel: 3, rewardMult: 1.45, targetVpm: TARGET_VPM * 1.45 },
  3: { tier: 3, recommendedLevel: 5, rewardMult: 2.0, targetVpm: TARGET_VPM * 2.0 },
} as const;

export const STARTER_AIRCRAFT_IDS: readonly AircraftId[] = [
  'swallow-kite',
  'red-biplane',
] as const;

interface AircraftUnlockAnchorInput {
  aircraftId: AircraftId;
  tier: AircraftTier;
  order: number;
  targetCumulativeHours: number;
  stageEffectiveVpm: number;
  unlockBudgetShare: number;
}

const AIRCRAFT_UNLOCK_ANCHOR_INPUTS: readonly AircraftUnlockAnchorInput[] = [
  { aircraftId: 'swallow-kite', tier: 'starter', order: 0, targetCumulativeHours: 0, stageEffectiveVpm: 100, unlockBudgetShare: 0 },
  { aircraftId: 'red-biplane', tier: 'starter', order: 1, targetCumulativeHours: 0, stageEffectiveVpm: 100, unlockBudgetShare: 0 },
  { aircraftId: 'pigeon-jet', tier: 'mid', order: 2, targetCumulativeHours: 0.27, stageEffectiveVpm: 100, unlockBudgetShare: 0.80 },
  { aircraftId: 'dragonfly-heli', tier: 'mid', order: 3, targetCumulativeHours: 0.57, stageEffectiveVpm: 110, unlockBudgetShare: 0.80 },
  { aircraftId: 'imperial-crane', tier: 'mid', order: 4, targetCumulativeHours: 0.97, stageEffectiveVpm: 120, unlockBudgetShare: 0.78 },
  { aircraftId: 'maglev-dart', tier: 'flagship', order: 5, targetCumulativeHours: 1.57, stageEffectiveVpm: 135, unlockBudgetShare: 0.72 },
  { aircraftId: 'rocket-pulse', tier: 'flagship', order: 6, targetCumulativeHours: 2.27, stageEffectiveVpm: 150, unlockBudgetShare: 0.70 },
  { aircraftId: 'mech-ornithopter', tier: 'flagship', order: 7, targetCumulativeHours: 3.12, stageEffectiveVpm: 165, unlockBudgetShare: 0.68 },
] as const;

/** Rounds a positive currency cost to clean multiples of `step` (e.g., 50 or 100). */
export function roundToCleanPrice(raw: number, step = 100): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.max(step, Math.round(raw / step) * step);
}

/** Derives aircraft unlock price purely from target cumulative unlock hours & stage VPM. */
export function deriveAircraftUnlockPrice(
  anchor: AircraftUnlockAnchorInput,
  prevCumulativeHours: number
): number {
  if (anchor.tier === 'starter' || anchor.targetCumulativeHours <= 0) return 0;
  const deltaHours = Math.max(0, anchor.targetCumulativeHours - prevCumulativeHours);
  const raw = deltaHours * 60 * anchor.stageEffectiveVpm * anchor.unlockBudgetShare;
  return roundToCleanPrice(raw, 100);
}

export const AIRCRAFT_UNLOCK_ANCHORS: readonly AircraftUnlockSpec[] = (() => {
  const out: AircraftUnlockSpec[] = [];
  let prevHours = 0;
  for (const input of AIRCRAFT_UNLOCK_ANCHOR_INPUTS) {
    const price = deriveAircraftUnlockPrice(input, prevHours);
    out.push({
      aircraftId: input.aircraftId,
      tier: input.tier,
      order: input.order,
      price,
      targetCumulativeHours: input.targetCumulativeHours,
      stageEffectiveVpm: input.stageEffectiveVpm,
      unlockBudgetShare: input.unlockBudgetShare,
    });
    if (input.targetCumulativeHours > prevHours) {
      prevHours = input.targetCumulativeHours;
    }
  }
  return out;
})();

/** Total track step thresholds [0..9] mapping to composite aircraftLevel 1..5. */
export const COMPOSITE_LEVEL_THRESHOLDS: readonly [number, number, number, number, number] = [
  0, 2, 4, 7, 9,
] as const;

export const MAX_TRACK_LEVEL = 3 as const;

export const UPGRADE_TRACK_ORDER: readonly UpgradeTrackId[] = [
  'propulsion',
  'airframe',
  'avionics',
] as const;

export const UPGRADE_TRACK_META: Record<UpgradeTrackId, UpgradeTrackMeta> = {
  propulsion: { id: 'propulsion', labelZh: '推进系统', shortLabelZh: '推进', accentColor: '#FF7A45' },
  airframe: { id: 'airframe', labelZh: '气动结构', shortLabelZh: '气动', accentColor: '#68E4CD' },
  avionics: { id: 'avionics', labelZh: '航电特装', shortLabelZh: '航电', accentColor: '#C985FF' },
};

/** Base Tier-1 VPM minutes per track step (Lv 0->1, 1->2, 2->3). */
export const UPGRADE_STEP_BASE_MINUTES: readonly [number, number, number] = [3.5, 7.5, 14.0] as const;

/** Convex tier scaling so flagship upgrades cost modestly more than starter upgrades. */
export const AIRCRAFT_TIER_UPGRADE_COST_MULT: Record<AircraftTier, number> = {
  starter: 1.0,
  mid: 1.15,
  flagship: 1.3,
} as const;

export function deriveTrackUpgradeCost(tier: AircraftTier, nextLevel: 1 | 2 | 3): number {
  const baseMinutes = UPGRADE_STEP_BASE_MINUTES[nextLevel - 1];
  const raw = baseMinutes * TARGET_VPM * AIRCRAFT_TIER_UPGRADE_COST_MULT[tier];
  return roundToCleanPrice(raw, 50);
}

/** Strict hard ceilings for Meta-upgrade growth (preserves aircraft identity & handling). */
export const META_GROWTH_CAPS = {
  maxSpeedGainMult: 0.10,
  maxBoostGainMult: 0.18,
  maxSkillCdReduction: 0.18,
  maxPickupDeliveryGainMult: 0.15,
  maxPayloadWeightGainMult: 0.18,
  maxAirframeHullGain: 1,
} as const;

const ZERO_TRACK_BONUSES: UpgradeTrackStatBonuses = {
  cruiseSpeedMult: 0,
  boostSpeedMult: 0,
  boostCapacityMult: 0,
  boostRegenMult: 0,
  turnRateMult: 0,
  stabilityAdd: 0,
  maxHullAdd: 0,
  shieldChargesAdd: 0,
  skillCooldownMult: 0,
  pickupRadiusMult: 0,
  deliveryRadiusMult: 0,
  payloadWeightMult: 0,
  expeditionScanSpeedMult: 0,
  expeditionSafeColsAdd: 0,
  courierInsulatedAdd: 0,
  courierPaddedAdd: 0,
  courierThermoDecayMult: 1,
  courierFragileShockMult: 1,
  courierDragMitigationAdd: 0,
};

function makeTrackBonuses(partial: Partial<UpgradeTrackStatBonuses>): UpgradeTrackStatBonuses {
  return { ...ZERO_TRACK_BONUSES, ...partial };
}

/**
 * Cumulative stat tables per track for levels 0..3.
 * Marginal power-per-coin is strictly decreasing across Lv 1 -> Lv 2 -> Lv 3.
 */
export const TRACK_CUMULATIVE_BONUSES: Record<
  UpgradeTrackId,
  Record<UpgradeTrackLevel, UpgradeTrackStatBonuses>
> = {
  propulsion: {
    0: makeTrackBonuses({}),
    1: makeTrackBonuses({ cruiseSpeedMult: 0.035, boostSpeedMult: 0.035, boostCapacityMult: 0.06, boostRegenMult: 0.06, courierDragMitigationAdd: 0.05 }),
    2: makeTrackBonuses({ cruiseSpeedMult: 0.068, boostSpeedMult: 0.068, boostCapacityMult: 0.12, boostRegenMult: 0.12, courierDragMitigationAdd: 0.10 }),
    3: makeTrackBonuses({ cruiseSpeedMult: 0.10, boostSpeedMult: 0.10, boostCapacityMult: 0.18, boostRegenMult: 0.18, courierDragMitigationAdd: 0.15 }),
  },
  airframe: {
    0: makeTrackBonuses({}),
    1: makeTrackBonuses({ turnRateMult: 0.035, stabilityAdd: 0.05, payloadWeightMult: 0.06, courierFragileShockMult: 0.94 }),
    2: makeTrackBonuses({ turnRateMult: 0.065, stabilityAdd: 0.09, payloadWeightMult: 0.12, courierInsulatedAdd: 1, courierPaddedAdd: 1, courierFragileShockMult: 0.89 }),
    3: makeTrackBonuses({ turnRateMult: 0.09, stabilityAdd: 0.12, payloadWeightMult: 0.18, courierInsulatedAdd: 1, courierPaddedAdd: 1, courierFragileShockMult: 0.85, maxHullAdd: 1 }),
  },
  avionics: {
    0: makeTrackBonuses({}),
    1: makeTrackBonuses({ skillCooldownMult: -0.065, pickupRadiusMult: 0.055, deliveryRadiusMult: 0.055, expeditionScanSpeedMult: 0.07, courierThermoDecayMult: 0.94 }),
    2: makeTrackBonuses({ skillCooldownMult: -0.125, pickupRadiusMult: 0.105, deliveryRadiusMult: 0.105, expeditionScanSpeedMult: 0.14, courierThermoDecayMult: 0.89 }),
    3: makeTrackBonuses({ skillCooldownMult: -0.18, pickupRadiusMult: 0.15, deliveryRadiusMult: 0.15, expeditionScanSpeedMult: 0.20, expeditionSafeColsAdd: 1, courierThermoDecayMult: 0.84, courierFragileShockMult: 0.92 }),
  },
};

/** Normalized cumulative power index per track level (strictly concave / diminishing marginal return per coin). */
export const TRACK_POWER_SCORES: Record<UpgradeTrackId, readonly [number, number, number, number]> = {
  propulsion: [0, 1.0, 1.95, 2.85],
  airframe: [0, 1.0, 2.05, 3.20],
  avionics: [0, 1.0, 2.0, 3.10],
} as const;

export const TRACK_STEP_DELTA_LABELS_ZH: Record<UpgradeTrackId, readonly [string, string, string]> = {
  propulsion: [
    '极速 +3.5% · 气流槽/回复 +6%',
    '极速 +6.8% · 气流槽/回复 +12%',
    '极速 +10% · 气流槽/回复 +18%',
  ],
  airframe: [
    '转向 +3.5% · 抗风/载重 +6%',
    '转向 +6.5% · 载重 +12% · 专送 +1温/震格',
    '耐久 +1 · 转向 +9% · 载重 +18%',
  ],
  avionics: [
    '技能CD -6.5% · 拾取/投递 +5.5%',
    '技能CD -12.5% · 拾取/投递 +10.5% · 搜刮 +14%',
    '技能CD -18% · 拾取 +15% · 安全箱 +1列',
  ],
};

/** Skin pricing anchored in Tier-1 VPM minutes by aircraft tier. */
export const SKIN_PRICE_MINUTES: Record<'epic' | 'legendary', Record<AircraftTier, number>> = {
  epic: { starter: 8, mid: 10, flagship: 12 },
  legendary: { starter: 18, mid: 22, flagship: 26 },
} as const;

export function deriveSkinPrice(rarity: 'epic' | 'legendary', tier: AircraftTier): number {
  return roundToCleanPrice(SKIN_PRICE_MINUTES[rarity][tier] * TARGET_VPM, 100);
}

/** Non-repeatable one-time discovery skyCoins bonuses (encourages exploration & collecting). */
export const DISCOVERY_REWARDS = {
  landmarkByRegion: {
    core: 20,
    mid_ring: 30,
    outer: 45,
  } as Record<RegionTier, number>,
  enclave: 150,
  museumByRarity: {
    green: 20,
    blue: 35,
    purple: 60,
    gold: 100,
    red: 180,
  } as Record<LootRarity, number>,
} as const;

/**
 * Controlled one-way overflow currency exchange contracts.
 * Reserve floors protect mode-internal working capital; rates ensure exchange-augmented
 * VPM stays strictly within TARGET_VPM * tierMult * (1 ± VPM_TOLERANCE_RATIO).
 */
export const EXCHANGE_CONTRACTS: Record<CurrencyExchangeSource, CurrencyExchangeContract> = {
  jingchao: {
    source: 'jingchao',
    labelZh: '云钞兑换航券',
    unitNameZh: '云钞',
    sourcePerSkyCoin: 20_000,
    minStepSource: 20_000,
    reserveFloor: 100_000,
    maxSkyCoinsPerTx: 500,
  },
  courierFunds: {
    source: 'courierFunds',
    labelZh: '运费兑换航券',
    unitNameZh: '专送运费',
    sourcePerSkyCoin: 100,
    minStepSource: 100,
    reserveFloor: 1_000,
    maxSkyCoinsPerTx: 500,
  },
} as const;

/** Physical and mode safety envelopes enforced by `statResolver.ts`. */
export const SAFETY_CLAMPS = {
  maxHull: { min: 1, max: 7 },
  shieldCharges: { min: 0, max: 4 },
  cruiseSpeed: { min: 48, max: 125 },
  boostSpeed: { min: 90, max: 250 },
  turnRate: { min: 2.0, max: 5.2 },
  accel: { min: 70, max: 260 },
  drift: { min: 0.04, max: 0.45 },
  turnAccel: { min: 5.0, max: 22.0 },
  boostCapacity: { min: 80, max: 180 },
  boostDrain: { min: 10, max: 40 },
  boostRegen: { min: 4.0, max: 18.0 },
  pickupRadius: { min: 28, max: 110 },
  stability: { min: 0.45, max: 0.99 },
  skillCooldownScale: { min: 0.45, max: 1.0 },
  skillCooldownMinSec: 2.5,
  expedition: {
    cargoCols: { min: 3, max: 8 },
    cargoRows: { min: 3, max: 6 },
    safeCols: { min: 1, max: 4 },
    safeRows: { min: 1, max: 3 },
    maxWeight: { min: 18, max: 85 },
    scanSpeedMult: { min: 0.7, max: 1.6 },
    hunterLockMult: { min: 0.45, max: 1.0 },
    lightningDamageReduction: { min: 0, max: 0.75 },
  },
  courier: {
    cols: { min: 4, max: 8 },
    rows: { min: 3, max: 6 },
    maxWeightKg: { min: 24, max: 110 },
    thermoDecayMult: { min: 0.45, max: 1.0 },
    fragileShockMult: { min: 0.45, max: 1.0 },
    dragMitigation: { min: 0, max: 0.9 },
    captureRadiusMult: { min: 1.0, max: 2.0 },
    captureSpeedMult: { min: 1.0, max: 2.0 },
    depotCooldownMult: { min: 0.5, max: 1.0 },
    chainBonusCap: { min: 0.45, max: 0.9 },
    extraMaxOrders: { min: 0, max: 4 },
  },
} as const;

/** Caps fair starter compensation when migrating legacy v2 saves without economy data. */
export const LEGACY_MIGRATION_ANCHORS = {
  skyCoinsPerPriorRun: 120,
  maxPriorRunCompensation: 2_400,
} as const;
