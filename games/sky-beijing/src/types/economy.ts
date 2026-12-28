/**
 * Unified Economy, Progression, Difficulty Tiers, and Stat Pipeline contracts
 * for Sky Beijing (京城飞翼).
 */

import type { GameMode } from './core';
import type { CourierRigId, CourierShiftId } from './courier';
import type { RaidDifficultyId, TacticalGearId } from './expedition';
import type { AircraftId, AircraftStats, SkinId, UpgradeEffects, UpgradeRarity } from './progression';

export type DifficultyTier = 1 | 2 | 3;

export type ExpressDifficultyId = 'standard' | 'gale' | 'apex';

export type AircraftTier = 'starter' | 'mid' | 'flagship';

export type UpgradeTrackId = 'propulsion' | 'airframe' | 'avionics';

export type UpgradeTrackLevel = 0 | 1 | 2 | 3;

export type AircraftCompositeLevel = 1 | 2 | 3 | 4 | 5;

export type AircraftUpgradeState = Record<UpgradeTrackId, UpgradeTrackLevel>;

export type CurrencyExchangeSource = 'jingchao' | 'courierFunds';

export interface EconomyState {
  version: number;
  /** Unified outer currency: 航券 (integer, 0..999_999). */
  skyCoins: number;
  unlockedAircraft: AircraftId[];
  unlockedSkins: SkinId[];
  aircraftUpgrades: Record<AircraftId, AircraftUpgradeState>;
  /** One-time first-discovery skyCoins rewards already claimed. */
  claimedLandmarkRewards: string[];
  claimedEnclaveRewards: string[];
  claimedMuseumRewards: string[];
  selectedExpressDifficulty: ExpressDifficultyId;
}

export interface AircraftUnlockSpec {
  aircraftId: AircraftId;
  tier: AircraftTier;
  order: number;
  price: number;
  targetCumulativeHours: number;
  stageEffectiveVpm: number;
  unlockBudgetShare: number;
}

export interface UpgradeTrackMeta {
  id: UpgradeTrackId;
  labelZh: string;
  shortLabelZh: string;
  accentColor: string;
}

export interface UpgradeTrackStatBonuses {
  cruiseSpeedMult: number;
  boostSpeedMult: number;
  boostCapacityMult: number;
  boostRegenMult: number;
  turnRateMult: number;
  stabilityAdd: number;
  maxHullAdd: number;
  shieldChargesAdd: number;
  skillCooldownMult: number;
  pickupRadiusMult: number;
  deliveryRadiusMult: number;
  payloadWeightMult: number;
  expeditionScanSpeedMult: number;
  expeditionSafeColsAdd: number;
  courierInsulatedAdd: number;
  courierPaddedAdd: number;
  courierThermoDecayMult: number;
  courierFragileShockMult: number;
  courierDragMitigationAdd: number;
}

export interface UpgradeTrackStepSpec {
  track: UpgradeTrackId;
  level: 1 | 2 | 3;
  cost: number;
  deltaSummaryZh: string;
  /** Monotonic normalized combat/utility power contribution for economy audits. */
  cumulativePowerScore: number;
  marginalPowerScore: number;
  bonuses: UpgradeTrackStatBonuses;
}

export interface SkinUnlockRule {
  skinId: SkinId;
  aircraftId: AircraftId;
  rarity: UpgradeRarity;
  isDefault: boolean;
  price: number;
  requiresMilestone: boolean;
  milestoneDescZh: string | null;
}

export interface ExpressDifficultyContract {
  id: ExpressDifficultyId;
  tier: DifficultyTier;
  nameZh: string;
  badgeZh: string;
  recommendedLevel: AircraftCompositeLevel;
  rewardMult: number;
  entryFee: number;
  startingClockSec: number;
  clockGainMult: number;
  threatMult: number;
  hazardDensityMult: number;
  stormIntensityMult: number;
  scoreMult: number;
  expectedDurationSec: number;
  accentColor: string;
}

export interface ModeDifficultyMapping {
  mode: GameMode;
  difficultyId: string;
  tier: DifficultyTier;
  nameZh: string;
  recommendedLevel: AircraftCompositeLevel;
  rewardMult: number;
  entryFee: number;
  expectedDurationSec: number;
}

export interface ModeEconomyContract {
  mode: GameMode;
  labelZh: string;
  internalCurrency: 'none' | 'jingchao' | 'courierFunds';
  directSkyCoins: boolean;
  allowsTrialAircraft: boolean;
  supportsTimeFarming: boolean;
  difficulties: readonly ModeDifficultyMapping[];
}

export interface CurrencyExchangeContract {
  source: CurrencyExchangeSource;
  labelZh: string;
  unitNameZh: string;
  sourcePerSkyCoin: number;
  minStepSource: number;
  reserveFloor: number;
  maxSkyCoinsPerTx: number;
}

export interface EconomyRewardLine {
  id: string;
  labelZh: string;
  amount: number;
  category: 'run' | 'bonus' | 'discovery' | 'museum' | 'exchange';
}

export interface EconomySettlementBreakdown {
  mode: GameMode;
  totalSkyCoins: number;
  directSkyCoins: number;
  discoverySkyCoins: number;
  museumSkyCoins: number;
  previousBalance: number;
  newBalance: number;
  lines: EconomyRewardLine[];
}

export type EconomyTransactionError =
  | 'INVALID_TARGET'
  | 'ALREADY_OWNED'
  | 'AIRCRAFT_LOCKED'
  | 'MILESTONE_NOT_MET'
  | 'MAX_LEVEL'
  | 'INSUFFICIENT_FUNDS'
  | 'BELOW_RESERVE_FLOOR'
  | 'INVALID_AMOUNT';

export interface EconomyTransactionResult {
  ok: boolean;
  error?: EconomyTransactionError;
  reasonZh?: string;
  spent: number;
  gained: number;
  state: EconomyState;
}

export interface ExchangePreview {
  canExchange: boolean;
  source: CurrencyExchangeSource;
  currentSourceBalance: number;
  reserveFloor: number;
  maxExchangeableSource: number;
  maxSkyCoinsGain: number;
  sourceToSpend: number;
  skyCoinsToGain: number;
  remainingSource: number;
  error?: EconomyTransactionError;
  reasonZh?: string;
}

export interface ExchangeTransactionResult {
  ok: boolean;
  error?: EconomyTransactionError;
  reasonZh?: string;
  sourceSpent: number;
  skyCoinsGained: number;
  newSourceBalance: number;
  newSkyCoins: number;
  state: EconomyState;
}

export interface ResolvedExpressBuild {
  difficultyId: ExpressDifficultyId;
  tier: DifficultyTier;
  recommendedLevel: AircraftCompositeLevel;
  startingClockSec: number;
  clockGainMult: number;
  threatMult: number;
  hazardDensityMult: number;
  stormIntensityMult: number;
  scoreMult: number;
  rewardMult: number;
}

export interface ResolvedExpeditionBuild {
  difficultyId: RaidDifficultyId;
  cargoCols: number;
  cargoRows: number;
  safeCols: number;
  safeRows: number;
  maxWeight: number;
  scanSpeedMult: number;
  bountyDelaySec: number;
  hunterLockMult: number;
  revealRedRadiusPx: number;
  lightningDamageReduction: number;
  extraHullFromGear: number;
}

export interface ResolvedCourierBuild {
  shiftId: CourierShiftId;
  cols: number;
  rows: number;
  insulatedSlots: number;
  paddedSlots: number;
  maxWeightKg: number;
  thermoDecayMult: number;
  fragileShockMult: number;
  dragMitigation: number;
  extraMaxOrders: number;
  chainBonusCap: number;
  captureRadiusMult: number;
  captureSpeedMult: number;
  depotCooldownMult: number;
}

export interface ResolvedFreeFlightBuild {
  unlockAllAltitudes: boolean;
  zeroSkillCooldown: boolean;
  infiniteBoost: boolean;
  invulnerable: boolean;
}

export interface ResolvedAircraftBuild {
  aircraftId: AircraftId;
  mode: GameMode;
  compositeLevel: AircraftCompositeLevel;
  totalUpgradeSteps: number;
  upgrades: AircraftUpgradeState;
  stats: AircraftStats;
  passiveMods: UpgradeEffects;
  /** Multiplier applied to base active skill cooldown (0.45..1.0, or 0 in free-flight). */
  skillCooldownScale: number;
  effectiveSkillCooldownSec: number;
  express: ResolvedExpressBuild;
  expedition: ResolvedExpeditionBuild;
  courier: ResolvedCourierBuild;
  freeFlight: ResolvedFreeFlightBuild;
}

export interface ResolveAircraftBuildInput {
  aircraftId: AircraftId;
  mode: GameMode;
  upgrades?: Partial<AircraftUpgradeState> | null;
  runRelicStacks?: ReadonlyMap<string, number> | Record<string, number>;
  expressDifficultyId?: ExpressDifficultyId;
  raidDifficultyId?: RaidDifficultyId;
  tacticalGearIds?: readonly TacticalGearId[];
  courierShiftId?: CourierShiftId;
  courierRigLevels?: Partial<Record<CourierRigId, number>>;
  equippedCourierRigs?: readonly CourierRigId[];
  /** Optional base active skill cooldown in seconds (defaults to 10s if omitted). */
  baseSkillCooldownSec?: number;
}

export type PlayerArchetypeId =
  | 'express_only'
  | 'expedition_greedy'
  | 'expedition_cautious'
  | 'courier_specialist'
  | 'balanced_multi';

export interface VpmAuditRow {
  mode: GameMode;
  difficultyId: string;
  tier: DifficultyTier;
  targetVpm: number;
  directVpm: number;
  exchangeVpm: number;
  totalVpm: number;
  directDeviationRatio: number;
  totalDeviationRatio: number;
  withinEnvelope: boolean;
}

export interface ArbitrageAuditResult {
  passed: boolean;
  maxObservedVpmRatio: number;
  violations: string[];
}

export interface SimulationMilestoneHours {
  firstNewAircraftHr: number | null;
  firstLevel3Hr: number | null;
  firstLevel5Hr: number | null;
  allMidAircraftHr: number | null;
  all8AircraftHr: number | null;
  fullCompletionHr: number | null;
}

export interface ArchetypeSimulationResult {
  archetype: PlayerArchetypeId;
  seed: number;
  simulatedHours: number;
  runsCompleted: number;
  bankruptcies: number;
  totalSkyCoinsEarned: number;
  totalSkyCoinsSpent: number;
  endingSkyCoins: number;
  unlockedAircraftCount: number;
  maxedAircraftCount: number;
  unlockedSkinsCount: number;
  effectiveAvgVpm: number;
  milestones: SimulationMilestoneHours;
}

export interface PercentileTriple {
  p10: number | null;
  p50: number | null;
  p90: number | null;
}

export interface ArchetypeMonteCarloSummary {
  archetype: PlayerArchetypeId;
  trials: number;
  simulatedHours: number;
  bankruptcyRate: number;
  avgEffectiveVpm: number;
  firstNewAircraftHr: PercentileTriple;
  firstLevel3Hr: PercentileTriple;
  all8AircraftHr: PercentileTriple;
  endingSkyCoins: { p10: number; p50: number; p90: number };
  unlockedAircraftAtEnd: { p10: number; p50: number; p90: number };
}

export interface MonteCarloSuiteSummary {
  trialsPerArchetype: number;
  simulatedHours: number;
  archetypes: Record<PlayerArchetypeId, ArchetypeMonteCarloSummary>;
}
