/**
 * Declarative Entity Catalog & Mode Spawn Profiles for Sky Beijing.
 * Single source of truth for world entity roles, polarities, collision capabilities,
 * default spawn parameters, visual metadata, and declarative effect payloads.
 */

import type {
  AltitudeTier,
  EntityType,
  HazardTelegraphKind,
  SoundEventId,
  StuntId,
  VfxEventKind,
  WeatherPhase,
} from '../types';
import type { EffectPayload } from '../game/statusEffects';

export type CatalogEntityType = EntityType;
export type DynamicCatalogEntityType = Exclude<EntityType, 'delivery_beacon' | 'thermal'>;
export type EntityRole = 'pickup' | 'hazard' | 'zone' | 'beacon';
export type EntityPolarity = 'positive' | 'negative' | 'neutral';

export interface EntityCapabilities {
  magnetizable: boolean;
  /** If true, only pulled when Magnet Tether relic or vacuum skill is active (e.g. `sky_ring`). */
  magnetNeedsTetherOrSkill?: boolean;
  shatterable: boolean;
  zappable: boolean;
  celestialZappable?: boolean;
  galeClearable: boolean;
  diveClearable: boolean;
  stratosphereDiveClearable?: boolean;
  altStrict: boolean;
  altTolerance?: number;
  /** Survives player collision without being removed (e.g. `storm_cell`). */
  persistent: boolean;
}

export interface EntitySpawnDefaults {
  radius: number;
  altTiers: readonly AltitudeTier[];
  maxAgeRange?: readonly [number, number];
  speedRange?: readonly [number, number];
  windDriftFactor?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
}

export interface EntityVisualMeta {
  spriteKey?: string;
  basePx: number;
  bobAmp: number;
  bobFreq: number;
  spinRate: number;
  castShadow: boolean;
  cullPad: number;
  haloColor?: string;
  customRender?: 'storm_cell' | 'thermal' | 'delivery_beacon' | 'skill_orb';
  fallbackFps?: number;
  rotateByHeading?: boolean;
}

export interface EntityFxMeta {
  eventKind?: 'ring' | 'slalom' | 'token' | 'lantern' | 'skill_pickup' | 'damage' | 'shatter';
  text?: string;
  damageLabel?: string;
  color: string;
  soundEvent?: SoundEventId;
  vfxKind?: VfxEventKind;
  trauma?: number;
  hitstopSec?: number;
  grazeStuntId?: StuntId;
  grazeMinSpeed?: number;
}

export interface EntityDef {
  type: CatalogEntityType;
  labelZh: string;
  role: EntityRole;
  polarity: EntityPolarity;
  capabilities: EntityCapabilities;
  spawn: EntitySpawnDefaults;
  visual: EntityVisualMeta;
  effect?: EffectPayload;
  fx: EntityFxMeta;
}

const PICKUP_CAPS: EntityCapabilities = {
  magnetizable: true, shatterable: false, zappable: false,
  galeClearable: false, diveClearable: false, altStrict: false, persistent: false,
};

const HAZARD_CAPS: EntityCapabilities = {
  magnetizable: false, shatterable: true, zappable: true,
  galeClearable: true, diveClearable: true, altStrict: true, altTolerance: 0.28, persistent: false,
};

const STANDARD_HAZARD_EFFECT: EffectPayload = {
  hullDelta: -1,
  comboMult: 0.5,
  clockDelta: -2.0,
  statusEffects: [
    { id: 'hazard_slow', kind: 'speed_mult', polarity: 'negative', magnitude: -0.38, durationSec: 0.95 },
  ],
};

const STANDARD_HAZARD_FX: EntityFxMeta = {
  eventKind: 'damage',
  damageLabel: '气流碰撞!',
  color: '#E05B3E',
  soundEvent: 'damage',
  trauma: 0.62,
  hitstopSec: 0.055,
};

export const ENTITY_CATALOG: Record<CatalogEntityType, EntityDef> = {
  sky_ring: {
    type: 'sky_ring', labelZh: '云端风环', role: 'pickup', polarity: 'positive',
    capabilities: { ...PICKUP_CAPS, magnetNeedsTetherOrSkill: true, altStrict: true, altTolerance: 0.5 },
    spawn: { radius: 33, altTiers: ['mid'] },
    visual: { spriteKey: 'sky-ring', basePx: 54, bobAmp: 0, bobFreq: 0, spinRate: 0.75, castShadow: false, cullPad: 120, haloColor: '#F5C445', fallbackFps: 4 },
    effect: { scoreBase: 190, boostDelta: 20, comboTimerDelta: 2.5, skillRefundMult: 1.0 },
    fx: { eventKind: 'ring', color: '#F5B82E' },
  },
  slalom_gate: {
    type: 'slalom_gate', labelZh: '疾速穿门', role: 'pickup', polarity: 'positive',
    capabilities: { ...PICKUP_CAPS, magnetizable: false, altStrict: true, altTolerance: 0.5 },
    spawn: { radius: 39, altTiers: ['mid'] },
    visual: { spriteKey: 'sky-ring', basePx: 54, bobAmp: 0, bobFreq: 0, spinRate: 1.8, castShadow: false, cullPad: 120, haloColor: '#38E8D8', fallbackFps: 4 },
    effect: { scoreBase: 360, boostDelta: 28, clockDelta: 2.0, comboTimerDelta: 3.0, skillRefundMult: 1.4 },
    fx: { eventKind: 'slalom', text: '疾速穿门', color: '#38E8D8', soundEvent: 'slalom_gate', vfxKind: 'slalom_flash', trauma: 0.16 },
  },
  wind_token: {
    type: 'wind_token', labelZh: '气流币', role: 'pickup', polarity: 'positive',
    capabilities: { ...PICKUP_CAPS },
    spawn: { radius: 22, altTiers: ['mid'] },
    visual: { basePx: 40, bobAmp: 0, bobFreq: 0, spinRate: 0, castShadow: false, cullPad: 120, haloColor: '#68E4CD', fallbackFps: 6 },
    effect: { scoreBase: 110, boostDelta: 10, comboTimerDelta: 1.5 },
    fx: { eventKind: 'token', color: '#68E4CD', soundEvent: 'token' },
  },
  golden_lantern: {
    type: 'golden_lantern', labelZh: '祥云金灯笼', role: 'pickup', polarity: 'positive',
    capabilities: { ...PICKUP_CAPS },
    spawn: { radius: 24, altTiers: ['mid'] },
    visual: { spriteKey: 'golden-lantern', basePx: 40, bobAmp: 4, bobFreq: 2.6, spinRate: 0, castShadow: true, cullPad: 120, haloColor: '#FFE08A', fallbackFps: 4 },
    effect: { scoreBase: 260, boostDelta: 15, comboTimerDelta: 1.5 },
    fx: { eventKind: 'lantern', color: '#FFAE34', soundEvent: 'token' },
  },
  sky_cache: {
    type: 'sky_cache', labelZh: '远郊天宝', role: 'pickup', polarity: 'positive',
    capabilities: { ...PICKUP_CAPS },
    spawn: { radius: 32, altTiers: ['mid'] },
    visual: { spriteKey: 'golden-lantern', basePx: 44, bobAmp: 4, bobFreq: 2.6, spinRate: 1.4, castShadow: true, cullPad: 140, haloColor: '#FFF7CC', fallbackFps: 4 },
    effect: { scoreBase: 720, boostDelta: 48, clockDelta: 6.0, comboDelta: 1, resetComboTimer: true, skillRefundMult: 1.6 },
    fx: { eventKind: 'lantern', text: '远郊天宝', color: '#F5B82E', soundEvent: 'vault_claim', vfxKind: 'delivery_burst', trauma: 0.14 },
  },
  skill_orb: {
    type: 'skill_orb', labelZh: '空域秘技珠', role: 'pickup', polarity: 'positive',
    capabilities: { ...PICKUP_CAPS },
    spawn: { radius: 30, altTiers: ['mid'] },
    visual: { basePx: 48, bobAmp: 5, bobFreq: 3.0, spinRate: 1.6, castShadow: true, cullPad: 150, haloColor: '#C084FC', customRender: 'skill_orb', fallbackFps: 5 },
    fx: { eventKind: 'skill_pickup', text: '空域秘技', color: '#D89CFF', soundEvent: 'upgrade_pick', vfxKind: 'vault_claim_burst', trauma: 0.16 },
  },
  kite: {
    type: 'kite', labelZh: '彩绘风筝', role: 'hazard', polarity: 'negative',
    capabilities: { ...HAZARD_CAPS },
    spawn: { radius: 19, altTiers: ['low', 'mid'], speedRange: [4, 14] },
    visual: { spriteKey: 'kite-hazard', basePx: 46, bobAmp: 0, bobFreq: 0, spinRate: 0, castShadow: true, cullPad: 120, fallbackFps: 4 },
    effect: STANDARD_HAZARD_EFFECT,
    fx: STANDARD_HAZARD_FX,
  },
  balloon: {
    type: 'balloon', labelZh: '热气球', role: 'hazard', polarity: 'negative',
    capabilities: { ...HAZARD_CAPS, shatterable: false, galeClearable: false },
    spawn: { radius: 25, altTiers: ['mid'], windDriftFactor: 0.32 },
    visual: { spriteKey: 'balloon-hazard', basePx: 48, bobAmp: 4, bobFreq: 2.6, spinRate: 0, castShadow: true, cullPad: 120, fallbackFps: 4 },
    effect: STANDARD_HAZARD_EFFECT,
    fx: STANDARD_HAZARD_FX,
  },
  pigeon_flock: {
    type: 'pigeon_flock', labelZh: '盘旋鸽群', role: 'hazard', polarity: 'negative',
    capabilities: { ...HAZARD_CAPS },
    spawn: { radius: 21, altTiers: ['mid'], speedRange: [28, 46] },
    visual: { basePx: 40, bobAmp: 0, bobFreq: 0, spinRate: 0, castShadow: true, cullPad: 120, fallbackFps: 9, rotateByHeading: true },
    effect: STANDARD_HAZARD_EFFECT,
    fx: STANDARD_HAZARD_FX,
  },
  storm_cell: {
    type: 'storm_cell', labelZh: '雷暴云团', role: 'hazard', polarity: 'negative',
    capabilities: {
      ...HAZARD_CAPS, shatterable: false, zappable: false, celestialZappable: true,
      galeClearable: false, diveClearable: false, stratosphereDiveClearable: true, persistent: true,
    },
    spawn: { radius: 44, altTiers: ['high', 'mid'], maxAgeRange: [14, 38], windDriftFactor: 0.5, fadeInSec: 1.5, fadeOutSec: 2.0 },
    visual: { spriteKey: 'storm-cloud', basePx: 92, bobAmp: 1.5, bobFreq: 1.8, spinRate: 0, castShadow: true, cullPad: 320, customRender: 'storm_cell', fallbackFps: 2.2 },
    effect: STANDARD_HAZARD_EFFECT,
    fx: { ...STANDARD_HAZARD_FX, damageLabel: '雷暴湍流!', color: '#8FB8FF', grazeStuntId: 'storm_graze', grazeMinSpeed: 58 },
  },
  thermal: {
    type: 'thermal', labelZh: '热气流柱', role: 'zone', polarity: 'positive',
    capabilities: { ...PICKUP_CAPS, magnetizable: false, persistent: true },
    spawn: { radius: 48, altTiers: ['low', 'mid'] },
    visual: { basePx: 72, bobAmp: 0, bobFreq: 0, spinRate: 0, castShadow: false, cullPad: 60, customRender: 'thermal' },
    fx: { color: '#F5C445', soundEvent: 'thermal' },
  },
  delivery_beacon: {
    type: 'delivery_beacon', labelZh: '投递信标', role: 'beacon', polarity: 'positive',
    capabilities: { ...PICKUP_CAPS, magnetizable: false, persistent: true },
    spawn: { radius: 44, altTiers: ['low', 'mid'] },
    visual: { basePx: 56, bobAmp: 3, bobFreq: 4.5, spinRate: 0, castShadow: false, cullPad: 100, customRender: 'delivery_beacon' },
    fx: { color: '#F5B82E', soundEvent: 'deliver' },
  },
};

/** Resolves the catalog definition for an entity (handles legacy `isSkyCache` flag on `golden_lantern`). */
export function getEntityDef(type: CatalogEntityType | string, isSkyCache?: boolean): EntityDef {
  if (isSkyCache) return ENTITY_CATALOG.sky_cache;
  if (type in ENTITY_CATALOG) return ENTITY_CATALOG[type as CatalogEntityType];
  return ENTITY_CATALOG.wind_token;
}

// ---------------------------------------------------------------------------
// Mode-configurable Spawn Profiles
// ---------------------------------------------------------------------------

export interface SpawnWeightEntry {
  type: DynamicCatalogEntityType;
  weight: number;
  outerWeightMult?: number;
  weatherPhases?: readonly WeatherPhase[];
  weatherWeightMult?: number;
  minThreat?: number;
}

export interface TelegraphScheduleEntry {
  kind: HazardTelegraphKind;
  intervalSec: number;
  minDurationSec?: number;
}

export interface SpawnProfile {
  id: string;
  ambientWeights: readonly SpawnWeightEntry[];
  routePickupWeights: readonly SpawnWeightEntry[];
  routeHazardWeights: readonly SpawnWeightEntry[];
  enableOuterRingChains: boolean;
  telegraphs: readonly TelegraphScheduleEntry[];
}

export const EXPRESS_SPAWN_PROFILE: SpawnProfile = {
  id: 'express',
  ambientWeights: [
    { type: 'sky_ring', weight: 13, outerWeightMult: 1.0 },
    { type: 'slalom_gate', weight: 5, outerWeightMult: 1.7 },
    { type: 'wind_token', weight: 9, outerWeightMult: 0.35 },
    { type: 'golden_lantern', weight: 8, outerWeightMult: 1.3, weatherPhases: ['sunset', 'night', 'snow'], weatherWeightMult: 1.9 },
    { type: 'sky_cache', weight: 0.5, outerWeightMult: 11 },
    { type: 'kite', weight: 30, outerWeightMult: 0.55 },
    { type: 'balloon', weight: 11 },
    { type: 'pigeon_flock', weight: 11 },
    { type: 'storm_cell', weight: 13, weatherPhases: ['storm', 'snow'], weatherWeightMult: 1.35 },
  ],
  routePickupWeights: [
    { type: 'sky_ring', weight: 65 },
    { type: 'slalom_gate', weight: 35, minThreat: 1.2 },
  ],
  routeHazardWeights: [{ type: 'kite', weight: 100, minThreat: 1.1 }],
  enableOuterRingChains: true,
  telegraphs: [
    { kind: 'lightning_strike', intervalSec: 8.2 },
    { kind: 'crosswind_gust', intervalSec: 15 },
  ],
};

export const EXPEDITION_SPAWN_PROFILE: SpawnProfile = {
  id: 'expedition',
  ambientWeights: [
    { type: 'sky_ring', weight: 15, outerWeightMult: 1.05 },
    { type: 'slalom_gate', weight: 7, outerWeightMult: 2.2 },
    { type: 'skill_orb', weight: 6, outerWeightMult: 1.45 },
    { type: 'kite', weight: 30, outerWeightMult: 0.55 },
    { type: 'balloon', weight: 11 },
    { type: 'pigeon_flock', weight: 11 },
    { type: 'storm_cell', weight: 13, weatherPhases: ['storm', 'snow'], weatherWeightMult: 1.35 },
  ],
  routePickupWeights: EXPRESS_SPAWN_PROFILE.routePickupWeights,
  routeHazardWeights: EXPRESS_SPAWN_PROFILE.routeHazardWeights,
  enableOuterRingChains: false,
  telegraphs: [
    { kind: 'lightning_strike', intervalSec: 7.5, minDurationSec: 75 },
    { kind: 'crosswind_gust', intervalSec: 10.5 },
  ],
};

export const COURIER_SPAWN_PROFILE: SpawnProfile = {
  id: 'courier',
  ambientWeights: [
    { type: 'sky_ring', weight: 16, outerWeightMult: 1.1 },
    { type: 'slalom_gate', weight: 6, outerWeightMult: 1.4 },
    { type: 'wind_token', weight: 12, outerWeightMult: 0.6 },
    { type: 'golden_lantern', weight: 6, weatherPhases: ['sunset', 'night', 'snow'], weatherWeightMult: 1.5 },
    { type: 'kite', weight: 22, outerWeightMult: 0.5 },
    { type: 'balloon', weight: 10 },
    { type: 'pigeon_flock', weight: 9 },
    { type: 'storm_cell', weight: 9, weatherPhases: ['storm', 'snow'], weatherWeightMult: 1.7 },
  ],
  routePickupWeights: EXPRESS_SPAWN_PROFILE.routePickupWeights,
  routeHazardWeights: [{ type: 'kite', weight: 100, minThreat: 1.3 }],
  enableOuterRingChains: false,
  telegraphs: [
    { kind: 'crosswind_gust', intervalSec: 14, minDurationSec: 40 },
    { kind: 'lightning_strike', intervalSec: 10, minDurationSec: 110 },
  ],
};

export const FREE_FLIGHT_SPAWN_PROFILE: SpawnProfile = {
  id: 'free-flight',
  ambientWeights: [
    { type: 'sky_ring', weight: 28, outerWeightMult: 1.2 },
    { type: 'slalom_gate', weight: 14, outerWeightMult: 1.6 },
    { type: 'wind_token', weight: 16 },
    { type: 'golden_lantern', weight: 18, weatherPhases: ['sunset', 'night', 'snow'], weatherWeightMult: 1.6 },
    { type: 'sky_cache', weight: 2, outerWeightMult: 8 },
    { type: 'kite', weight: 8 },
    { type: 'balloon', weight: 8 },
    { type: 'pigeon_flock', weight: 6 },
    { type: 'storm_cell', weight: 6, weatherPhases: ['storm', 'snow'], weatherWeightMult: 1.5 },
  ],
  routePickupWeights: EXPRESS_SPAWN_PROFILE.routePickupWeights,
  routeHazardWeights: [],
  enableOuterRingChains: true,
  telegraphs: [],
};

export const SKYWRITING_SPAWN_PROFILE: SpawnProfile = {
  id: 'skywriting',
  ambientWeights: [],
  routePickupWeights: [],
  routeHazardWeights: [],
  enableOuterRingChains: false,
  telegraphs: [],
};

/** Weighted selector honoring outer-Beijing, weather, and threatLevel. */
export function pickWeightedSpawnType(
  entries: readonly SpawnWeightEntry[],
  rng: () => number,
  ctx: { outer: boolean; weatherPhase: WeatherPhase; threatLevel: number }
): DynamicCatalogEntityType | null {
  let total = 0;
  const weights: number[] = [];

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.minThreat !== undefined && ctx.threatLevel < e.minThreat) {
      weights.push(0);
      continue;
    }
    let w = e.weight;
    if (ctx.outer && e.outerWeightMult !== undefined) w *= e.outerWeightMult;
    if (e.weatherPhases && e.weatherWeightMult !== undefined && e.weatherPhases.includes(ctx.weatherPhase)) {
      w *= e.weatherWeightMult;
    }
    const clamped = Math.max(0, w);
    weights.push(clamped);
    total += clamped;
  }

  if (total <= 0) return null;
  let roll = rng() * total;
  for (let i = 0; i < entries.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return entries[i].type;
  }
  return entries[entries.length - 1].type;
}
