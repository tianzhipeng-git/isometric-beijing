/**
 * Mode 4 "京城专送" static catalog:
 * 15 Beijing cargo items, 4 aircraft courier specs, 3 shift contracts,
 * 6 persistent rig upgrades, and 5 supply depots anchored to verified landmarks.
 */

import { LANDMARK_BY_ID } from './landmarks';
import type {
  AircraftCourierSpec,
  AircraftId,
  CourierCargoDef,
  CourierDepotDef,
  CourierRigDef,
  CourierRigId,
  CourierShiftDef,
  CourierShiftId,
} from '../types';

export const COURIER_CARGO_ITEMS: readonly CourierCargoDef[] = [
  // Hot Food (热食)
  {
    id: 'roast-duck-box', nameZh: '果木脆皮烤鸭', trait: 'hot',
    gridW: 2, gridH: 1, weightKg: 4.5, baseFee: 320, slaSec: 68, iconId: 'roast-duck-box',
    pickupLandmarks: ['tiananmen', 'forbidden-city', 'drum-tower'],
  },
  {
    id: 'copper-hotpot', nameZh: '铜锅涮肉外送', trait: 'hot',
    gridW: 2, gridH: 2, weightKg: 8.0, baseFee: 460, slaSec: 72, iconId: 'copper-hotpot',
    pickupLandmarks: ['drum-tower', 'beihai-park', 'yonghe-temple'],
  },
  {
    id: 'zhajiang-noodles', nameZh: '手工大碗炸酱面', trait: 'hot',
    gridW: 1, gridH: 1, weightKg: 2.5, baseFee: 210, slaSec: 58, iconId: 'zhajiang-noodles',
    pickupLandmarks: ['sanlitun', 'workers-stadium', 'temple-of-heaven'],
  },

  // Cold Chain (冷链)
  {
    id: 'iced-milk-tea', nameZh: '冰镇茉莉奶白', trait: 'cold',
    gridW: 1, gridH: 1, weightKg: 2.0, baseFee: 220, slaSec: 56, iconId: 'iced-milk-tea',
    pickupLandmarks: ['sanlitun', 'cbd-china-zun', 'zhongguancun'],
  },
  {
    id: 'artisan-gelato', nameZh: '手工意式冰激凌', trait: 'cold',
    gridW: 2, gridH: 1, weightKg: 3.5, baseFee: 340, slaSec: 54, iconId: 'artisan-gelato',
    pickupLandmarks: ['chaoyang-park', 'wangjing-soho', '798-art-zone'],
  },
  {
    id: 'fresh-seafood-crate', nameZh: '冰鲜海产礼箱', trait: 'cold',
    gridW: 2, gridH: 2, weightKg: 9.5, baseFee: 540, slaSec: 76, iconId: 'fresh-seafood-crate',
    pickupLandmarks: ['beijing-south-stn', 'capital-airport', 'tongzhou-canal'],
  },

  // Fragile (易碎)
  {
    id: 'imperial-pastry', nameZh: '古法酥点礼盒', trait: 'fragile',
    gridW: 2, gridH: 1, weightKg: 3.0, baseFee: 360, slaSec: 70, iconId: 'imperial-pastry',
    pickupLandmarks: ['forbidden-city', 'beihai-park', 'summer-palace'],
  },
  {
    id: '798-ceramic-vase', nameZh: '897 手工陶艺瓶', trait: 'fragile',
    gridW: 1, gridH: 2, weightKg: 4.0, baseFee: 440, slaSec: 78, iconId: '798-ceramic-vase',
    pickupLandmarks: ['798-art-zone', 'yuanmingyuan', 'olympic-tower'],
  },
  {
    id: 'floral-bouquet', nameZh: '鲜花永生礼篮', trait: 'fragile',
    gridW: 2, gridH: 2, weightKg: 5.0, baseFee: 490, slaSec: 72, iconId: 'floral-bouquet',
    pickupLandmarks: ['sanlitun', 'cbd-china-zun', 'universal-beijing'],
  },

  // Heavy Parcel (重件)
  {
    id: 'server-blade-rack', nameZh: '码农村算力机箱', trait: 'heavy',
    gridW: 2, gridH: 2, weightKg: 15.0, baseFee: 620, slaSec: 88, iconId: 'server-blade-rack',
    pickupLandmarks: ['zhongguancun', 'wangjing-soho', 'cbd-china-zun'],
  },
  {
    id: 'airport-freight-case', nameZh: '航空货运大箱', trait: 'heavy',
    gridW: 3, gridH: 2, weightKg: 21.0, baseFee: 880, slaSec: 105, iconId: 'airport-freight-case',
    pickupLandmarks: ['capital-airport', 'daxing-airport', 'beijing-west-stn'],
  },
  {
    id: 'stage-audio-trunk', nameZh: '演出音响重箱', trait: 'heavy',
    gridW: 2, gridH: 2, weightKg: 14.0, baseFee: 580, slaSec: 90, iconId: 'stage-audio-trunk',
    pickupLandmarks: ['workers-stadium', 'birds-nest', 'shougang-park'],
  },

  // Urgent Express (加急)
  {
    id: 'medical-cold-pack', nameZh: '急救血浆专盒', trait: 'urgent',
    gridW: 1, gridH: 1, weightKg: 2.5, baseFee: 520, slaSec: 44, iconId: 'medical-cold-pack',
    pickupLandmarks: ['yonghe-temple', 'cctv-tower', 'beijing-west-stn'],
  },
  {
    id: 'cbd-legal-seal', nameZh: '金融加急密封件', trait: 'urgent',
    gridW: 1, gridH: 1, weightKg: 1.5, baseFee: 460, slaSec: 40, iconId: 'cbd-legal-seal',
    pickupLandmarks: ['cbd-china-zun', 'zhongguancun', 'tiananmen'],
  },
  {
    id: 'passport-express', nameZh: '航空急件护照袋', trait: 'urgent',
    gridW: 1, gridH: 2, weightKg: 2.0, baseFee: 580, slaSec: 48, iconId: 'passport-express',
    pickupLandmarks: ['beijing-south-stn', 'capital-airport', 'daxing-airport'],
  },
] as const;

export const COURIER_CARGO_BY_ID: Record<string, CourierCargoDef> = Object.fromEntries(
  COURIER_CARGO_ITEMS.map((item) => [item.id, item])
);

export const AIRCRAFT_COURIER_SPECS: Record<AircraftId, AircraftCourierSpec> = {
  'swallow-kite': {
    aircraftId: 'swallow-kite',
    roleZh: '穿巷轻骑',
    cols: 4,
    rows: 3,
    insulatedSlots: 3,
    paddedSlots: 3,
    maxWeightKg: 28,
    skillSynergyNameZh: '旋风速取',
    skillSynergyDescZh: '激活期间取送半径 +80% 且瞬时完成取件与交付',
  },
  'red-biplane': {
    aircraftId: 'red-biplane',
    roleZh: '重货专运',
    cols: 6,
    rows: 4,
    insulatedSlots: 4,
    paddedSlots: 6,
    maxWeightKg: 62,
    skillSynergyNameZh: '铁翼护货',
    skillSynergyDescZh: '激活期间易碎货完全免疫湍流、高过载与机身撞击',
  },
  'pigeon-jet': {
    aircraftId: 'pigeon-jet',
    roleZh: '加急特快',
    cols: 4,
    rows: 4,
    insulatedSlots: 4,
    paddedSlots: 2,
    maxWeightKg: 38,
    skillSynergyNameZh: '音爆冻结',
    skillSynergyDescZh: '激活期间暂停所有在途订单倒计时与温控衰减',
  },
  'imperial-crane': {
    aircraftId: 'imperial-crane',
    roleZh: '冷链长航',
    cols: 5,
    rows: 4,
    insulatedSlots: 6,
    paddedSlots: 4,
    maxWeightKg: 46,
    skillSynergyNameZh: '灵域稳态',
    skillSynergyDescZh: '激活瞬间为热食与冷链恢复 +18% 品相并稳定易碎货',
  },
  'dragonfly-heli': {
    aircraftId: 'dragonfly-heli',
    roleZh: '悬停重吊',
    cols: 5,
    rows: 5,
    insulatedSlots: 5,
    paddedSlots: 6,
    maxWeightKg: 58,
    skillSynergyNameZh: '旋翼稳吊',
    skillSynergyDescZh: '激活期间取送半径 +60%、瞬时悬停装卸，且易碎货免疫震荡',
  },
  'maglev-dart': {
    aircraftId: 'maglev-dart',
    roleZh: '磁轨急运',
    cols: 4,
    rows: 4,
    insulatedSlots: 3,
    paddedSlots: 3,
    maxWeightKg: 34,
    skillSynergyNameZh: '磁轨无阻',
    skillSynergyDescZh: '折跃期间无视载重拖累、暂停倒计时，且免疫急转过载伤货',
  },
  'rocket-pulse': {
    aircraftId: 'rocket-pulse',
    roleZh: '重推跨区',
    cols: 5,
    rows: 3,
    insulatedSlots: 4,
    paddedSlots: 2,
    maxWeightKg: 50,
    skillSynergyNameZh: '炎龙免载',
    skillSynergyDescZh: '激活期间无视载重拖累，并为在途热食持续回温 +12%/s',
  },
  'mech-ornithopter': {
    aircraftId: 'mech-ornithopter',
    roleZh: '时停巧运',
    cols: 5,
    rows: 4,
    insulatedSlots: 5,
    paddedSlots: 5,
    maxWeightKg: 42,
    skillSynergyNameZh: '墨影护箱',
    skillSynergyDescZh: '激活期间冻结温控与时限、免疫易碎冲击，瞬间修复在途品相 +12%',
  },
};

export const COURIER_SHIFTS: readonly CourierShiftDef[] = [
  {
    id: 'morning_core',
    nameZh: '早高峰 · 内城快送',
    badgeZh: '内城',
    durationSec: 210,
    targetOrders: 5,
    targetEarnings: 2400,
    baseSurge: 1.0,
    rushSurge: 1.3,
    rushStartSec: 90,
    allowedTiers: ['core', 'mid_ring'],
    weatherSequence: ['dawn', 'noon'],
    unlockHintZh: '初始解锁',
    accentColor: '#38C8FF',
  },
  {
    id: 'noon_ring',
    nameZh: '午高峰 · 环城爆单',
    badgeZh: '环城',
    durationSec: 240,
    targetOrders: 7,
    targetEarnings: 4800,
    baseSurge: 1.3,
    rushSurge: 1.55,
    rushStartSec: 100,
    allowedTiers: ['core', 'mid_ring'],
    extraLandmarkIds: ['capital-airport', 'tongzhou-canal', 'shougang-park', 'universal-beijing'],
    weatherSequence: ['noon', 'sunset'],
    unlockHintZh: '完成 1 次早高峰或生涯 ≥ 3.8★',
    accentColor: '#F5B82E',
  },
  {
    id: 'storm_greater',
    nameZh: '暴雨夜班 · 全境专送',
    badgeZh: '全境',
    durationSec: 270,
    targetOrders: 8,
    targetEarnings: 8500,
    baseSurge: 1.75,
    rushSurge: 2.1,
    rushStartSec: 120,
    allowedTiers: ['core', 'mid_ring', 'outer'],
    weatherSequence: ['night', 'storm', 'snow'],
    unlockHintZh: '完成 1 次午高峰或生涯 ≥ 4.3★',
    accentColor: '#C985FF',
  },
] as const;

export const COURIER_SHIFT_BY_ID: Record<CourierShiftId, CourierShiftDef> = Object.fromEntries(
  COURIER_SHIFTS.map((s) => [s.id, s])
) as Record<CourierShiftId, CourierShiftDef>;

export const COURIER_RIGS: readonly CourierRigDef[] = [
  {
    id: 'cargo_expander',
    nameZh: '扩容货箱',
    iconId: 'rig-cargo_expander',
    accentColor: '#F5B82E',
    costs: [600, 1600, 3200],
    descByLevel: ['+1 列货箱 / +10kg 载重', '+1 列 +1 行 / +20kg 载重', '+2 列 +1 行 / +32kg 载重'],
    effectsByLevel: [
      { colsAdd: 1, maxWeightAdd: 10 },
      { colsAdd: 1, rowsAdd: 1, maxWeightAdd: 20 },
      { colsAdd: 2, rowsAdd: 1, maxWeightAdd: 32 },
    ],
  },
  {
    id: 'thermo_liner',
    nameZh: '双层保温胆',
    iconId: 'rig-thermo_liner',
    accentColor: '#FF7A38',
    costs: [550, 1400, 2800],
    descByLevel: ['+2 保温格 / 温控衰减 -10%', '+4 保温格 / 温控衰减 -18%', '+6 保温格 / 温控衰减 -26%'],
    effectsByLevel: [
      { insulatedConvert: 2, thermoDecayMult: 0.9 },
      { insulatedConvert: 4, thermoDecayMult: 0.82 },
      { insulatedConvert: 6, thermoDecayMult: 0.74 },
    ],
  },
  {
    id: 'gyro_cradle',
    nameZh: '陀螺防震架',
    iconId: 'rig-gyro_cradle',
    accentColor: '#C985FF',
    costs: [550, 1400, 2800],
    descByLevel: ['+2 防震格 / 易碎冲击 -12%', '+4 防震格 / 易碎冲击 -22%', '+6 防震格 / 易碎冲击 -32%'],
    effectsByLevel: [
      { paddedConvert: 2, fragileShockMult: 0.88 },
      { paddedConvert: 4, fragileShockMult: 0.78 },
      { paddedConvert: 6, fragileShockMult: 0.68 },
    ],
  },
  {
    id: 'heavy_thruster',
    nameZh: '载重涡轮',
    iconId: 'rig-heavy_thruster',
    accentColor: '#38C8FF',
    costs: [650, 1650, 3300],
    descByLevel: ['载重飞行拖累 -30%', '载重飞行拖累 -55%', '载重飞行拖累 -80%'],
    effectsByLevel: [
      { dragMitigation: 0.3 },
      { dragMitigation: 0.55 },
      { dragMitigation: 0.8 },
    ],
  },
  {
    id: 'smart_dispatch',
    nameZh: '顺路雷达',
    iconId: 'rig-smart_dispatch',
    accentColor: '#18E0C0',
    costs: [500, 1350, 2700],
    descByLevel: ['并发上限 +1 / 连单上限 +60%', '并发上限 +2 / 连单上限 +70%', '并发上限 +3 / 连单上限 +80%'],
    effectsByLevel: [
      { extraMaxOrders: 1, chainBonusCap: 0.6 },
      { extraMaxOrders: 2, chainBonusCap: 0.7 },
      { extraMaxOrders: 3, chainBonusCap: 0.8 },
    ],
  },
  {
    id: 'quick_winch',
    nameZh: '速挂绞盘',
    iconId: 'rig-quick_winch',
    accentColor: '#68E4CD',
    costs: [500, 1300, 2600],
    descByLevel: ['取送半径与速率 +25% / 补给冷却 -30%', '取送半径与速率 +45% / 补给冷却 -30%', '取送半径与速率 +65% / 补给冷却 -30%'],
    effectsByLevel: [
      { captureRadiusMult: 1.25, captureSpeedMult: 1.25, depotCooldownMult: 0.7 },
      { captureRadiusMult: 1.45, captureSpeedMult: 1.45, depotCooldownMult: 0.7 },
      { captureRadiusMult: 1.65, captureSpeedMult: 1.65, depotCooldownMult: 0.7 },
    ],
  },
] as const;

export const COURIER_RIG_BY_ID: Record<CourierRigId, CourierRigDef> = Object.fromEntries(
  COURIER_RIGS.map((r) => [r.id, r])
) as Record<CourierRigId, CourierRigDef>;

export const ALL_COURIER_RIG_IDS: readonly CourierRigId[] = COURIER_RIGS.map((r) => r.id);

function depotCoord(landmarkId: string, dx: number, dy: number) {
  const lm = LANDMARK_BY_ID[landmarkId];
  return { x: lm.coord.x + dx, y: lm.coord.y + dy };
}

export const COURIER_SUPPLY_DEPOTS: readonly CourierDepotDef[] = [
  {
    id: 'depot-drum-tower',
    nameZh: '钟鼓中转站',
    landmarkId: 'drum-tower',
    coord: depotCoord('drum-tower', 52, -26),
    radius: 74,
    hoverSec: 0.9,
    outerOnly: false,
  },
  {
    id: 'depot-cbd',
    nameZh: '花瓶中转站',
    landmarkId: 'cbd-china-zun',
    coord: depotCoord('cbd-china-zun', -54, 28),
    radius: 74,
    hoverSec: 0.9,
    outerOnly: false,
  },
  {
    id: 'depot-summer-palace',
    nameZh: '园林中转站',
    landmarkId: 'summer-palace',
    coord: depotCoord('summer-palace', 60, 24),
    radius: 78,
    hoverSec: 0.9,
    outerOnly: false,
  },
  {
    id: 'depot-capital-airport',
    nameZh: '东航机场枢纽',
    landmarkId: 'capital-airport',
    coord: depotCoord('capital-airport', -62, 34),
    radius: 86,
    hoverSec: 0.9,
    outerOnly: true,
  },
  {
    id: 'depot-daxing-airport',
    nameZh: '海星枢纽',
    landmarkId: 'daxing-airport',
    coord: depotCoord('daxing-airport', 64, -36),
    radius: 88,
    hoverSec: 0.9,
    outerOnly: true,
  },
] as const;

export function getCourierSpecForAircraft(aircraftId: AircraftId): AircraftCourierSpec {
  return AIRCRAFT_COURIER_SPECS[aircraftId] ?? AIRCRAFT_COURIER_SPECS['swallow-kite'];
}
