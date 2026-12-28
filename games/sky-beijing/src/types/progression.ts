/**
 * Aircraft, Active Skill, Unified Rarity, and Roguelite Upgrade contracts for Sky Beijing.
 */

import type { BurstPreset, SoundEventId } from './core';

export type AircraftId = string;
export type ActiveSkillId = string;
export type SkinId = string;
export type AudioProfileId = string;
export type AircraftRank = 1 | 2 | 3 | 4;

export type FlightModelId =
  | 'fixed_wing'
  | 'vtol'
  | 'drift_slingshot'
  | 'pulse_ballistic'
  | 'ornithopter';

export interface FlightModelMeta {
  id: FlightModelId;
  labelZh: string;
  accentColor: string;
}

export const FLIGHT_MODEL_META: Record<FlightModelId, FlightModelMeta> = {
  fixed_wing: { id: 'fixed_wing', labelZh: '经典气动', accentColor: '#68E4CD' },
  vtol: { id: 'vtol', labelZh: '垂起悬停', accentColor: '#18E0C0' },
  drift_slingshot: { id: 'drift_slingshot', labelZh: '三段漂移', accentColor: '#38E8F5' },
  pulse_ballistic: { id: 'pulse_ballistic', labelZh: '蓄压爆射', accentColor: '#FF6B3D' },
  ornithopter: { id: 'ornithopter', labelZh: '振翼滑翔', accentColor: '#F5B82E' },
};

export type UpgradeRarity = 'common' | 'rare' | 'epic' | 'legendary';
export type UpgradeArchetype = 'skim-dive' | 'chain-flow' | 'overdrive' | 'fortune';
export type UpgradeCategory = 'breakthrough' | 'skim-dive' | 'chain-flow' | 'overdrive' | 'fortune';

export interface RarityMeta {
  id: UpgradeRarity;
  labelZh: string;
  labelEn: string;
  borderColor: string;
  glowColor: string;
  badgeBg: string;
  textColor: string;
  accentColor: string;
  /** Ascending power order (common=1 .. legendary=4). */
  sortOrder: number;
}

/**
 * Single source of truth for RPG rarity visuals across Upgrade Draft, Skill Dock, Codex & Summary.
 * Every rarity's border, glow, pill badge, label text, and accent strictly share one color family.
 */
export const RARITY_META: Record<UpgradeRarity, RarityMeta> = {
  common: {
    id: 'common',
    labelZh: '普通',
    labelEn: 'Common',
    borderColor: '#9FB8C4',
    glowColor: 'rgba(159, 184, 196, 0.28)',
    badgeBg: 'rgba(159, 184, 196, 0.22)',
    textColor: '#D6E6EE',
    accentColor: '#B8CDD8',
    sortOrder: 1,
  },
  rare: {
    id: 'rare',
    labelZh: '精良',
    labelEn: 'Rare',
    borderColor: '#2EC4F1',
    glowColor: 'rgba(46, 196, 241, 0.38)',
    badgeBg: 'rgba(46, 196, 241, 0.22)',
    textColor: '#7FE2FF',
    accentColor: '#38D6FF',
    sortOrder: 2,
  },
  epic: {
    id: 'epic',
    labelZh: '史诗',
    labelEn: 'Epic',
    borderColor: '#B86BFF',
    glowColor: 'rgba(184, 107, 255, 0.44)',
    badgeBg: 'rgba(184, 107, 255, 0.24)',
    textColor: '#E2BAFF',
    accentColor: '#C985FF',
    sortOrder: 3,
  },
  legendary: {
    id: 'legendary',
    labelZh: '传说',
    labelEn: 'Legendary',
    borderColor: '#F5B82E',
    glowColor: 'rgba(245, 184, 46, 0.52)',
    badgeBg: 'rgba(245, 184, 46, 0.26)',
    textColor: '#FFE48F',
    accentColor: '#FFCA45',
    sortOrder: 4,
  },
};

export const RARITY_ORDER_DESC: readonly UpgradeRarity[] = [
  'legendary',
  'epic',
  'rare',
  'common',
] as const;

export interface UpgradeCategoryMeta {
  id: UpgradeCategory;
  labelZh: string;
  labelEn: string;
  accentColor: string;
}

export const UPGRADE_CATEGORY_META: Record<UpgradeCategory, UpgradeCategoryMeta> = {
  breakthrough: { id: 'breakthrough', labelZh: '空域突破', labelEn: 'Breakthrough', accentColor: '#B86BFF' },
  'skim-dive': { id: 'skim-dive', labelZh: '掠水俯冲', labelEn: 'Skim & Dive', accentColor: '#18E0C0' },
  'chain-flow': { id: 'chain-flow', labelZh: '连击磁吸', labelEn: 'Chain & Flow', accentColor: '#38D6FF' },
  overdrive: { id: 'overdrive', labelZh: '极速超频', labelEn: 'Overdrive', accentColor: '#FF7A45' },
  fortune: { id: 'fortune', labelZh: '护盾雷域', labelEn: 'Shield & Storm', accentColor: '#F5B82E' },
};

export type AircraftExhaustStyle = string;

export type SkinFinish = 'matte' | 'gloss' | 'metallic' | 'ink' | 'holographic';

export type SkinAuraPreset =
  | 'none'
  | 'petal_orbit'
  | 'sacred_halo_feathers'
  | 'gear_sparks'
  | 'thunder_drums_orbit'
  | 'holo_grid_pulse'
  | 'astral_constellation'
  | 'ink_brush_ring'
  | 'immortal_lotus_halo'
  | 'tactical_hud_ring'
  | 'dragon_water_rings'
  | 'racing_slipstream'
  | 'flying_sword_array'
  | 'solar_corona_halo'
  | 'apex_stealth_telemetry'
  | 'porcelain_cloud_ring'
  | 'armillary_orrery';

export type SkinOverdrivePreset =
  | 'none'
  | 'phoenix_wings_unfold'
  | 'storm_valkyrie_charge'
  | 'starlight_warp_wings'
  | 'celestial_ribbons_ascend'
  | 'azure_dragon_surge'
  | 'sword_formation_unleash'
  | 'supernova_sun_chariot'
  | 'apex_mach_cone'
  | 'cosmic_roc_wings';

export type SkinTrailStyle =
  | 'standard'
  | 'sakura_ribbon'
  | 'phoenix_flame_ribbon'
  | 'steam_ember'
  | 'lightning_dual_arc'
  | 'cyber_glitch_ribbon'
  | 'starlight_comet'
  | 'calligraphy_ink'
  | 'jade_lotus_stream'
  | 'plasma_rotor_wake'
  | 'dragon_mist_ribbon'
  | 'crimson_plasma_rail'
  | 'sword_qi_stream'
  | 'solar_flare_wake'
  | 'apex_mach_diamond_wake'
  | 'cobalt_silk_feather'
  | 'nebula_feather_stream';

export type SkinAudioSignature =
  | 'phoenix'
  | 'thunder'
  | 'astral'
  | 'celestial'
  | 'dragon'
  | 'sword'
  | 'solar'
  | 'apex_sonic'
  | 'armillary';

export interface SkinVfxSpec {
  aura: SkinAuraPreset;
  auraColor: string;
  auraSecondaryColor: string;
  overdrive?: SkinOverdrivePreset;
  trailStyle: SkinTrailStyle;
  skillColor?: string;
  skillAccentColor?: string;
  burstColors?: readonly [string, string, string];
}

export interface SkinStageTheme {
  bgTop: string;
  bgBottom: string;
  spotlightColor: string;
  ringColor: string;
  particleColor: string;
}

export interface SkinLiverySpec {
  hueShiftDeg?: number;
  saturate?: number;
  brightness?: number;
  contrast?: number;
  tintColor?: string;
  tintAlpha?: number;
  rimGlowColor?: string;
  finish?: SkinFinish;
}

export interface AircraftExhaustConfig {
  coreColor: string;
  outerColor: string;
  sparkColor: string;
  trailColor: string;
  style: AircraftExhaustStyle;
}

export interface SkinSpec {
  id: SkinId;
  /** Target aircraft ID, or 'universal' if usable on any craft. */
  aircraftId: AircraftId | 'universal';
  nameZh: string;
  nameEn: string;
  rarity: UpgradeRarity;
  seriesZh: string;
  /** Filename under `public/assets/sprites/`. */
  spriteFile: string;
  primaryColor: string;
  accentColor: string;
  /** Procedural canvas livery transformation applied over base sprite. */
  livery?: SkinLiverySpec;
  /** Half-wingspan in coarse px for banked wingtip contrail anchors. */
  wingtipSpan: number;
  /** Renders animated nose propeller blur when true. */
  hasPropBlur?: boolean;
  /** Renders dynamic twin coaxial spinning rotors when true. */
  hasRotorBlur?: boolean;
  /** Renders articulated flapping wing sweep animation when true. */
  hasFlapWings?: boolean;
  /** Palette-matched propulsion & exhaust VFX configuration. */
  exhaust: AircraftExhaustConfig;
  boostBurstPreset: BurstPreset;
  afterimageColor: string;
  /** Bespoke aura, overdrive, trail & skill tint VFX configuration. */
  vfx?: SkinVfxSpec;
  /** Hangar showcase stage theme for this skin. */
  stageTheme?: SkinStageTheme;
  /** Signature audio cue played on Hangar equip/preview and skill/overdrive activation. */
  audioSignature?: SkinAudioSignature;
}

export interface ActiveSkillDef {
  id: ActiveSkillId;
  nameZh: string;
  nameEn: string;
  shortDescZh: string;
  shortDescEn: string;
  detailZh: string;
  detailEn: string;
  tacticalTagZh: string;
  cooldownSec: number;
  durationSec: number;
  /** Cooldown seconds refunded on Sky Ring, Slalom Gate, or Near-Miss. */
  comboRefundSec: number;
  color: string;
  accentColor: string;
  sfxId: SoundEventId;
}

export interface ActiveSkillState {
  id: ActiveSkillId;
  charges: number;
  maxCharges: number;
  cooldownRemaining: number;
  cooldownMax: number;
  activeRemaining: number;
  activeDuration: number;
  /** 0..1 fill progress for HUD gauge (1 = ready). */
  ready01: number;
  isReady: boolean;
  isActive: boolean;
}

export interface AircraftStats {
  /** Base airframe hull integrity (3..4 hits before failure). */
  maxHull: number;
  /** Coarse px/s at mid altitude (56..86). */
  cruiseSpeed: number;
  /** Coarse px/s while boosting (104..168). */
  boostSpeed: number;
  /** Max yaw turn rate in rad/s (2.35..3.95). */
  turnRate: number;
  /** Linear acceleration in coarse px/s^2. */
  accel: number;
  /** Lateral velocity slip / drift factor (0.06 = razor carve, 0.36 = wide supersonic arc). */
  drift: number;
  /** Angular / bank response sharpness (7.0 = heavy inertia, 15.5 = instant snap). */
  turnAccel: number;
  /** Initial burst surge curve multiplier when igniting boost (1.25..2.15). */
  boostCurve: number;
  /** Altitude transition responsiveness (6.0..11.0). */
  altSnap: number;
  /** Physical mass factor (0.58 = featherlight, 1.48 = armored brawler). */
  weight: number;
  /** Camera look-ahead & speed-zoom punch multiplier (0.95..1.48). */
  cameraPunch: number;
  /** Max wind gauge (100..130). */
  boostCapacity: number;
  /** Wind gauge drain/s while boosting. */
  boostDrain: number;
  /** Passive wind gauge regen/s. */
  boostRegen: number;
  /** Coarse px base pickup/ring capture radius. */
  pickupRadius: number;
  /** 0..1 wind & turbulence resistance. */
  stability: number;
  /** Speed multiplier during high->low Power Dive Surge. */
  diveSurgeMult: number;
  /** Power Dive Surge duration in seconds. */
  diveDuration: number;
}

export interface AircraftHandlingProfile {
  /** 1..10 display rating: Top Speed (极速). */
  speed: number;
  /** 1..10 display rating: Turning & Carving Agility (机动). */
  agility: number;
  /** 1..10 display rating: Hull & Wind Stability (抗风耐久). */
  durability: number;
  /** 1..10 display rating: Altitude & Dive Mastery (高空优势). */
  altitude: number;
}

export interface AircraftMasteryRule {
  badgeZh: string;
  badgeEn: string;
  goalZh: string;
  goalEn: string;
  /** Metric used to award the per-aircraft Mastery Medal. */
  metric: 'express_victory' | 'best_score' | 'max_combo' | 'expedition_gold';
  target: number;
}

export interface UpgradeEffects {
  // Altitude breakthrough
  unlockUltraLow: boolean;
  unlockStratosphere: boolean;
  ultraLowSpeedMult: number;
  // Flight & speed
  cruiseSpeedMult: number;
  boostSpeedMult: number;
  boostDrainMult: number;
  lowAltSpeedMult: number;
  highAltSpeedMult: number;
  tailwindSpeedMult: number;
  // Collection, magnet & delivery flow
  pickupRadiusMult: number;
  magnetTetherRadius: number;
  deliveryRadiusMult: number;
  chainTimerBonus: number;
  maxComboBonus: number;
  feverThresholdDelta: number;
  clockOnDelivery: number;
  clockOnRing: number;
  ringBoostBonus: number;
  deliveryBurstSec: number;
  extraTokensPerRoute: number;
  // Skim, dive & thermal
  waterSkimBoostMult: number;
  waterExitSurgeSec: number;
  diveDurationMult: number;
  diveShockRadius: number;
  thermalClockBonus: number;
  thermalLiftMult: number;
  // Active skill evolutions
  skillCooldownMult: number;
  skillExtraCharges: number;
  skillDurationMult: number;
  skillPowerMult: number;
  // Combat, hazards & survivability
  maxHullBonus: number;
  repairHullOnPick: number;
  shieldCharges: number;
  chainLightningRadius: number;
  sonicAfterimage: boolean;
  boostShattersHazards: boolean;
  stormGrazeFullBoost: boolean;
  // Scoring & risk
  lowPassScoreMult: number;
  contractScoreMult: number;
  imperialChanceMult: number;
  nearMissScoreBonus: number;
  nearMissBoostBonus: number;
}

export interface HandlingSpec {
  /** 1..10 UI display ratings. */
  ratings: AircraftHandlingProfile;
  /** Numeric flight physics parameters. */
  stats: AircraftStats;
  /** Passive relic-compatible modifiers granted by this airframe. */
  passiveMods: Partial<UpgradeEffects>;
  /** Innate ability to descend into `ultra_low` (穿巷贴地). */
  innateUltraLow?: boolean;
  /** Innate ability to ascend into `stratosphere` (九霄平流). */
  innateStratosphere?: boolean;
}

export interface AircraftDef {
  id: AircraftId;
  flightModel: FlightModelId;
  flightModelTagZh: string;
  nameZh: string;
  nameEn: string;
  roleZh: string;
  roleEn: string;
  taglineZh: string;
  taglineEn: string;
  passiveNameZh: string;
  passiveNameEn: string;
  passiveDescZh: string;
  passiveDescEn: string;
  defaultSkinId: SkinId;
  audioProfileId: AudioProfileId;
  skillId: ActiveSkillId;
  handling: HandlingSpec;
  mastery: AircraftMasteryRule;
}

export interface UpgradeDef {
  id: string;
  nameZh: string;
  nameEn: string;
  archetype: UpgradeArchetype;
  category: UpgradeCategory;
  rarity: UpgradeRarity;
  iconGlyph: string;
  /** Short visible/mechanical evolution tag shown as pill in Upgrade Draft UI. */
  visualTagZh: string;
  visualTagEn: string;
  /** Scannable Chinese mechanical summary for Skill Codex & draft cards. */
  effectSummary: string;
  descZh: string;
  descEn: string;
  maxStacks: number;
  effects: Partial<UpgradeEffects>;
}

export interface AircraftRankMeta {
  rank: AircraftRank;
  titleZh: string;
  titleEn: string;
  minUpgrades: number;
  auraColor: string;
}

export const AIRCRAFT_RANK_META: readonly AircraftRankMeta[] = [
  { rank: 1, titleZh: '初翼', titleEn: 'Fledgling', minUpgrades: 0, auraColor: '#F2E7C9' },
  { rank: 2, titleZh: '疾风', titleEn: 'Gale', minUpgrades: 1, auraColor: '#18C4B0' },
  { rank: 3, titleZh: '凌云', titleEn: 'Cloudbreaker', minUpgrades: 3, auraColor: '#F5B82E' },
  { rank: 4, titleZh: '九霄', titleEn: 'Celestial', minUpgrades: 5, auraColor: '#FF5A36' },
] as const;
