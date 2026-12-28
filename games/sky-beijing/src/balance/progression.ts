/**
 * Formula-derived aircraft unlock pricing, 24-skin unlock rules, 3-track upgrade curves,
 * composite aircraft level calculation, and atomic pure economy transactions.
 */

import { AIRCRAFT_BY_ID, AIRCRAFT_ROSTER, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { ENCLAVE_BY_ID, LANDMARK_BY_ID } from '../data/landmarks';
import { LOOT_BY_ID } from '../data/expeditionLoot';
import { SKIN_BY_ID, SKIN_ROSTER } from '../data/skins';
import type {
  AircraftCompositeLevel,
  AircraftId,
  AircraftTier,
  AircraftUnlockSpec,
  AircraftUpgradeState,
  EconomyState,
  EconomyTransactionResult,
  ExpressDifficultyId,
  GameMode,
  SkinId,
  SkinUnlockRule,
  UpgradeTrackId,
  UpgradeTrackLevel,
  UpgradeTrackStatBonuses,
  UpgradeTrackStepSpec,
} from '../types';
import {
  AIRCRAFT_UNLOCK_ANCHORS,
  COMPOSITE_LEVEL_THRESHOLDS,
  DISCOVERY_REWARDS,
  ECONOMY_VERSION,
  LEGACY_MIGRATION_ANCHORS,
  MAX_TRACK_LEVEL,
  SKY_COINS_MAX,
  STARTER_AIRCRAFT_IDS,
  TRACK_CUMULATIVE_BONUSES,
  TRACK_POWER_SCORES,
  TRACK_STEP_DELTA_LABELS_ZH,
  UPGRADE_TRACK_ORDER,
  deriveSkinPrice,
  deriveTrackUpgradeCost,
} from './anchors';

const VALID_AIRCRAFT_SET = new Set<AircraftId>(ALL_AIRCRAFT_IDS);
const VALID_SKIN_SET = new Set<SkinId>(SKIN_ROSTER.map((s) => s.id));
const VALID_EXPRESS_DIFFICULTIES = new Set<ExpressDifficultyId>(['standard', 'gale', 'apex']);

export const AIRCRAFT_UNLOCK_SPECS: readonly AircraftUnlockSpec[] = AIRCRAFT_UNLOCK_ANCHORS;

export const AIRCRAFT_UNLOCK_BY_ID: Record<AircraftId, AircraftUnlockSpec> = Object.fromEntries(
  AIRCRAFT_UNLOCK_SPECS.map((s) => [s.aircraftId, s])
);

export function getAircraftUnlockSpec(aircraftId: AircraftId): AircraftUnlockSpec | null {
  return AIRCRAFT_UNLOCK_BY_ID[aircraftId] ?? null;
}

export function getAircraftTier(aircraftId: AircraftId): AircraftTier {
  return AIRCRAFT_UNLOCK_BY_ID[aircraftId]?.tier ?? 'starter';
}

export function getAircraftPrice(aircraftId: AircraftId): number {
  return AIRCRAFT_UNLOCK_BY_ID[aircraftId]?.price ?? 0;
}

export const SKIN_UNLOCK_SPECS: readonly SkinUnlockRule[] = SKIN_ROSTER.map((skin) => {
  const craft = AIRCRAFT_BY_ID[skin.aircraftId];
  const isDefault = Boolean(craft && craft.defaultSkinId === skin.id);
  const tier = getAircraftTier(skin.aircraftId);
  if (isDefault) {
    return {
      skinId: skin.id,
      aircraftId: skin.aircraftId,
      rarity: skin.rarity,
      isDefault: true,
      price: 0,
      requiresMilestone: false,
      milestoneDescZh: null,
    };
  }
  const isLegendary = skin.rarity === 'legendary';
  return {
    skinId: skin.id,
    aircraftId: skin.aircraftId,
    rarity: skin.rarity,
    isDefault: false,
    price: deriveSkinPrice(isLegendary ? 'legendary' : 'epic', tier),
    requiresMilestone: isLegendary,
    milestoneDescZh: isLegendary ? '机型达到 Lv.5 或达成王牌精通' : null,
  };
});

export const SKIN_UNLOCK_BY_ID: Record<SkinId, SkinUnlockRule> = Object.fromEntries(
  SKIN_UNLOCK_SPECS.map((rule) => [rule.skinId, rule])
);

export function getSkinUnlockRule(skinId: SkinId): SkinUnlockRule | null {
  return SKIN_UNLOCK_BY_ID[skinId] ?? null;
}

export function createEmptyAircraftUpgrades(): AircraftUpgradeState {
  return { propulsion: 0, airframe: 0, avionics: 0 };
}

export function clampTrackLevel(level: unknown): UpgradeTrackLevel {
  if (typeof level !== 'number' || !Number.isFinite(level)) return 0;
  const rounded = Math.round(level);
  if (rounded <= 0) return 0;
  if (rounded >= MAX_TRACK_LEVEL) return MAX_TRACK_LEVEL;
  return rounded as UpgradeTrackLevel;
}

export function sanitizeAircraftUpgrades(
  raw?: Partial<AircraftUpgradeState> | null
): AircraftUpgradeState {
  return {
    propulsion: clampTrackLevel(raw?.propulsion),
    airframe: clampTrackLevel(raw?.airframe),
    avionics: clampTrackLevel(raw?.avionics),
  };
}

export function getTotalUpgradeSteps(upgrades?: Partial<AircraftUpgradeState> | null): number {
  const clean = sanitizeAircraftUpgrades(upgrades);
  return clean.propulsion + clean.airframe + clean.avionics;
}

/** Maps total track steps (0..9) to composite aircraftLevel (1..5): 0->1, 2->2, 4->3, 7->4, 9->5. */
export function computeCompositeAircraftLevel(
  upgrades?: Partial<AircraftUpgradeState> | null
): AircraftCompositeLevel {
  const total = getTotalUpgradeSteps(upgrades);
  let level: AircraftCompositeLevel = 1;
  for (let i = 0; i < COMPOSITE_LEVEL_THRESHOLDS.length; i++) {
    if (total >= COMPOSITE_LEVEL_THRESHOLDS[i]) {
      level = (i + 1) as AircraftCompositeLevel;
    }
  }
  return level;
}

export function getTrackCumulativeEffects(
  track: UpgradeTrackId,
  level: UpgradeTrackLevel
): UpgradeTrackStatBonuses {
  return TRACK_CUMULATIVE_BONUSES[track][clampTrackLevel(level)];
}

export function getTrackPowerScore(track: UpgradeTrackId, level: UpgradeTrackLevel): number {
  return TRACK_POWER_SCORES[track][clampTrackLevel(level)];
}

export function getTrackUpgradeCost(
  aircraftId: AircraftId,
  track: UpgradeTrackId,
  currentLevel: UpgradeTrackLevel
): number | null {
  if (!VALID_AIRCRAFT_SET.has(aircraftId) || !(track in TRACK_CUMULATIVE_BONUSES)) return null;
  const cur = clampTrackLevel(currentLevel);
  if (cur >= MAX_TRACK_LEVEL) return null;
  return deriveTrackUpgradeCost(getAircraftTier(aircraftId), (cur + 1) as 1 | 2 | 3);
}

export function getTrackStepSpec(
  aircraftId: AircraftId,
  track: UpgradeTrackId,
  targetLevel: 1 | 2 | 3
): UpgradeTrackStepSpec {
  const tier = getAircraftTier(aircraftId);
  const cost = deriveTrackUpgradeCost(tier, targetLevel);
  const cumulativePowerScore = TRACK_POWER_SCORES[track][targetLevel];
  const prevPower = TRACK_POWER_SCORES[track][targetLevel - 1];
  return {
    track,
    level: targetLevel,
    cost,
    deltaSummaryZh: TRACK_STEP_DELTA_LABELS_ZH[track][targetLevel - 1],
    cumulativePowerScore,
    marginalPowerScore: Number((cumulativePowerScore - prevPower).toFixed(4)),
    bonuses: TRACK_CUMULATIVE_BONUSES[track][targetLevel],
  };
}

export function getTotalAircraftMaxUpgradeCost(aircraftId: AircraftId): number {
  const tier = getAircraftTier(aircraftId);
  let sum = 0;
  for (const _track of UPGRADE_TRACK_ORDER) {
    sum +=
      deriveTrackUpgradeCost(tier, 1) +
      deriveTrackUpgradeCost(tier, 2) +
      deriveTrackUpgradeCost(tier, 3);
  }
  return sum;
}

export function getTotalEconomyCompletionCost(): {
  aircraftTotal: number;
  upgradesTotal: number;
  skinsTotal: number;
  grandTotal: number;
} {
  let aircraftTotal = 0;
  let upgradesTotal = 0;
  for (const craft of AIRCRAFT_ROSTER) {
    aircraftTotal += getAircraftPrice(craft.id);
    upgradesTotal += getTotalAircraftMaxUpgradeCost(craft.id);
  }
  let skinsTotal = 0;
  for (const rule of SKIN_UNLOCK_SPECS) {
    skinsTotal += rule.price;
  }
  return {
    aircraftTotal,
    upgradesTotal,
    skinsTotal,
    grandTotal: aircraftTotal + upgradesTotal + skinsTotal,
  };
}

function getDefaultSkinsForUnlocked(unlockedAircraft: readonly AircraftId[]): SkinId[] {
  const out: SkinId[] = [];
  for (const id of unlockedAircraft) {
    const craft = AIRCRAFT_BY_ID[id];
    if (craft && SKIN_BY_ID[craft.defaultSkinId]) {
      out.push(craft.defaultSkinId);
    }
  }
  return out;
}

export function createDefaultEconomyState(): EconomyState {
  const unlockedAircraft = [...STARTER_AIRCRAFT_IDS];
  const aircraftUpgrades: Record<AircraftId, AircraftUpgradeState> = {};
  for (const id of ALL_AIRCRAFT_IDS) {
    aircraftUpgrades[id] = createEmptyAircraftUpgrades();
  }
  return {
    version: ECONOMY_VERSION,
    skyCoins: 0,
    unlockedAircraft,
    unlockedSkins: getDefaultSkinsForUnlocked(unlockedAircraft),
    aircraftUpgrades,
    claimedLandmarkRewards: [],
    claimedEnclaveRewards: [],
    claimedMuseumRewards: [],
    selectedExpressDifficulty: 'standard',
  };
}

export function cloneEconomyState(state: EconomyState): EconomyState {
  const aircraftUpgrades: Record<AircraftId, AircraftUpgradeState> = {};
  for (const id of ALL_AIRCRAFT_IDS) {
    aircraftUpgrades[id] = sanitizeAircraftUpgrades(state.aircraftUpgrades?.[id]);
  }
  return {
    version: state.version,
    skyCoins: clampSkyCoins(state.skyCoins),
    unlockedAircraft: [...state.unlockedAircraft],
    unlockedSkins: [...state.unlockedSkins],
    aircraftUpgrades,
    claimedLandmarkRewards: [...state.claimedLandmarkRewards],
    claimedEnclaveRewards: [...state.claimedEnclaveRewards],
    claimedMuseumRewards: [...state.claimedMuseumRewards],
    selectedExpressDifficulty: state.selectedExpressDifficulty,
  };
}

export function clampSkyCoins(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(SKY_COINS_MAX, Math.round(value)));
}

export function sanitizeEconomyState(raw: unknown): EconomyState {
  const base = createDefaultEconomyState();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<EconomyState>;

  const unlockedSet = new Set<AircraftId>(STARTER_AIRCRAFT_IDS);
  if (Array.isArray(obj.unlockedAircraft)) {
    for (const id of obj.unlockedAircraft) {
      if (typeof id === 'string' && VALID_AIRCRAFT_SET.has(id)) {
        unlockedSet.add(id);
      }
    }
  }
  const unlockedAircraft = Array.from(unlockedSet);

  const skinSet = new Set<SkinId>(getDefaultSkinsForUnlocked(unlockedAircraft));
  if (Array.isArray(obj.unlockedSkins)) {
    for (const skinId of obj.unlockedSkins) {
      if (typeof skinId === 'string' && VALID_SKIN_SET.has(skinId)) {
        skinSet.add(skinId);
      }
    }
  }

  const aircraftUpgrades: Record<AircraftId, AircraftUpgradeState> = {};
  for (const id of ALL_AIRCRAFT_IDS) {
    aircraftUpgrades[id] = sanitizeAircraftUpgrades(obj.aircraftUpgrades?.[id]);
  }

  const claimedLandmarks = Array.isArray(obj.claimedLandmarkRewards)
    ? Array.from(new Set(obj.claimedLandmarkRewards.filter((id): id is string => typeof id === 'string' && id in LANDMARK_BY_ID)))
    : [];
  const claimedEnclaves = Array.isArray(obj.claimedEnclaveRewards)
    ? Array.from(new Set(obj.claimedEnclaveRewards.filter((id): id is string => typeof id === 'string' && id in ENCLAVE_BY_ID)))
    : [];
  const claimedMuseum = Array.isArray(obj.claimedMuseumRewards)
    ? Array.from(new Set(obj.claimedMuseumRewards.filter((id): id is string => typeof id === 'string' && id in LOOT_BY_ID)))
    : [];

  const selectedExpressDifficulty: ExpressDifficultyId =
    typeof obj.selectedExpressDifficulty === 'string' &&
    VALID_EXPRESS_DIFFICULTIES.has(obj.selectedExpressDifficulty as ExpressDifficultyId)
      ? (obj.selectedExpressDifficulty as ExpressDifficultyId)
      : 'standard';

  return {
    version: ECONOMY_VERSION,
    skyCoins: clampSkyCoins(obj.skyCoins),
    unlockedAircraft,
    unlockedSkins: Array.from(skinSet),
    aircraftUpgrades,
    claimedLandmarkRewards: claimedLandmarks,
    claimedEnclaveRewards: claimedEnclaves,
    claimedMuseumRewards: claimedMuseum,
    selectedExpressDifficulty,
  };
}

export interface LegacyProgressMigrationInput {
  totalRuns?: number;
  discoveredLandmarks?: readonly string[];
  discoveredEnclaves?: readonly string[];
  museumItemIds?: readonly string[];
}

/**
 * Migrates a pre-economy v2 save cleanly into an EconomyState with fair starter compensation
 * for already-discovered landmarks/enclaves/museum items and prior completed runs.
 */
export function migrateLegacyProgressToEconomy(
  legacy: LegacyProgressMigrationInput
): EconomyState {
  let state = createDefaultEconomyState();
  const priorRuns = Math.max(0, Math.round(legacy.totalRuns ?? 0));
  const runBonus = Math.min(
    LEGACY_MIGRATION_ANCHORS.maxPriorRunCompensation,
    priorRuns * LEGACY_MIGRATION_ANCHORS.skyCoinsPerPriorRun
  );
  if (runBonus > 0) {
    state = creditSkyCoins(state, runBonus);
  }
  for (const lmId of legacy.discoveredLandmarks ?? []) {
    state = claimLandmarkDiscoveryReward(state, lmId).state;
  }
  for (const enclaveId of legacy.discoveredEnclaves ?? []) {
    state = claimEnclaveDiscoveryReward(state, enclaveId).state;
  }
  if (legacy.museumItemIds && legacy.museumItemIds.length > 0) {
    state = claimMuseumDiscoveryRewards(state, legacy.museumItemIds).state;
  }
  return state;
}

// ---------------------------------------------------------------------------
// Pure Queries & Atomic Immutable Transactions
// ---------------------------------------------------------------------------

export function isAircraftUnlocked(state: EconomyState, aircraftId: AircraftId): boolean {
  return state.unlockedAircraft.includes(aircraftId);
}

/** Free Flight permits flying all 8 aircraft as trial flights; active modes require unlock. */
export function canUseAircraftInMode(
  state: EconomyState,
  aircraftId: AircraftId,
  mode: GameMode
): boolean {
  if (!VALID_AIRCRAFT_SET.has(aircraftId)) return false;
  if (mode === 'free-flight' || mode === 'skywriting') return true;
  return isAircraftUnlocked(state, aircraftId);
}

export function getAircraftCompositeLevel(
  state: EconomyState,
  aircraftId: AircraftId
): AircraftCompositeLevel {
  return computeCompositeAircraftLevel(state.aircraftUpgrades[aircraftId]);
}

export function creditSkyCoins(state: EconomyState, delta: number): EconomyState {
  if (!Number.isFinite(delta) || delta === 0) return cloneEconomyState(state);
  const next = cloneEconomyState(state);
  next.skyCoins = clampSkyCoins(next.skyCoins + Math.round(delta));
  return next;
}

function hasSufficientFiniteBalance(skyCoins: unknown, required: number): boolean {
  return (
    typeof skyCoins === 'number' &&
    Number.isFinite(skyCoins) &&
    skyCoins >= 0 &&
    Math.floor(skyCoins) >= required
  );
}

export function canPurchaseAircraft(
  state: EconomyState,
  aircraftId: AircraftId
): { ok: boolean; price: number; error?: EconomyTransactionResult['error']; reasonZh?: string } {
  const spec = getAircraftUnlockSpec(aircraftId);
  if (!spec) {
    return { ok: false, price: 0, error: 'INVALID_TARGET', reasonZh: '无效机型' };
  }
  if (isAircraftUnlocked(state, aircraftId)) {
    return { ok: false, price: spec.price, error: 'ALREADY_OWNED', reasonZh: '已拥有该机型' };
  }
  if (!hasSufficientFiniteBalance(state.skyCoins, spec.price)) {
    return { ok: false, price: spec.price, error: 'INSUFFICIENT_FUNDS', reasonZh: '航券不足' };
  }
  return { ok: true, price: spec.price };
}

export function purchaseAircraft(
  state: EconomyState,
  aircraftId: AircraftId
): EconomyTransactionResult {
  const check = canPurchaseAircraft(state, aircraftId);
  if (!check.ok) {
    return { ok: false, error: check.error, reasonZh: check.reasonZh, spent: 0, gained: 0, state: cloneEconomyState(state) };
  }
  const next = cloneEconomyState(state);
  next.skyCoins = clampSkyCoins(next.skyCoins - check.price);
  next.unlockedAircraft.push(aircraftId);
  const craft = AIRCRAFT_BY_ID[aircraftId];
  if (craft && !next.unlockedSkins.includes(craft.defaultSkinId)) {
    next.unlockedSkins.push(craft.defaultSkinId);
  }
  return { ok: true, spent: check.price, gained: 0, state: next };
}

export function canUpgradeAircraftTrack(
  state: EconomyState,
  aircraftId: AircraftId,
  track: UpgradeTrackId
): { ok: boolean; cost: number; nextLevel: UpgradeTrackLevel; error?: EconomyTransactionResult['error']; reasonZh?: string } {
  if (!VALID_AIRCRAFT_SET.has(aircraftId) || !(track in TRACK_CUMULATIVE_BONUSES)) {
    return { ok: false, cost: 0, nextLevel: 0, error: 'INVALID_TARGET', reasonZh: '无效强化项' };
  }
  if (!isAircraftUnlocked(state, aircraftId)) {
    return { ok: false, cost: 0, nextLevel: 0, error: 'AIRCRAFT_LOCKED', reasonZh: '请先解锁该机型' };
  }
  const cur = clampTrackLevel(state.aircraftUpgrades[aircraftId]?.[track]);
  const cost = getTrackUpgradeCost(aircraftId, track, cur);
  if (cost === null) {
    return { ok: false, cost: 0, nextLevel: MAX_TRACK_LEVEL, error: 'MAX_LEVEL', reasonZh: '已达最高等级' };
  }
  if (!hasSufficientFiniteBalance(state.skyCoins, cost)) {
    return { ok: false, cost, nextLevel: (cur + 1) as UpgradeTrackLevel, error: 'INSUFFICIENT_FUNDS', reasonZh: '航券不足' };
  }
  return { ok: true, cost, nextLevel: (cur + 1) as UpgradeTrackLevel };
}

export function upgradeAircraftTrack(
  state: EconomyState,
  aircraftId: AircraftId,
  track: UpgradeTrackId
): EconomyTransactionResult {
  const check = canUpgradeAircraftTrack(state, aircraftId, track);
  if (!check.ok) {
    return { ok: false, error: check.error, reasonZh: check.reasonZh, spent: 0, gained: 0, state: cloneEconomyState(state) };
  }
  const next = cloneEconomyState(state);
  next.skyCoins = clampSkyCoins(next.skyCoins - check.cost);
  next.aircraftUpgrades[aircraftId][track] = check.nextLevel;
  return { ok: true, spent: check.cost, gained: 0, state: next };
}

export function isSkinMilestoneMet(
  state: EconomyState,
  skinId: SkinId,
  masteredAircraft: readonly AircraftId[] = []
): boolean {
  const rule = getSkinUnlockRule(skinId);
  if (!rule) return false;
  if (!rule.requiresMilestone) return true;
  if (masteredAircraft.includes(rule.aircraftId)) return true;
  return getAircraftCompositeLevel(state, rule.aircraftId) >= 5;
}

export function canPurchaseSkin(
  state: EconomyState,
  skinId: SkinId,
  masteredAircraft: readonly AircraftId[] = []
): { ok: boolean; price: number; error?: EconomyTransactionResult['error']; reasonZh?: string } {
  const rule = getSkinUnlockRule(skinId);
  if (!rule) {
    return { ok: false, price: 0, error: 'INVALID_TARGET', reasonZh: '无效涂装' };
  }
  if (state.unlockedSkins.includes(skinId)) {
    return { ok: false, price: rule.price, error: 'ALREADY_OWNED', reasonZh: '已拥有该涂装' };
  }
  if (!isAircraftUnlocked(state, rule.aircraftId)) {
    return { ok: false, price: rule.price, error: 'AIRCRAFT_LOCKED', reasonZh: '请先解锁对应机型' };
  }
  if (!isSkinMilestoneMet(state, skinId, masteredAircraft)) {
    return {
      ok: false,
      price: rule.price,
      error: 'MILESTONE_NOT_MET',
      reasonZh: rule.milestoneDescZh ?? '未达成里程碑条件',
    };
  }
  if (!hasSufficientFiniteBalance(state.skyCoins, rule.price)) {
    return { ok: false, price: rule.price, error: 'INSUFFICIENT_FUNDS', reasonZh: '航券不足' };
  }
  return { ok: true, price: rule.price };
}

export function purchaseSkin(
  state: EconomyState,
  skinId: SkinId,
  masteredAircraft: readonly AircraftId[] = []
): EconomyTransactionResult {
  const check = canPurchaseSkin(state, skinId, masteredAircraft);
  if (!check.ok) {
    return { ok: false, error: check.error, reasonZh: check.reasonZh, spent: 0, gained: 0, state: cloneEconomyState(state) };
  }
  const next = cloneEconomyState(state);
  next.skyCoins = clampSkyCoins(next.skyCoins - check.price);
  next.unlockedSkins.push(skinId);
  return { ok: true, spent: check.price, gained: 0, state: next };
}

export function claimLandmarkDiscoveryReward(
  state: EconomyState,
  landmarkId: string
): EconomyTransactionResult {
  const lm = LANDMARK_BY_ID[landmarkId];
  if (!lm) {
    return { ok: false, error: 'INVALID_TARGET', reasonZh: '无效地标', spent: 0, gained: 0, state: cloneEconomyState(state) };
  }
  if (state.claimedLandmarkRewards.includes(landmarkId)) {
    return { ok: false, error: 'ALREADY_OWNED', reasonZh: '已领取该地标首探航券', spent: 0, gained: 0, state: cloneEconomyState(state) };
  }
  const reward = DISCOVERY_REWARDS.landmarkByRegion[lm.regionTier] ?? 20;
  const next = cloneEconomyState(state);
  next.claimedLandmarkRewards.push(landmarkId);
  next.skyCoins = clampSkyCoins(next.skyCoins + reward);
  return { ok: true, spent: 0, gained: reward, state: next };
}

export function claimEnclaveDiscoveryReward(
  state: EconomyState,
  enclaveId: string
): EconomyTransactionResult {
  if (!(enclaveId in ENCLAVE_BY_ID)) {
    return { ok: false, error: 'INVALID_TARGET', reasonZh: '无效飞地', spent: 0, gained: 0, state: cloneEconomyState(state) };
  }
  if (state.claimedEnclaveRewards.includes(enclaveId)) {
    return { ok: false, error: 'ALREADY_OWNED', reasonZh: '已领取该飞地首探航券', spent: 0, gained: 0, state: cloneEconomyState(state) };
  }
  const reward = DISCOVERY_REWARDS.enclave;
  const next = cloneEconomyState(state);
  next.claimedEnclaveRewards.push(enclaveId);
  next.skyCoins = clampSkyCoins(next.skyCoins + reward);
  return { ok: true, spent: 0, gained: reward, state: next };
}

export function claimMuseumDiscoveryRewards(
  state: EconomyState,
  itemIds: readonly string[]
): { state: EconomyState; gained: number; newlyClaimedIds: string[] } {
  const next = cloneEconomyState(state);
  let gained = 0;
  const newlyClaimedIds: string[] = [];
  for (const id of itemIds) {
    const def = LOOT_BY_ID[id];
    if (!def || next.claimedMuseumRewards.includes(id)) continue;
    next.claimedMuseumRewards.push(id);
    newlyClaimedIds.push(id);
    gained += DISCOVERY_REWARDS.museumByRarity[def.rarity] ?? 20;
  }
  if (gained > 0) {
    next.skyCoins = clampSkyCoins(next.skyCoins + gained);
  }
  return { state: next, gained, newlyClaimedIds };
}
