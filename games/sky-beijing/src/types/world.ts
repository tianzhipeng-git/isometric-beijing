/**
 * World geography, Express Acts, Expedition Vaults, Enclaves, Sky-Canvas Painting,
 * and Postcard contracts for Sky Beijing (京城飞翼).
 */

import type {
  AltitudeTier,
  DailyMedal,
  GameMode,
  RunOutcome,
  StuntId,
  WeatherType,
  WorldCoord,
} from './core';
import type {
  CargoContainerKind,
  LootRarity,
  RaidDifficultyId,
  TacticalGearId,
} from './expedition';
import type { AircraftId, AircraftRank, SkinId } from './progression';

export type LandmarkCategory = 'imperial' | 'skyline' | 'park' | 'culture' | 'transit' | 'horizon';
export type RegionTier = 'core' | 'mid_ring' | 'outer';
export type ContractTier = 'hop' | 'express' | 'imperial';
export type ContractCondition = 'any' | 'low_pass' | 'dive_finish' | 'boost_pass';

export interface LandmarkDef {
  id: string;
  nameZh: string;
  nameEn: string;
  district: string;
  category: LandmarkCategory;
  /** Spatial tier for Expedition multipliers & outer-Beijing economy. */
  regionTier: RegionTier;
  /** Preferred Express Act tier (1 = Imperial Core, 2 = Mid-Ring, 3 = Greater Beijing Climax). */
  actTier: 1 | 2 | 3;
  coord: WorldCoord;
  fineCoord: WorldCoord | null;
  lonLat: [number, number];
  inFineRegion: boolean;
  centralAxis: boolean;
  /** 2-character vermilion passport seal text. */
  sealGlyph: string;
  factZh: string;
  factEn: string;
  /** Delivery beacon radius in coarse px. */
  deliveryRadius: number;
  baseScore: number;
  preferredAlt: AltitudeTier;
  featureTag?: 'water' | 'thermal' | 'wind_tunnel' | 'axis';
}

export type WaterZone =
  | {
      id: string;
      nameZh: string;
      shape: 'circle';
      coord: WorldCoord;
      radius: number;
    }
  | {
      id: string;
      nameZh: string;
      shape: 'ring';
      /** Hollow annular moat (e.g., Forbidden City Tongzi River) — water only between innerRadius..outerRadius. */
      coord: WorldCoord;
      innerRadius: number;
      outerRadius: number;
    }
  | {
      id: string;
      nameZh: string;
      shape: 'ellipse';
      coord: WorldCoord;
      rx: number;
      ry: number;
      rotationRad?: number;
    }
  | {
      id: string;
      nameZh: string;
      shape: 'polygon';
      coord: WorldCoord;
      boundingRadius: number;
      points: readonly WorldCoord[];
    }
  | {
      id: string;
      nameZh: string;
      shape: 'polyline';
      coord: WorldCoord;
      boundingRadius: number;
      points: readonly WorldCoord[];
      halfWidth: number;
    };

export interface ThermalZone {
  id: string;
  nameZh: string;
  coord: WorldCoord;
  radius: number;
  strength: number;
}

export interface WindCorridor {
  id: string;
  nameZh: string;
  /** Ordered centerline waypoints (3+ points define a graceful organic jetstream curve). */
  points: readonly WorldCoord[];
  halfWidth: number;
  speedBonus: number;
  bidirectional: boolean;
  accentColor?: string;
}

export interface EnclaveDef {
  id: string;
  nameZh: string;
  nameEn: string;
  subtitleZh: string;
  factZh: string;
  factEn: string;
  coord: WorldCoord;
  radius: number;
  sealGlyph: string;
  rewardScore: number;
  rewardClockSec: number;
  accentColor: string;
}

export interface EnclaveDiscovery {
  enclaveId: string;
  nameZh: string;
  sealGlyph: string;
  discoveredAtSec: number;
  isFirstTimeEver: boolean;
}

export interface ActiveContract {
  id: string;
  landmarkId: string;
  tier: ContractTier;
  condition: ContractCondition;
  rewardScore: number;
  rewardClock: number;
  distancePx: number;
}

export interface ExpressActDef {
  act: 1 | 2 | 3;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  mechanicTagZh: string;
  bannerTitleZh: string;
  bannerSubtitleZh: string;
  rewardSummaryZh: string;
  stopsRequired: number;
  cumulativeTarget: number;
  weatherPhases: readonly WeatherType[];
  hazardDensity: number;
  lightningIntervalSec: number;
  gustIntervalSec: number;
  clockBonusOnClear: number;
  scoreBonusOnClear: number;
  hullRepairOnClear: number;
  accentColor: string;
  themeColor: string;
}

export interface ActTransitionBanner {
  act: number;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  mechanicTagZh: string;
  rewardTextZh: string;
  accentColor: string;
  remainingSec: number;
  durationSec: number;
}

export interface RunStageInfo {
  /** Current Act (1..3) or 4+ during Endless Overdrive. */
  act: number;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  mechanicTagZh: string;
  stageStopsDone: number;
  stageStopsTarget: number;
  totalStopsDone: number;
  /** Target stops for Victory (10 in Express, null in Expedition / Free Flight / Endless). */
  victoryTargetStops: number | null;
  endlessOverdrive: boolean;
  threatLevel: number;
  accentColor: string;
}

export type ExpeditionVaultTier = 'core' | 'mid_ring' | 'outer' | 'enclave_mythic';

export interface ExpeditionTierMeta {
  tier: ExpeditionVaultTier;
  labelZh: string;
  labelEn: string;
  multiplier: number;
  baseScore: number;
  clockBonusSec: number;
  color: string;
  glowColor: string;
  grantsDraft: boolean;
}

export const EXPEDITION_TIER_META: Record<ExpeditionVaultTier, ExpeditionTierMeta> = {
  core: {
    tier: 'core',
    labelZh: '内城宝匣',
    labelEn: 'Core Vault',
    multiplier: 1.0,
    baseScore: 1200,
    clockBonusSec: 8,
    color: '#68E4CD',
    glowColor: 'rgba(104, 228, 205, 0.35)',
    grantsDraft: false,
  },
  mid_ring: {
    tier: 'mid_ring',
    labelZh: '环城珍藏',
    labelEn: 'Mid-Ring Cache',
    multiplier: 1.8,
    baseScore: 2200,
    clockBonusSec: 14,
    color: '#2EC4F1',
    glowColor: 'rgba(46, 196, 241, 0.42)',
    grantsDraft: false,
  },
  outer: {
    tier: 'outer',
    labelZh: '远郊秘宝',
    labelEn: 'Outer Relic',
    multiplier: 2.8,
    baseScore: 3800,
    clockBonusSec: 22,
    color: '#B86BFF',
    glowColor: 'rgba(184, 107, 255, 0.48)',
    grantsDraft: true,
  },
  enclave_mythic: {
    tier: 'enclave_mythic',
    labelZh: '飞地神话',
    labelEn: 'Enclave Mythic',
    multiplier: 5.0,
    baseScore: 7500,
    clockBonusSec: 30,
    color: '#F5B82E',
    glowColor: 'rgba(245, 184, 46, 0.56)',
    grantsDraft: true,
  },
};

export interface ExpeditionBeacon {
  id: string;
  landmarkId: string;
  nameZh: string;
  nameEn: string;
  district: string;
  coord: WorldCoord;
  radius: number;
  tier: ExpeditionVaultTier;
  multiplier: number;
  rewardScore: number;
  rewardClock: number;
  grantsDraft: boolean;
  color: string;
  distanceKm?: number;
  bearingRad?: number;
  claimed: boolean;
  enclaveId?: string;
}

export interface PaintPoint {
  x: number;
  y: number;
  width: number;
}

export interface PaintStroke {
  id: number;
  color: string;
  glowColor: string;
  width: number;
  points: PaintPoint[];
}

export interface PaintBrushConfig {
  enabled: boolean;
  color: string;
  glowColor: string;
  width: number;
}

export interface SkyPaintState extends PaintBrushConfig {
  strokeCount: number;
  pointCount: number;
  canUndo: boolean;
}

export interface SkyPaintColorDef {
  id: string;
  nameZh: string;
  color: string;
  glowColor: string;
}

export const SKY_PAINT_PALETTE: readonly SkyPaintColorDef[] = [
  { id: 'vermilion', nameZh: '丹霞朱红', color: '#EE4B38', glowColor: 'rgba(238, 75, 56, 0.55)' },
  { id: 'imperial_gold', nameZh: '琉璃鎏金', color: '#F5C445', glowColor: 'rgba(245, 196, 69, 0.55)' },
  { id: 'jade', nameZh: '翠湖碧玉', color: '#1EE0C2', glowColor: 'rgba(30, 224, 194, 0.55)' },
  { id: 'porcelain', nameZh: '青花瓷蓝', color: '#38B8FF', glowColor: 'rgba(56, 184, 255, 0.55)' },
  { id: 'orchid', nameZh: '云霞兰紫', color: '#C075FF', glowColor: 'rgba(192, 117, 255, 0.55)' },
  { id: 'coral', nameZh: '落日绯橙', color: '#FF7D45', glowColor: 'rgba(255, 125, 69, 0.55)' },
  { id: 'plum_rose', nameZh: '寒梅绛粉', color: '#FF5E9C', glowColor: 'rgba(255, 94, 156, 0.55)' },
  { id: 'snow_white', nameZh: '瑞雪银白', color: '#F5FAFF', glowColor: 'rgba(216, 243, 255, 0.6)' },
] as const;

export interface PostcardLootEntry {
  itemId: string;
  nameZh: string;
  rarity: LootRarity;
  container: CargoContainerKind;
  value: number;
}

export interface PostcardExpeditionData {
  extracted: boolean;
  difficultyId: RaidDifficultyId;
  equippedGear: TacticalGearId[];
  entryCost: number;
  gearCost: number;
  totalCost: number;
  safeKeptValue: number;
  totalExtractedValue: number;
  lostValue: number;
  netProfit: number;
  keptItems: PostcardLootEntry[];
  lostItems: PostcardLootEntry[];
  rating?: {
    grade: string;
    titleZh: string;
    accentColor: string;
    glowColor: string;
    tags?: string[];
  };
}

export interface FlightPostcardData {
  outcome: RunOutcome;
  score: number;
  grade: 'S+' | 'S' | 'A' | 'B' | 'C';
  maxCombo: number;
  deliveries: number;
  vaultsClaimed: number;
  distanceKm: number;
  durationSec: number;
  maxSpeedKmh?: number;
  aircraftId: AircraftId;
  skinId?: SkinId;
  aircraftRank: AircraftRank;
  actReached: number;
  endlessOverdrive: boolean;
  mode: GameMode;
  dailySeed: string | null;
  dailyMedal: DailyMedal;
  dailyObjectivesCompleted: number;
  dailyObjectivesTotal: number;
  stampsEarned: string[];
  enclavesFound: string[];
  stuntsPerformed: StuntId[];
  trail: WorldCoord[];
  paintStrokes: PaintStroke[];
  expeditionData?: PostcardExpeditionData | null;
  skyCoinsEarned?: number;
  skywritingTitle?: string;
}

export const EXPRESS_ACTS: readonly ExpressActDef[] = [
  {
    act: 1,
    titleZh: '第一幕 · 古堡晨钟',
    titleEn: 'Act I · Amber Dawn',
    subtitleZh: '飞越中线城区与碧波湖苑，掠水充能并规避风筝，完成 3 站急递',
    mechanicTagZh: '晨曦核心 · 掠水启航',
    bannerTitleZh: '第一幕 · 古堡晨钟',
    bannerSubtitleZh: '琥珀晨光初现，完成 3 站核心急递晋级中环空域',
    rewardSummaryZh: '+14s 航时 · 修复 1 点耐久 · 遗物三选一',
    stopsRequired: 3,
    cumulativeTarget: 3,
    weatherPhases: ['dawn', 'noon'],
    hazardDensity: 1.0,
    lightningIntervalSec: 0,
    gustIntervalSec: 15,
    clockBonusOnClear: 14,
    scoreBonusOnClear: 1500,
    hullRepairOnClear: 1,
    accentColor: '#F5B82E',
    themeColor: '#FFB88C',
  },
  {
    act: 2,
    titleZh: '第二幕 · 环城逐风',
    titleEn: 'Act II · Ringwind Chase',
    subtitleZh: '落日与瑞雪交织环城空域，风廊加速、疾速穿门与雷击预警启动',
    mechanicTagZh: '环城风廊 · 落日瑞雪',
    bannerTitleZh: '第二幕 · 环城逐风',
    bannerSubtitleZh: '气象切换至落日与瑞雪！突破中环风廊与 3 站封锁',
    rewardSummaryZh: '+16s 航时 · +3000 分 · 遗物三选一',
    stopsRequired: 3,
    cumulativeTarget: 6,
    weatherPhases: ['sunset', 'snow'],
    hazardDensity: 1.65,
    lightningIntervalSec: 8.2,
    gustIntervalSec: 9.0,
    clockBonusOnClear: 16,
    scoreBonusOnClear: 3000,
    hullRepairOnClear: 1,
    accentColor: '#FF8A54',
    themeColor: '#D8F3FF',
  },
  {
    act: 3,
    titleZh: '第三幕 · 雷雪决战',
    titleEn: 'Act III · Storm & Blizzard Finale',
    subtitleZh: '全境雷暴与暴风雪降临！驰骋山岭、水库与枢纽完成 4 站终极凯旋',
    mechanicTagZh: '全境风暴 · 远郊终章',
    bannerTitleZh: '第三幕 · 雷雪决战',
    bannerSubtitleZh: '全境雷雪空域开启！征服远郊 4 站终极航线凯旋云端',
    rewardSummaryZh: '圆满凯旋 · 解锁无尽超频',
    stopsRequired: 4,
    cumulativeTarget: 10,
    weatherPhases: ['storm', 'snow'],
    hazardDensity: 2.35,
    lightningIntervalSec: 4.6,
    gustIntervalSec: 6.0,
    clockBonusOnClear: 20,
    scoreBonusOnClear: 6000,
    hullRepairOnClear: 0,
    accentColor: '#38E8D8',
    themeColor: '#8FB8FF',
  },
] as const;

export const EXPRESS_VICTORY_STOPS = 10;
export const EXPEDITION_DURATION_SEC = 150;
export const BASE_FEVER_COMBO = 6;
