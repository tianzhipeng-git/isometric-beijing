/**
 * Mode 2 Expedition Loadout Definitions (Single Source of Truth).
 * Threat tiers, weapons, tactical modules, consumables, and per-aircraft cargo specs.
 * Re-exported by `src/data/expeditionZones.ts` for backwards module consumers.
 */

import type {
  AircraftCargoSpec,
  AircraftId,
  ExpeditionConsumableDef,
  ExpeditionConsumableId,
  ExpeditionWeaponDef,
  ExpeditionWeaponId,
  RaidDifficultyDef,
  RaidDifficultyId,
  TacticalGearDef,
  TacticalGearId,
} from '../types';

export const INITIAL_EXPEDITION_JINGCHAO = 200_000;
export const MAX_TACTICAL_GEAR_SLOTS = 2;
export const MAX_ACTIVE_CONTRACTS = 3;

export const RAID_DIFFICULTIES: readonly RaidDifficultyDef[] = [
  {
    id: 'hutong_knife',
    nameZh: '小巷跑刀',
    badgeZh: '零门槛',
    summaryZh: '免入场费、低烈度警戒，轻装搜刮攒本金',
    entryFee: 0,
    durationSec: 180,
    lootMult: 1.0,
    redRateBonus: 0,
    aiCount: 3,
    threatMult: 0.85,
    stormIntensity: 0.22,
    accentColor: '#4CD98A',
    contrabandChanceBonus: 0,
    eventCount: 1,
  },
  {
    id: 'ring_expedition',
    nameZh: '外环警戒',
    badgeZh: '高回报',
    summaryZh: '中环秘库与动态事件激活，大红掉率与敌情同步抬升',
    entryFee: 120_000,
    durationSec: 210,
    lootMult: 1.35,
    redRateBonus: 0.04,
    aiCount: 5,
    threatMult: 1.15,
    stormIntensity: 0.52,
    accentColor: '#F5B82E',
    contrabandChanceBonus: 0.05,
    eventCount: 1,
  },
  {
    id: 'classified_beijing',
    nameZh: '高危封锁',
    badgeZh: '高危封锁',
    summaryZh: '高危违禁品与王牌猎手出没，雷暴与防空压制拉满',
    entryFee: 420_000,
    durationSec: 240,
    lootMult: 1.85,
    redRateBonus: 0.1,
    aiCount: 7,
    threatMult: 1.55,
    stormIntensity: 0.85,
    accentColor: '#FF4655',
    contrabandChanceBonus: 0.11,
    eventCount: 2,
  },
  {
    id: 'blackout_apex',
    nameZh: '绝密天网',
    badgeZh: '天网终局',
    summaryZh: '消耗天网通行证或声望4级准入，顶级违禁品与大红扎堆',
    entryFee: 850_000,
    durationSec: 270,
    lootMult: 2.45,
    redRateBonus: 0.16,
    aiCount: 8,
    threatMult: 1.85,
    stormIntensity: 1.0,
    accentColor: '#D06BFF',
    requiredKeycardId: 'key-blackout-pass',
    minContactRepLevel: 4,
    contrabandChanceBonus: 0.18,
    eventCount: 2,
  },
];

export const RAID_DIFFICULTY_BY_ID: Record<RaidDifficultyId, RaidDifficultyDef> = {
  hutong_knife: RAID_DIFFICULTIES[0],
  ring_expedition: RAID_DIFFICULTIES[1],
  classified_beijing: RAID_DIFFICULTIES[2],
  blackout_apex: RAID_DIFFICULTIES[3],
};

export function getRaidDifficulty(id: RaidDifficultyId): RaidDifficultyDef {
  return RAID_DIFFICULTY_BY_ID[id] ?? RAID_DIFFICULTIES[0];
}

export const EXPEDITION_WEAPONS: readonly ExpeditionWeaponDef[] = [
  {
    id: 'pulse_cannon',
    nameZh: '脉冲航炮',
    shortTagZh: '均衡连射',
    descZh: '26° 前向连射航炮，热量可控，掠水与高空双倍散热',
    cost: 0,
    accentColor: '#38D6FF',
    coneDeg: 26,
    rangePx: 390,
    damage: 1.0,
    shieldDamageMult: 1.0,
    armorPierce: false,
    fireIntervalSec: 0.18,
    heatPerShot: 9,
    lockDurationSec: 0,
    stunDurationSec: 0,
    noisePerShot: 2.2,
    projectileSpeed: 640,
  },
  {
    id: 'homing_missile',
    nameZh: '锁敌导引弹',
    shortTagZh: '追踪破甲',
    descZh: '38° 扇区锁定 1.1s 发射曲射导弹，兼顾破盾与穿甲',
    cost: 95_000,
    accentColor: '#F5B82E',
    coneDeg: 38,
    rangePx: 540,
    damage: 2.6,
    shieldDamageMult: 1.35,
    armorPierce: true,
    fireIntervalSec: 1.15,
    heatPerShot: 28,
    lockDurationSec: 1.1,
    stunDurationSec: 0.35,
    noisePerShot: 6.5,
    projectileSpeed: 470,
  },
  {
    id: 'emp_disruptor',
    nameZh: '电磁干扰束',
    shortTagZh: '破盾瘫痪',
    descZh: '50° 宽扇低噪干扰束，撕碎护盾、打断蓄力并瘫痪 2.4s',
    cost: 70_000,
    accentColor: '#68E4CD',
    coneDeg: 50,
    rangePx: 340,
    damage: 0.55,
    shieldDamageMult: 2.6,
    armorPierce: true,
    fireIntervalSec: 0.42,
    heatPerShot: 14,
    lockDurationSec: 0,
    stunDurationSec: 2.4,
    noisePerShot: 0.9,
    projectileSpeed: 590,
  },
  {
    id: 'rail_lance',
    nameZh: '磁轨穿甲枪',
    shortTagZh: '狙击穿甲',
    descZh: '16° 窄锥高爆穿甲狙击，正面击穿重甲，热量与噪声极高',
    cost: 125_000,
    accentColor: '#FF5A6E',
    coneDeg: 16,
    rangePx: 620,
    damage: 3.1,
    shieldDamageMult: 0.9,
    armorPierce: true,
    fireIntervalSec: 0.95,
    heatPerShot: 38,
    lockDurationSec: 0,
    stunDurationSec: 0,
    noisePerShot: 9.0,
    projectileSpeed: 980,
  },
];

export const EXPEDITION_WEAPON_BY_ID: Record<ExpeditionWeaponId, ExpeditionWeaponDef> = {
  pulse_cannon: EXPEDITION_WEAPONS[0],
  homing_missile: EXPEDITION_WEAPONS[1],
  emp_disruptor: EXPEDITION_WEAPONS[2],
  rail_lance: EXPEDITION_WEAPONS[3],
};

export function getExpeditionWeapon(id: ExpeditionWeaponId): ExpeditionWeaponDef {
  return EXPEDITION_WEAPON_BY_ID[id] ?? EXPEDITION_WEAPONS[0];
}

export const TACTICAL_GEAR_LIST: readonly TacticalGearDef[] = [
  {
    id: 'red_radar',
    nameZh: '大红探测雷达',
    effectZh: '探测 1400px 内绝密箱与大红方位',
    cost: 85_000,
    accentColor: '#FF4655',
    effects: { revealRedRadiusPx: 1400 },
  },
  {
    id: 'titanium_safebox',
    nameZh: '钛金扩容安全箱',
    effectZh: '本局安全箱横纵各扩 1 格',
    cost: 150_000,
    accentColor: '#F5B82E',
    effects: { extraSafeCols: 1, extraSafeRows: 1 },
  },
  {
    id: 'ecm_chaff',
    nameZh: '电子干扰箔条',
    effectZh: '通缉延迟 18s，猎手索敌 -35%，干扰弹 +1',
    cost: 65_000,
    accentColor: '#38B8FF',
    effects: { bountyDelaySec: 18, hunterLockMult: 0.65, extraFlares: 1 },
  },
  {
    id: 'heavy_armor_coat',
    nameZh: '重甲防雷涂装',
    effectZh: '本局初始耐久 +1，雷暴伤害减半',
    cost: 95_000,
    accentColor: '#B86BFF',
    effects: { extraHull: 1, lightningDamageReduction: 0.5 },
  },
  {
    id: 'stealth_baffle',
    nameZh: '消音隐身罩',
    effectZh: '热度积累 -35%，敌机锁定距离 -25%',
    cost: 90_000,
    accentColor: '#4CD98A',
    effects: { heatRateMult: 0.65, hunterLockMult: 0.75 },
  },
  {
    id: 'cargo_stabilizer',
    nameZh: '磁浮稳压货架',
    effectZh: '过载减速减半，违禁品受击损耗 -45%',
    cost: 105_000,
    accentColor: '#FF9A4A',
    effects: { overloadPenaltyMult: 0.5, contrabandStabilityMult: 0.55 },
  },
];

export const TACTICAL_GEAR_BY_ID: Record<TacticalGearId, TacticalGearDef> = {
  red_radar: TACTICAL_GEAR_LIST[0],
  titanium_safebox: TACTICAL_GEAR_LIST[1],
  ecm_chaff: TACTICAL_GEAR_LIST[2],
  heavy_armor_coat: TACTICAL_GEAR_LIST[3],
  stealth_baffle: TACTICAL_GEAR_LIST[4],
  cargo_stabilizer: TACTICAL_GEAR_LIST[5],
};

export function getTacticalGear(id: TacticalGearId): TacticalGearDef {
  return TACTICAL_GEAR_BY_ID[id] ?? TACTICAL_GEAR_LIST[0];
}

export const EXPEDITION_CONSUMABLES: readonly ExpeditionConsumableDef[] = [
  {
    id: 'repair_kit',
    nameZh: '应急修补包',
    effectZh: '立即修复 1 点耐久并恢复 35 气流',
    cost: 35_000,
    maxStack: 2,
    cooldownSec: 10,
    accentColor: '#4CD98A',
  },
  {
    id: 'flare_decoy',
    nameZh: '热诱弹匣',
    effectZh: '瞬间破除锁定、补满干扰弹并清热度 25%',
    cost: 40_000,
    maxStack: 2,
    cooldownSec: 12,
    accentColor: '#FF9A4A',
  },
  {
    id: 'signal_jammer',
    nameZh: '黑市干扰信标',
    effectZh: '15s 屏蔽大红与违禁品信号并冻结热度',
    cost: 65_000,
    maxStack: 1,
    cooldownSec: 25,
    accentColor: '#38B8FF',
  },
  {
    id: 'scan_pulse',
    nameZh: '广域探测脉冲',
    effectZh: '12s 透视 1800px 内秘库、高危箱与敌机',
    cost: 45_000,
    maxStack: 2,
    cooldownSec: 16,
    accentColor: '#C985FF',
  },
  {
    id: 'extract_flare',
    nameZh: '紧急撤离信标',
    effectZh: '就地召唤 3s 快速撤离点，同时拉响全区警报',
    cost: 180_000,
    maxStack: 1,
    cooldownSec: 60,
    accentColor: '#FF4655',
  },
];

export const EXPEDITION_CONSUMABLE_BY_ID: Record<ExpeditionConsumableId, ExpeditionConsumableDef> = {
  repair_kit: EXPEDITION_CONSUMABLES[0],
  flare_decoy: EXPEDITION_CONSUMABLES[1],
  signal_jammer: EXPEDITION_CONSUMABLES[2],
  scan_pulse: EXPEDITION_CONSUMABLES[3],
  extract_flare: EXPEDITION_CONSUMABLES[4],
};

export function getExpeditionConsumable(id: ExpeditionConsumableId): ExpeditionConsumableDef {
  return EXPEDITION_CONSUMABLE_BY_ID[id] ?? EXPEDITION_CONSUMABLES[0];
}

export const AIRCRAFT_CARGO_SPECS: Record<AircraftId, AircraftCargoSpec> = {
  'swallow-kite': {
    aircraftId: 'swallow-kite',
    cargoCols: 4, cargoRows: 3, safeCols: 2, safeRows: 1, maxWeight: 24,
    roleNoteZh: '轻载跑刀首选，贴地钻巷快搜快撤',
  },
  'red-biplane': {
    aircraftId: 'red-biplane',
    cargoCols: 6, cargoRows: 4, safeCols: 2, safeRows: 2, maxWeight: 48,
    roleNoteZh: '重甲大舱，稳运多件违禁品与大红',
  },
  'pigeon-jet': {
    aircraftId: 'pigeon-jet',
    cargoCols: 4, cargoRows: 4, safeCols: 2, safeRows: 1, maxWeight: 32,
    roleNoteZh: '高速奔袭远郊，抢先开启加密机库',
  },
  'imperial-crane': {
    aircraftId: 'imperial-crane',
    cargoCols: 5, cargoRows: 4, safeCols: 2, safeRows: 2, maxWeight: 38,
    roleNoteZh: '高空巡航加双倍安全箱，稳保珍宝',
  },
  'dragonfly-heli': {
    aircraftId: 'dragonfly-heli',
    cargoCols: 5, cargoRows: 5, safeCols: 2, safeRows: 2, maxWeight: 52,
    roleNoteZh: '重型悬停货舱，稳悬快扫高危密库',
  },
  'maglev-dart': {
    aircraftId: 'maglev-dart',
    cargoCols: 4, cargoRows: 4, safeCols: 2, safeRows: 1, maxWeight: 30,
    roleNoteZh: '磁轨漂移散热，高速脱离高热度封锁',
  },
  'rocket-pulse': {
    aircraftId: 'rocket-pulse',
    cargoCols: 5, cargoRows: 3, safeCols: 2, safeRows: 2, maxWeight: 40,
    roleNoteZh: '爆射冲出防空网，闪电切入撤离点',
  },
  'mech-ornithopter': {
    aircraftId: 'mech-ornithopter',
    cargoCols: 5, cargoRows: 4, safeCols: 2, safeRows: 2, maxWeight: 36,
    roleNoteZh: '穿巷静默摸金，时停护航安全装仓',
  },
};
