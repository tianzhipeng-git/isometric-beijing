/**
 * Mode 2 "全境寻珍 · 京城摸金撤离" Combat Data Tables.
 * Strictly Expedition-only weapon specs, per-aircraft combat affinities,
 * active-skill anti-spam combat profiles, and 5-archetype AI rival profiles.
 * Never mutates shared `AIRCRAFT_ROSTER` or other modes.
 */

import type {
  ActiveSkillId,
  AircraftCombatAffinity,
  AircraftId,
  AiRivalArchetype,
  AiRivalProfile,
  ExpeditionCombatModifiers,
  ExpeditionWeaponDef,
  ExpeditionWeaponId,
} from '../types';

export const COMBAT_CONSTANTS = {
  /** Maximum normalized altitude gap for direct weapon/telegraph engagement. */
  ALT_ENGAGE_BAND: 0.38,
  /** Minimum altitude advantage above target for High-Ground bonus & armor pierce. */
  HIGH_GROUND_DELTA: 0.15,
  HIGH_GROUND_DAMAGE_MULT: 1.35,
  /** Rear-arc half-angle (radians) for Six-O'Clock Tail Crit (90° rear cone = ±45°). */
  TAIL_CRIT_HALF_RAD: Math.PI * 0.25,
  TAIL_CRIT_BASE_MULT: 1.5,
  /** Frontal armor arc half-angle (radians) for Gunship front armor (±60° nose). */
  FRONTAL_ARMOR_HALF_RAD: Math.PI / 3,
  FRONTAL_ARMOR_DAMAGE_MULT: 0.5,
  /** Expose debuff multiplier & duration granted by Perfect Counter. */
  EXPOSED_DAMAGE_MULT: 1.5,
  EXPOSED_DURATION_SEC: 3.5,
  /** Heat dissipation & overheat lock constants (0..100 heat scale). */
  BASE_HEAT_COOL_PER_SEC: 26,
  WATER_OR_HIGH_ALT_COOL_MULT: 2.0,
  OVERHEAT_LOCK_SEC: 2.2,
  /** Countermeasure flare defaults. */
  BASE_FLARE_CHARGES: 2,
  FLARE_COOLDOWN_SEC: 9.0,
  FLARE_ACTIVE_SEC: 1.2,
  FLARE_DEFLECT_RADIUS_PX: 195,
  /** Final telegraph / missile proximity window for Perfect Counter (R). */
  PERFECT_COUNTER_WINDOW_SEC: 0.45,
  PERFECT_COUNTER_MISSILE_DIST_PX: 175,
  PERFECT_COUNTER_CD_REFUND: 0.5,
  PERFECT_COUNTER_HEAT_VENT: 40,
  PERFECT_COUNTER_BOOST_BONUS: 25,
} as const;

export const DEFAULT_COMBAT_MODIFIERS: ExpeditionCombatModifiers = {
  weaponCoolMult: 1.0,
  heatGainMult: 1.0,
  extraFlares: 0,
  empPowerMult: 1.0,
  stealthMult: 1.0,
  damageMult: 1.0,
};

export const EXPEDITION_WEAPON_SPECS: Record<ExpeditionWeaponId, ExpeditionWeaponDef> = {
  pulse_cannon: {
    id: 'pulse_cannon',
    nameZh: '脉冲航炮',
    shortTagZh: '均衡连射',
    descZh: '26° 前向连射机炮，控温点射持续压制，掠水或高空双倍散热',
    cost: 0,
    accentColor: '#F5B82E',
    coneDeg: 26,
    rangePx: 540,
    damage: 1.0,
    shieldDamageMult: 1.0,
    armorPierce: false,
    fireIntervalSec: 0.22,
    heatPerShot: 11,
    lockDurationSec: 0,
    stunDurationSec: 0,
    noisePerShot: 4.5,
    projectileSpeed: 760,
  },
  homing_missile: {
    id: 'homing_missile',
    nameZh: '锁敌导引弹',
    shortTagZh: '锁敌破盾',
    descZh: '38° 锥域锁定 1.1s 发射曲射导引弹，高伤破甲破盾',
    cost: 110_000,
    accentColor: '#FF6B4A',
    coneDeg: 38,
    rangePx: 680,
    damage: 2.6,
    shieldDamageMult: 1.35,
    armorPierce: true,
    fireIntervalSec: 1.15,
    heatPerShot: 34,
    lockDurationSec: 1.1,
    stunDurationSec: 0.4,
    noisePerShot: 14,
    projectileSpeed: 540,
  },
  emp_disruptor: {
    id: 'emp_disruptor',
    nameZh: '电磁干扰束',
    shortTagZh: '破盾打断',
    descZh: '50° 宽扇低噪电弧，瞬破护盾、打断敌机蓄力并瘫痪 2.4s',
    cost: 95_000,
    accentColor: '#38E8F5',
    coneDeg: 50,
    rangePx: 460,
    damage: 0.55,
    shieldDamageMult: 3.2,
    armorPierce: true,
    fireIntervalSec: 0.55,
    heatPerShot: 18,
    lockDurationSec: 0,
    stunDurationSec: 2.4,
    noisePerShot: 2.0,
    projectileSpeed: 880,
  },
  rail_lance: {
    id: 'rail_lance',
    nameZh: '磁轨穿甲枪',
    shortTagZh: '狙击穿甲',
    descZh: '16° 窄锥高速穿甲弹，无视炮艇正面重甲，高热高噪',
    cost: 145_000,
    accentColor: '#B86BFF',
    coneDeg: 16,
    rangePx: 740,
    damage: 2.8,
    shieldDamageMult: 1.1,
    armorPierce: true,
    fireIntervalSec: 0.85,
    heatPerShot: 36,
    lockDurationSec: 0,
    stunDurationSec: 0,
    noisePerShot: 16,
    projectileSpeed: 1120,
  },
};

export function getExpeditionWeaponSpec(id?: ExpeditionWeaponId | null): ExpeditionWeaponDef {
  if (id && id in EXPEDITION_WEAPON_SPECS) return EXPEDITION_WEAPON_SPECS[id];
  return EXPEDITION_WEAPON_SPECS.pulse_cannon;
}

export const AIRCRAFT_COMBAT_AFFINITIES: Record<AircraftId, AircraftCombatAffinity> = {
  'swallow-kite': {
    aircraftId: 'swallow-kite',
    stealthMult: 0.72,
    heatCapMult: 1.0,
    coolRateMult: 1.12,
    lockTimeMult: 1.0,
    extraFlares: 0,
    coneBonusDeg: 4,
    rangeMult: 0.96,
    tailCritBonus: 0.15,
    driftHeatVent: 0,
    shieldAbsorbsMissile: false,
    noteZh: '低雷达特征 · 尾追暴击 +15%',
  },
  'red-biplane': {
    aircraftId: 'red-biplane',
    stealthMult: 1.12,
    heatCapMult: 1.25,
    coolRateMult: 1.05,
    lockTimeMult: 1.0,
    extraFlares: 1,
    coneBonusDeg: 2,
    rangeMult: 1.0,
    tailCritBonus: 0,
    driftHeatVent: 0,
    shieldAbsorbsMissile: false,
    noteZh: '热容 +25% · 额外 +1 枚干扰弹',
  },
  'pigeon-jet': {
    aircraftId: 'pigeon-jet',
    stealthMult: 1.08,
    heatCapMult: 1.0,
    coolRateMult: 1.08,
    lockTimeMult: 0.75,
    extraFlares: 0,
    coneBonusDeg: 0,
    rangeMult: 1.08,
    tailCritBonus: 0.08,
    driftHeatVent: 0,
    shieldAbsorbsMissile: false,
    noteZh: '锁敌速度 +25% · 高速俯冲压制',
  },
  'imperial-crane': {
    aircraftId: 'imperial-crane',
    stealthMult: 0.88,
    heatCapMult: 1.05,
    coolRateMult: 1.1,
    lockTimeMult: 0.9,
    extraFlares: 0,
    coneBonusDeg: 2,
    rangeMult: 1.18,
    tailCritBonus: 0,
    driftHeatVent: 0,
    shieldAbsorbsMissile: true,
    noteZh: '射程 +18% · 玉盾可抵挡导弹',
  },
  'dragonfly-heli': {
    aircraftId: 'dragonfly-heli',
    stealthMult: 1.0,
    heatCapMult: 1.15,
    coolRateMult: 1.1,
    lockTimeMult: 0.9,
    extraFlares: 1,
    coneBonusDeg: 10,
    rangeMult: 1.0,
    tailCritBonus: 0,
    driftHeatVent: 0,
    shieldAbsorbsMissile: false,
    noteZh: '射界 +10° · 悬停稳定锁定',
  },
  'maglev-dart': {
    aircraftId: 'maglev-dart',
    stealthMult: 0.92,
    heatCapMult: 1.0,
    coolRateMult: 1.05,
    lockTimeMult: 0.92,
    extraFlares: 0,
    coneBonusDeg: 0,
    rangeMult: 1.04,
    tailCritBonus: 0.1,
    driftHeatVent: 35,
    shieldAbsorbsMissile: false,
    noteZh: '漂移弹射排热 35% · 游击奇袭',
  },
  'rocket-pulse': {
    aircraftId: 'rocket-pulse',
    stealthMult: 1.2,
    heatCapMult: 1.2,
    coolRateMult: 0.95,
    lockTimeMult: 0.85,
    extraFlares: 0,
    coneBonusDeg: 2,
    rangeMult: 1.1,
    tailCritBonus: 0,
    driftHeatVent: 0,
    shieldAbsorbsMissile: false,
    noteZh: '重火力热容 +20% · 高调爆发',
  },
  'mech-ornithopter': {
    aircraftId: 'mech-ornithopter',
    stealthMult: 0.78,
    heatCapMult: 1.05,
    coolRateMult: 1.15,
    lockTimeMult: 0.92,
    extraFlares: 0,
    coneBonusDeg: 6,
    rangeMult: 1.04,
    tailCritBonus: 0.12,
    driftHeatVent: 0,
    shieldAbsorbsMissile: false,
    noteZh: '静音振翼隐匿 · 散热 +15%',
  },
};

export function getAircraftCombatAffinity(id: AircraftId): AircraftCombatAffinity {
  return AIRCRAFT_COMBAT_AFFINITIES[id] ?? AIRCRAFT_COMBAT_AFFINITIES['swallow-kite'];
}

export interface SkillCombatProfile {
  damage: number;
  shieldDamageMult: number;
  armorPierce: boolean;
  stunSec: number;
  radiusPx: number;
  noiseBurst: number;
  interruptsTelegraph: boolean;
}

/** Structured Expedition-only Active Skill impact (prevents brainless 1-hit delete spam). */
export const SKILL_COMBAT_PROFILES: Record<ActiveSkillId, SkillCombatProfile> = {
  barrel_ram: {
    damage: 2.0, shieldDamageMult: 1.4, armorPierce: false, stunSec: 0.9,
    radiusPx: 110, noiseBurst: 18, interruptsTelegraph: true,
  },
  solar_nova: {
    damage: 2.0, shieldDamageMult: 1.5, armorPierce: false, stunSec: 0.9,
    radiusPx: 125, noiseBurst: 22, interruptsTelegraph: true,
  },
  mach_burst: {
    damage: 1.8, shieldDamageMult: 1.25, armorPierce: false, stunSec: 0.75,
    radiusPx: 120, noiseBurst: 20, interruptsTelegraph: true,
  },
  rail_warp: {
    damage: 2.0, shieldDamageMult: 1.6, armorPierce: true, stunSec: 0.85,
    radiusPx: 120, noiseBurst: 16, interruptsTelegraph: true,
  },
  gale_snap: {
    damage: 1.0, shieldDamageMult: 1.6, armorPierce: false, stunSec: 1.5,
    radiusPx: 145, noiseBurst: 10, interruptsTelegraph: true,
  },
  rotor_pulse: {
    damage: 1.0, shieldDamageMult: 2.0, armorPierce: false, stunSec: 1.7,
    radiusPx: 160, noiseBurst: 12, interruptsTelegraph: true,
  },
  celestial_phase: {
    damage: 1.0, shieldDamageMult: 1.8, armorPierce: false, stunSec: 1.4,
    radiusPx: 150, noiseBurst: 9, interruptsTelegraph: true,
  },
  chrono_talon: {
    damage: 1.2, shieldDamageMult: 1.7, armorPierce: true, stunSec: 1.6,
    radiusPx: 150, noiseBurst: 8, interruptsTelegraph: true,
  },
};

export function getSkillCombatProfile(id: ActiveSkillId): SkillCombatProfile {
  return SKILL_COMBAT_PROFILES[id] ?? SKILL_COMBAT_PROFILES.gale_snap;
}

export const AI_RIVAL_ARCHETYPE_LABEL: Record<AiRivalArchetype, string> = {
  scavenger: '摸金飞贼',
  interceptor: '截击游隼',
  gunship: '重装炮艇',
  jammer: '侦察干扰蜂',
  ace_hunter: '王牌猎手',
};

/**
 * 9 Beijing AI rival/combatant profiles across all 5 tactical archetypes.
 * Ordered so even T1 (3 AI) spawns scavenger + interceptor + jammer,
 * T2 (5 AI) adds gunship + ace_hunter, and T3/T4 escalate squads cleanly.
 */
export const AI_RIVAL_COMBAT_PROFILES: readonly AiRivalProfile[] = [
  {
    id: 'hutong-sparrow',
    callsignZh: '穿巷窜天燕',
    titleZh: '内城飞贼',
    archetype: 'scavenger',
    aircraftId: 'swallow-kite',
    spritePath: '/assets/sprites/swallow-kite.webp',
    accentColor: '#4CD98A',
    speedMult: 1.14,
    aggroRange: 480,
    hull: 3,
    maxShield: 0,
    frontalArmor: false,
    preferredZone: 'core',
    preferredDistrict: 'hutong_alley',
    bountyHunter: false,
  },
  {
    id: 'shichahai-falcon',
    callsignZh: '老巷游隼',
    titleZh: '侧翼截击手',
    archetype: 'interceptor',
    aircraftId: 'pigeon-jet',
    spritePath: '/assets/sprites/pigeon-jet.webp',
    accentColor: '#FF8A54',
    speedMult: 1.16,
    aggroRange: 680,
    hull: 4,
    maxShield: 1,
    frontalArmor: false,
    preferredZone: 'core',
    preferredDistrict: 'forbidden_citadel',
    bountyHunter: false,
  },
  {
    id: 'olympic-hornet',
    callsignZh: '北园侦察蜂',
    titleZh: '电子干扰机',
    archetype: 'jammer',
    aircraftId: 'mech-ornithopter',
    spritePath: '/assets/sprites/mech-ornithopter.webp',
    accentColor: '#38E8F5',
    speedMult: 1.06,
    aggroRange: 760,
    hull: 3,
    maxShield: 1,
    frontalArmor: false,
    preferredZone: 'mid_ring',
    preferredDistrict: 'olympic_corridor',
    bountyHunter: false,
  },
  {
    id: 'nanyuan-ironclad',
    callsignZh: '赤焰铁翼艇',
    titleZh: '重甲防空炮艇',
    archetype: 'gunship',
    aircraftId: 'red-biplane',
    spritePath: '/assets/sprites/red-biplane.webp',
    accentColor: '#F5B82E',
    speedMult: 0.86,
    aggroRange: 640,
    hull: 6,
    maxShield: 2,
    frontalArmor: true,
    preferredZone: 'mid_ring',
    preferredDistrict: 'cbd_canyon',
    bountyHunter: false,
  },
  {
    id: 'beijing-reaper',
    callsignZh: '赤锋猎手',
    titleZh: '红缉王牌',
    archetype: 'ace_hunter',
    aircraftId: 'pigeon-jet',
    spritePath: '/assets/sprites/hunter-interceptor.webp',
    accentColor: '#FF4655',
    speedMult: 1.26,
    aggroRange: 1120,
    hull: 7,
    maxShield: 3,
    frontalArmor: false,
    preferredZone: 'enclave',
    preferredDistrict: 'forbidden_citadel',
    bountyHunter: true,
  },
  {
    id: 'cbd-shark',
    callsignZh: '摩天掠影鲨',
    titleZh: '高速抢箱贼',
    archetype: 'scavenger',
    aircraftId: 'maglev-dart',
    spritePath: '/assets/sprites/maglev-dart.webp',
    accentColor: '#3CE8F5',
    speedMult: 1.22,
    aggroRange: 540,
    hull: 3,
    maxShield: 1,
    frontalArmor: false,
    preferredZone: 'mid_ring',
    preferredDistrict: 'cbd_canyon',
    bountyHunter: false,
  },
  {
    id: 'greatwall-warden',
    callsignZh: '雄关重炮',
    titleZh: '关口重装艇',
    archetype: 'gunship',
    aircraftId: 'dragonfly-heli',
    spritePath: '/assets/sprites/dragonfly-heli.webp',
    accentColor: '#F5B82E',
    speedMult: 0.88,
    aggroRange: 720,
    hull: 6,
    maxShield: 2,
    frontalArmor: true,
    preferredZone: 'outer',
    preferredDistrict: 'greatwall_highlands',
    bountyHunter: true,
  },
  {
    id: 'jiuxiao-phantom',
    callsignZh: '九霄截击鹤',
    titleZh: '高空拦截手',
    archetype: 'interceptor',
    aircraftId: 'imperial-crane',
    spritePath: '/assets/sprites/imperial-crane.webp',
    accentColor: '#B86BFF',
    speedMult: 1.2,
    aggroRange: 780,
    hull: 4,
    maxShield: 2,
    frontalArmor: false,
    preferredZone: 'outer',
    preferredDistrict: 'airport_hangars',
    bountyHunter: true,
  },
  {
    id: 'blackout-sovereign',
    callsignZh: '天网黑曜王牌',
    titleZh: '绝密猎杀者',
    archetype: 'ace_hunter',
    aircraftId: 'rocket-pulse',
    spritePath: '/assets/sprites/hunter-interceptor.webp',
    accentColor: '#FF2E63',
    speedMult: 1.32,
    aggroRange: 1280,
    hull: 8,
    maxShield: 3,
    frontalArmor: false,
    preferredZone: 'outer',
    preferredDistrict: 'qinghe_enclave',
    bountyHunter: true,
  },
];

export const AI_RIVAL_COMBAT_BY_ID: Record<string, AiRivalProfile> = Object.fromEntries(
  AI_RIVAL_COMBAT_PROFILES.map((p) => [p.id, p])
);

/** Dev-only finiteness assertion helper (compiled out of production bundles). */
export function assertFiniteCombat(value: number, label: string): number {
  if (import.meta.env?.DEV && !Number.isFinite(value)) {
    throw new Error(`[expedition.combat] Non-finite value for ${label}: ${String(value)}`);
  }
  return Number.isFinite(value) ? value : 0;
}
