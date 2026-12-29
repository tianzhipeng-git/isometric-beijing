/**
 * Mode 2 "全境寻珍 · 云端摸金撤离" TypeScript contracts.
 * Covers loot, contraband, relic sets, threat tiers, loadout/consumables,
 * hideout facilities, faction contracts, black market, cargo, and persistent stash v2.
 * Re-exports Combat & World Expedition sub-contracts as a single import surface.
 */

import type { AltitudeTier, SoundEventId, WorldCoord } from './core';
import type { AircraftId } from './progression';
import type { RegionTier } from './world';
import type { ExpeditionWeaponId } from './expeditionCombat';
import type { ExpeditionDistrictId, ExtractionPointKind } from './expeditionWorld';

export * from './expeditionCombat';
export * from './expeditionWorld';

export type LootRarity = 'green' | 'blue' | 'purple' | 'gold' | 'red';

export type LootZoneTier = RegionTier | 'enclave';

export type LootItemKind = 'collectible' | 'contraband' | 'keycard' | 'salvage';

export type ExpeditionSoundId =
  | 'loot_scan'
  | 'loot_gold'
  | 'loot_red'
  | 'extract_alarm'
  | 'extract_success'
  | 'hunter_intercept';

export interface LootRarityMeta {
  id: LootRarity;
  labelZh: string;
  color: string;
  glowColor: string;
  badgeBg: string;
  textColor: string;
  scanSecRange: readonly [number, number];
  soundId: ExpeditionSoundId | SoundEventId;
  sortOrder: number;
  triggersBounty: boolean;
}

export const LOOT_RARITY_ORDER: readonly LootRarity[] = [
  'green',
  'blue',
  'purple',
  'gold',
  'red',
] as const;

export const LOOT_RARITY_ORDER_DESC: readonly LootRarity[] = [
  'red',
  'gold',
  'purple',
  'blue',
  'green',
] as const;

export const LOOT_RARITY_META: Record<LootRarity, LootRarityMeta> = {
  green: {
    id: 'green', labelZh: '寻常', color: '#4CD98A',
    glowColor: 'rgba(76, 217, 138, 0.30)', badgeBg: 'rgba(76, 217, 138, 0.20)',
    textColor: '#A9F5C9', scanSecRange: [0.3, 0.4], soundId: 'token',
    sortOrder: 1, triggersBounty: false,
  },
  blue: {
    id: 'blue', labelZh: '精良', color: '#38B8FF',
    glowColor: 'rgba(56, 184, 255, 0.36)', badgeBg: 'rgba(56, 184, 255, 0.22)',
    textColor: '#A6E0FF', scanSecRange: [0.45, 0.65], soundId: 'token',
    sortOrder: 2, triggersBounty: false,
  },
  purple: {
    id: 'purple', labelZh: '稀世', color: '#B86BFF',
    glowColor: 'rgba(184, 107, 255, 0.44)', badgeBg: 'rgba(184, 107, 255, 0.24)',
    textColor: '#E2BAFF', scanSecRange: [0.75, 1.0], soundId: 'vault_claim',
    sortOrder: 3, triggersBounty: false,
  },
  gold: {
    id: 'gold', labelZh: '大金', color: '#F5B82E',
    glowColor: 'rgba(245, 184, 46, 0.54)', badgeBg: 'rgba(245, 184, 46, 0.26)',
    textColor: '#FFE48F', scanSecRange: [1.2, 1.55], soundId: 'loot_gold',
    sortOrder: 4, triggersBounty: false,
  },
  red: {
    id: 'red', labelZh: '大红', color: '#FF4655',
    glowColor: 'rgba(255, 70, 85, 0.64)', badgeBg: 'rgba(255, 70, 85, 0.28)',
    textColor: '#FFB3BA', scanSecRange: [2.0, 2.45], soundId: 'loot_red',
    sortOrder: 5, triggersBounty: true,
  },
};

export type RelicSetId =
  | 'imperial_axis'
  | 'royal_gardens'
  | 'olympic_metro'
  | 'frontier_passes'
  | 'old_beijing'
  | 'classified_vault';

export interface ContrabandSpec {
  /** Alert heat added per second while carried in cargo bay. */
  heatPerSec: number;
  /** Optional interval (sec) between periodic radar signal pings. */
  pingIntervalSec?: number;
  /** Stability integrity points (0..stabilityMax). */
  stabilityMax: number;
  /** Stability lost when taking hull damage. */
  hitStabilityLoss: number;
  /** Hull damage dealt if stability drops to 0 (cargo explodes & item destroyed). */
  explodeDamage: number;
  warningZh: string;
}

export interface LootItemDef {
  id: string;
  nameZh: string;
  rarity: LootRarity;
  itemKind: LootItemKind;
  gridW: 1 | 2 | 3;
  gridH: 1 | 2 | 3;
  /** Base valuation in 云钞 (¥). */
  baseValue: number;
  weight: number;
  scanDurationSec: number;
  iconPath: `/assets/icons/loot/${string}.webp`;
  /** `'webp'` for pre-rendered WebP icons; `'vector'` for thematic SVG emblems. */
  iconKind?: 'webp' | 'vector';
  originRegion: LootZoneTier;
  landmarkIds: readonly string[];
  enclaveIds?: readonly string[];
  districtIds?: readonly ExpeditionDistrictId[];
  /** Hidden/exclusive loot pool tag (excluded from standard Beijing crate rolls). */
  exclusivePool?: string;
  /** Defaults to true; `false` forbids placing volatile contraband inside Safe Box. */
  safeBoxAllowed?: boolean;
  volatility?: ContrabandSpec;
  keycardTargetDistrictId?: ExpeditionDistrictId;
  setId?: RelicSetId;
  loreZh: string;
}

export interface RelicSetBonusEffects {
  lootValueMult?: number;
  scanSpeedMult?: number;
  weaponCoolMult?: number;
  extractTimeMult?: number;
  consumableCostMult?: number;
  highTierWeightBonus?: number;
}

export interface RelicSetDef {
  id: RelicSetId;
  nameZh: string;
  itemIds: readonly string[];
  bonusLabelZh: string;
  accentColor: string;
  effects: RelicSetBonusEffects;
}

export type CrateTier = 'common' | 'royal' | 'secret' | 'enclave_vault';

export interface CrateDef {
  tier: CrateTier;
  nameZh: string;
  spritePath: string;
  accentColor: string;
  glowColor: string;
  slotCountRange: readonly [number, number];
  rarityBonus: number;
  searchRadius: number;
  maxSearchAlt: AltitudeTier;
  baseScanSpeedMult: number;
}

export type RaidDifficultyId =
  | 'hutong_knife'
  | 'ring_expedition'
  | 'classified_beijing'
  | 'blackout_apex';

export interface RaidDifficultyDef {
  id: RaidDifficultyId;
  nameZh: string;
  badgeZh: string;
  summaryZh: string;
  entryFee: number;
  durationSec: number;
  lootMult: number;
  redRateBonus: number;
  aiCount: number;
  threatMult: number;
  stormIntensity: number;
  accentColor: string;
  /** Optional keycard required for entry unless contact rep threshold is met. */
  requiredKeycardId?: string;
  minContactRepLevel?: number;
  contrabandChanceBonus?: number;
  eventCount?: number;
}

export type TacticalGearId =
  | 'red_radar'
  | 'titanium_safebox'
  | 'ecm_chaff'
  | 'heavy_armor_coat'
  | 'stealth_baffle'
  | 'cargo_stabilizer';

export interface TacticalGearEffects {
  revealRedRadiusPx?: number;
  extraSafeCols?: number;
  extraSafeRows?: number;
  bountyDelaySec?: number;
  hunterLockMult?: number;
  extraHull?: number;
  lightningDamageReduction?: number;
  heatRateMult?: number;
  overloadPenaltyMult?: number;
  contrabandStabilityMult?: number;
  extraFlares?: number;
  weaponCoolMult?: number;
}

export interface TacticalGearDef {
  id: TacticalGearId;
  nameZh: string;
  effectZh: string;
  cost: number;
  accentColor: string;
  effects: TacticalGearEffects;
}

export type ExpeditionConsumableId =
  | 'repair_kit'
  | 'flare_decoy'
  | 'signal_jammer'
  | 'scan_pulse'
  | 'extract_flare';

export interface ExpeditionConsumableDef {
  id: ExpeditionConsumableId;
  nameZh: string;
  effectZh: string;
  cost: number;
  maxStack: number;
  cooldownSec: number;
  accentColor: string;
}

export interface ConsumableLoadoutSlot {
  id: ExpeditionConsumableId;
  count: number;
}

export interface ActiveConsumableSlot {
  slotIndex: 0 | 1;
  id: ExpeditionConsumableId;
  nameZh: string;
  remaining: number;
  maxCount: number;
  cooldownRemaining: number;
  cooldownMax: number;
  activeRemaining: number;
  accentColor: string;
}

export interface AircraftCargoSpec {
  aircraftId: AircraftId;
  cargoCols: number;
  cargoRows: number;
  safeCols: number;
  safeRows: number;
  maxWeight: number;
  roleNoteZh: string;
}

// ---------------------------------------------------------------------------
// Hideout, Faction Contacts, Contracts & Black Market Contracts
// ---------------------------------------------------------------------------

export type HideoutFacilityId =
  | 'safe_vault'
  | 'armory_bench'
  | 'intel_center'
  | 'cargo_rig'
  | 'museum_wing';

export interface HideoutFacilityLevelSpec {
  level: 1 | 2 | 3 | 4;
  costJingchao: number;
  salvageCost: Record<string, number>;
  effectSummaryZh: string;
}

export interface HideoutFacilityDef {
  id: HideoutFacilityId;
  nameZh: string;
  accentColor: string;
  maxLevel: 4;
  levels: readonly [
    HideoutFacilityLevelSpec,
    HideoutFacilityLevelSpec,
    HideoutFacilityLevelSpec,
    HideoutFacilityLevelSpec,
  ];
}

export interface HideoutBonusSummary {
  extraSafeCols: number;
  extraSafeRows: number;
  extraCargoCols: number;
  extraWeightKg: number;
  scanSpeedMult: number;
  lootValueMult: number;
  loadoutCostMult: number;
  consumableSlots: 1 | 2;
  weaponCoolMult: number;
  heatRateMult: number;
  intelPreviewEnabled: boolean;
  autoSafePurple: boolean;
}

export type ContactId = 'curator_lu' | 'broker_tie' | 'hunter_shuang';

export interface ContactDef {
  id: ContactId;
  nameZh: string;
  roleZh: string;
  accentColor: string;
  repThresholds: readonly [number, number, number, number, number];
}

export interface ContactProgressState {
  xp: number;
  level: 1 | 2 | 3 | 4 | 5;
}

export type ContractObjectiveKind =
  | 'visit_districts'
  | 'extract_value'
  | 'extract_zone_loot'
  | 'extract_contraband'
  | 'extract_rarity_count'
  | 'extract_via_kind'
  | 'kill_rivals'
  | 'kill_archetype'
  | 'perfect_counter'
  | 'emp_stun'
  | 'breach_vault'
  | 'hack_relay'
  | 'complete_event'
  | 'complete_tier_clean'
  | 'activate_relic_set';

export interface ContractReward {
  jingchao: number;
  repXp: number;
  keycards?: Record<string, number>;
  salvage?: Record<string, number>;
}

export interface ContractDef {
  id: string;
  contactId: ContactId;
  chainOrder: number;
  prereqContractId?: string;
  titleZh: string;
  objectiveZh: string;
  kind: ContractObjectiveKind;
  targetCount: number;
  /** Optional filters depending on `kind`. */
  targetDistrictId?: ExpeditionDistrictId;
  targetExtractKind?: ExtractionPointKind;
  targetRarity?: LootRarity;
  targetDifficultyId?: RaidDifficultyId;
  targetArchetype?: import('./expeditionCombat').AiRivalArchetype;
  /** If true, progress only counts when the raid extracts successfully. */
  requiresExtract: boolean;
  reward: ContractReward;
}

export interface ActiveContractProgress {
  contractId: string;
  contactId: ContactId;
  titleZh: string;
  objectiveZh: string;
  current: number;
  target: number;
  completed: boolean;
  accentColor: string;
}

export type BlackMarketOfferKind = 'keycard' | 'consumable_pack' | 'salvage_crate';

export interface BlackMarketOffer {
  id: string;
  kind: BlackMarketOfferKind;
  titleZh: string;
  detailZh: string;
  costJingchao: number;
  salvageCost?: Record<string, number>;
  grantKeycards?: Record<string, number>;
  grantSalvage?: Record<string, number>;
  grantJingchao?: number;
  accentColor: string;
  purchased?: boolean;
}

// ---------------------------------------------------------------------------
// Runtime Cargo, Crates, Drops & Persistent Stash State (v2)
// ---------------------------------------------------------------------------

export type CargoContainerKind = 'cargo' | 'safe';

export interface CargoPlacement {
  instanceId: string;
  itemId: string;
  container: CargoContainerKind;
  col: number;
  row: number;
  rotated: boolean;
  width: number;
  height: number;
  value: number;
  /** 0..1 remaining stability for volatile contraband items. */
  stability01?: number;
}

export interface LootScanSlot {
  slotIndex: number;
  itemId: string;
  scanDurationSec: number;
  scannedSec: number;
  revealed: boolean;
  taken: boolean;
}

export interface LootScanState {
  activeCrateId: string | null;
  activeSlotIndex: number;
  isScanning: boolean;
  currentRarity: LootRarity | null;
  progress01: number;
  totalRevealed: number;
  totalSlots: number;
}

export interface ActiveCrate {
  id: string;
  tier: CrateTier;
  zone: LootZoneTier;
  districtId?: ExpeditionDistrictId;
  coord: WorldCoord;
  landmarkId?: string;
  enclaveId?: string;
  items: LootScanSlot[];
  opened: boolean;
  depleted: boolean;
  claimedByAiId?: string;
}

export interface DroppedLootBag {
  id: string;
  coord: WorldCoord;
  itemIds: string[];
  expiresInSec: number;
  hasRed: boolean;
  sourceLabelZh: string;
  neverExpires?: boolean;
  pickupCooldownSec?: number;
}

export interface MuseumEntry {
  itemId: string;
  firstExtractedAt: string;
  extractedCount: number;
  highestValue: number;
}

export interface ExpeditionStashState {
  version: number;
  jingchao: number;
  totalRaids: number;
  totalExtractions: number;
  redExtractedCount: number;
  bestRaidValue: number;
  museum: Record<string, MuseumEntry>;
  lastDifficultyId: RaidDifficultyId;
  lastGearIds: TacticalGearId[];
  lastWeaponId: ExpeditionWeaponId;
  lastConsumables: ConsumableLoadoutSlot[];
  lastKeycardIds: string[];
  hideoutLevels: Record<HideoutFacilityId, number>;
  salvage: Record<string, number>;
  keycards: Record<string, number>;
  contacts: Record<ContactId, ContactProgressState>;
  activeContractIds: string[];
  completedContractIds: string[];
  contractProgress: Record<string, number>;
  blackMarketSeed: string;
  blackMarketRefreshCount: number;
  blackMarketBoughtIds: string[];
  hotDemandItemIds: string[];
}
