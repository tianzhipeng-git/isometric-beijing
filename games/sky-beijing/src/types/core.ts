/**
 * Core spatial, altitude, weather, mode, outcome, and event contracts for Cloud Wings (云端飞翼).
 */

export interface WorldCoord {
  /** Coarse pixel X (0..17408, 12.5 m/px). */
  x: number;
  /** Coarse pixel Y (0..17408, 12.5 m/px). */
  y: number;
}

export type AltitudeTier = 'ultra_low' | 'low' | 'mid' | 'high' | 'stratosphere';

export interface AltitudeTierMeta {
  tier: AltitudeTier;
  normAlt: number;
  baseZoom: number;
  speedMult: number;
  labelZh: string;
  labelEn: string;
  roleZh: string;
  roleEn: string;
  accentColor: string;
  /** Human-readable unlock requirement, or null if always unlocked. */
  minRequirement: string | null;
  requiresUnlock: boolean;
}

export interface UnlockedAltitudeRange {
  minTier: AltitudeTier;
  maxTier: AltitudeTier;
  canUltraLow: boolean;
  canStratosphere: boolean;
}

export const ALTITUDE_TIER_ORDER: readonly AltitudeTier[] = [
  'ultra_low',
  'low',
  'mid',
  'high',
  'stratosphere',
] as const;

export const ALTITUDE_TIER_META: Record<AltitudeTier, AltitudeTierMeta> = {
  ultra_low: {
    tier: 'ultra_low',
    normAlt: 0.04,
    baseZoom: 6.0,
    speedMult: 1.12,
    labelZh: '穿巷贴地',
    labelEn: 'Ultra-Low',
    roleZh: '地效提速 · 超频掠水 · 极限低通暴击',
    roleEn: 'Ground-effect rush · supercharged water skim · extreme low-pass bonus',
    accentColor: '#18E0C0',
    minRequirement: '沙燕风筝自带 或 遗物「地效掠影」',
    requiresUnlock: true,
  },
  low: {
    tier: 'low',
    normAlt: 0.15,
    baseZoom: 4.6,
    speedMult: 0.94,
    labelZh: '低空掠影',
    labelEn: 'Low',
    roleZh: '精准低通 +50% · 掠水充能 · 风筝警戒',
    roleEn: 'Precision Low-Pass (+50%) · Water-Skim refill · Kite hazards',
    accentColor: '#68E4CD',
    minRequirement: null,
    requiresUnlock: false,
  },
  mid: {
    tier: 'mid',
    normAlt: 0.5,
    baseZoom: 2.2,
    speedMult: 1.0,
    labelZh: '云端巡航',
    labelEn: 'Mid',
    roleZh: '均衡巡航 · 风环与疾速门 · 气球与鸽群',
    roleEn: 'Balanced cruise · Sky Rings & Slalom Gates · Balloons & Flocks',
    accentColor: '#F2E7C9',
    minRequirement: null,
    requiresUnlock: false,
  },
  high: {
    tier: 'high',
    normAlt: 0.92,
    baseZoom: 0.85,
    speedMult: 1.26,
    labelZh: '高空急流',
    labelEn: 'High',
    roleZh: '高空提速 · 按[F]高空俯冲 · 雷暴云区',
    roleEn: 'Fast cruise · [F] Power Dive ready · Storm Cells & Lightning',
    accentColor: '#F5B82E',
    minRequirement: null,
    requiresUnlock: false,
  },
  stratosphere: {
    tier: 'stratosphere',
    normAlt: 1.35,
    baseZoom: 0.42,
    speedMult: 1.62,
    labelZh: '九霄平流',
    labelEn: 'Stratosphere',
    roleZh: '俯瞰全境 · 无视中低空障碍 · 按[F]天降陨星俯冲',
    roleEn: 'Panoramic Overlook · clears low/mid hazards · [F] Meteor Power Dive',
    accentColor: '#B86BFF',
    minRequirement: '乘风仙鹤自带 或 遗物「九霄破云」',
    requiresUnlock: true,
  },
};

export const ALTITUDE_TIER_VALUES: Record<AltitudeTier, number> = {
  ultra_low: ALTITUDE_TIER_META.ultra_low.normAlt,
  low: ALTITUDE_TIER_META.low.normAlt,
  mid: ALTITUDE_TIER_META.mid.normAlt,
  high: ALTITUDE_TIER_META.high.normAlt,
  stratosphere: ALTITUDE_TIER_META.stratosphere.normAlt,
} as const;

export type GameMode = 'express' | 'expedition' | 'courier' | 'free-flight' | 'skywriting';

export type WeatherType = 'dawn' | 'noon' | 'sunset' | 'night' | 'storm' | 'snow';
/** Alias kept for concise readability across weather systems. */
export type WeatherPhase = WeatherType;

export interface WeatherMeta {
  id: WeatherType;
  labelZh: string;
  labelEn: string;
  icon: string;
  accentColor: string;
  windX: number;
  windY: number;
  gustStrength: number;
  scoreMult: number;
}

export const WEATHER_ORDER: readonly WeatherType[] = [
  'dawn',
  'noon',
  'sunset',
  'night',
  'storm',
  'snow',
] as const;

export const WEATHER_META: Record<WeatherType, WeatherMeta> = {
  dawn: {
    id: 'dawn',
    labelZh: '琥珀晨曦',
    labelEn: 'Golden Dawn',
    icon: '🌅',
    accentColor: '#FFB88C',
    windX: 5,
    windY: 2,
    gustStrength: 0.18,
    scoreMult: 1.0,
  },
  noon: {
    id: 'noon',
    labelZh: '万里晴空',
    labelEn: 'Crisp Noon',
    icon: '☀️',
    accentColor: '#68E4CD',
    windX: 8,
    windY: 4,
    gustStrength: 0.25,
    scoreMult: 1.0,
  },
  sunset: {
    id: 'sunset',
    labelZh: '落日熔金',
    labelEn: 'Sunset Rush',
    icon: '🌇',
    accentColor: '#FF8A54',
    windX: -13,
    windY: 6,
    gustStrength: 0.45,
    scoreMult: 1.2,
  },
  night: {
    id: 'night',
    labelZh: '华灯初上',
    labelEn: 'Lantern Night',
    icon: '🏮',
    accentColor: '#3CE8F5',
    windX: 9,
    windY: -7,
    gustStrength: 0.35,
    scoreMult: 1.25,
  },
  storm: {
    id: 'storm',
    labelZh: '骤雨惊雷',
    labelEn: 'Thunder Front',
    icon: '⛈️',
    accentColor: '#8FB8FF',
    windX: 24,
    windY: 14,
    gustStrength: 0.9,
    scoreMult: 2.5,
  },
  snow: {
    id: 'snow',
    labelZh: '瑞雪纷飞',
    labelEn: 'Winter Snow',
    icon: '❄️',
    accentColor: '#D8F3FF',
    windX: -11,
    windY: 9,
    gustStrength: 0.42,
    scoreMult: 1.5,
  },
};

export interface WeatherState {
  phase: WeatherType;
  nextPhase: WeatherType;
  /** 0..1 transition progress toward nextPhase. */
  blend: number;
  /** Ambient wind drift X in coarse px/s. */
  windX: number;
  /** Ambient wind drift Y in coarse px/s. */
  windY: number;
  /** 0..1 gust intensity. */
  gustStrength: number;
  /** 0..1 screen flash decay. */
  lightningFlash: number;
  /** 0 for main 3-act run, 1+ in Endless Overdrive loops. */
  cycleLoop: number;
}

export type RunOutcome =
  | 'in_progress'
  | 'express_victory'
  | 'expedition_complete'
  | 'courier_shift_complete'
  | 'free_flight_complete'
  | 'skywriting_complete'
  | 'manual_finish'
  | 'clock_expired'
  | 'hull_destroyed';

export type DailyMedal = 'none' | 'bronze' | 'silver' | 'gold' | 's_plus';

export type DailyObjectiveKind =
  | 'score_target'
  | 'outer_vaults'
  | 'combo_target'
  | 'enclave_find'
  | 'low_damage'
  | 'skill_mastery'
  | 'stunt_count';

export interface DailyObjective {
  id: string;
  kind: DailyObjectiveKind;
  titleZh: string;
  titleEn: string;
  target: number;
  current: number;
  completed: boolean;
  failed: boolean;
  rewardScore: number;
}

export type EntityType =
  | 'sky_ring'
  | 'slalom_gate'
  | 'wind_token'
  | 'golden_lantern'
  | 'sky_cache'
  | 'skill_orb'
  | 'kite'
  | 'balloon'
  | 'pigeon_flock'
  | 'storm_cell'
  | 'thermal'
  | 'delivery_beacon';

export type StuntId =
  | 'central_axis'
  | 'thread_cbd'
  | 'kunming_skim'
  | 'supersonic_dive'
  | 'stratosphere_drop'
  | 'hutong_skimmer'
  | 'ring_drift'
  | 'storm_graze'
  | 'hazard_smash'
  | 'lightning_dodge'
  | 'enclave_explorer';

export type SoundEventId =
  | 'boost'
  | 'dive'
  | 'power_dive'
  | 'climb'
  | 'alt_ultra_low'
  | 'alt_stratosphere'
  | 'thermal'
  | 'water_skim'
  | 'combo'
  | 'deliver'
  | 'vault_claim'
  | 'stamp'
  | 'enclave_discover'
  | 'act_transition'
  | 'near_miss'
  | 'token'
  | 'slalom_gate'
  | 'upgrade_open'
  | 'upgrade_pick'
  | 'thunder'
  | 'lightning_warn'
  | 'warning'
  | 'damage'
  | 'shield_break'
  | 'skill_gale'
  | 'skill_ram'
  | 'skill_mach'
  | 'skill_crane'
  | 'skill_rotor'
  | 'skill_warp'
  | 'skill_nova'
  | 'skill_talon'
  | 'drift_release'
  | 'wing_flap'
  | 'skip_bounce'
  | 'rocket_blast'
  | 'stage_clear'
  | 'victory'
  | 'fever_start'
  | 'objective_done'
  | 'craft_swap'
  | 'paint_toggle'
  | 'radar_toggle'
  | 'radar_ping'
  | 'radar_lock'
  | 'ui_hover'
  | 'ui_click'
  | 'run_start'
  | 'run_end'
  | 'loot_scan'
  | 'loot_gold'
  | 'loot_red'
  | 'extract_alarm'
  | 'extract_success'
  | 'hunter_intercept'
  | 'courier_accept'
  | 'courier_pickup'
  | 'courier_dropoff'
  | 'courier_depot'
  | 'courier_warn'
  | 'courier_shift_done';

export type BurstPreset =
  | 'gold'
  | 'vermilion'
  | 'jade'
  | 'cyan'
  | 'storm'
  | 'feathers'
  | 'spark'
  | 'confetti'
  | 'flame'
  | 'imperial';

export type VfxEventKind =
  | 'skill_activate'
  | 'hazard_smash'
  | 'lightning_bolt'
  | 'chain_zap'
  | 'magnet_tether'
  | 'dive_shockwave'
  | 'power_dive_impact'
  | 'altitude_breakthrough'
  | 'delivery_burst'
  | 'vault_claim_burst'
  | 'enclave_burst'
  | 'stage_clear_burst'
  | 'shield_shatter'
  | 'hull_hit'
  | 'slalom_flash'
  | 'sonic_afterimage'
  | 'craft_swap_flash'
  | 'loot_reveal_burst'
  | 'red_bounty_pulse'
  | 'rival_smash_burst'
  | 'extract_beam_burst'
  | 'courier_pickup_burst'
  | 'courier_dropoff_burst'
  | 'courier_depot_burst';

export interface VfxEvent {
  kind: VfxEventKind;
  x: number;
  y: number;
  targetX?: number;
  targetY?: number;
  radius?: number;
  color?: string;
  skillId?: string;
  intensity?: number;
}

export type HazardTelegraphKind = 'lightning_strike' | 'crosswind_gust';

export interface HazardTelegraph {
  id: number;
  kind: HazardTelegraphKind;
  /** Center coordinate in coarse world space. */
  x: number;
  y: number;
  /** Strike blast radius (lightning) or half-width of gust band (crosswind). */
  radius: number;
  /** Gust direction in radians (crosswind_gust only). */
  angleRad?: number;
  /** Gust corridor length in coarse px (crosswind_gust only). */
  lengthPx?: number;
  /** Warning lead time before strike/gust activates (seconds). */
  warnDuration: number;
  /** Seconds remaining in warning phase (>0 = telegraphing; <=0 = active). */
  warnRemaining: number;
  /** Remaining active strike/gust duration once triggered (seconds). */
  activeRemaining: number;
  /** 0..1 warning charge progress for pulsing reticle rendering. */
  charge01: number;
  /** True once strike/gust has fired. */
  triggered: boolean;
}

export const MAP_CONSTANTS = {
  COARSE_SIZE: 17408,
  FINE_SIZE: 19456,
  FINE_BOUNDS: [6016, 9344, 2432, 2432] as const,
  FINE_SCALE: 8,
  METERS_PER_COARSE_PX: 12.5,
  SHADOW_DIR: { x: -0.6, y: -0.8 },
  /** Full Greater Beijing + southeast neighbor playable coarse bounds (soft wind-turnback reaches all districts, SE enclaves, and 哏儿都主城). */
  FULL_WORLD_BOUNDS: { minX: 400, maxX: 17000, minY: 250, maxY: 17360 } as const,
  /** Absolute hard clamp inside the 17408×17408 coarse tile canvas. */
  HARD_WORLD_BOUNDS: { minX: 128, maxX: 17280, minY: 128, maxY: 17392 } as const,
  /** Safe urban high-detail region (strictly inside FINE_BOUNDS) for randomized default takeoff. */
  RANDOM_SPAWN_BOUNDS: { minX: 6300, maxX: 8150, minY: 9600, maxY: 11450 } as const,
  /** Forbidden City Hall of Supreme Harmony in coarse world coordinates (map center reference). */
  START_COORD: { x: 7283.3, y: 10427.4 },
} as const;
