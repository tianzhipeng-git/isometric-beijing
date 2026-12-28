/**
 * Eight distinct Greater Beijing Expedition Districts + outer suburbs fallback.
 * Anchored to verified `LANDMARKS`, `WATER_ZONES`, and `WIND_CORRIDORS` in Coarse Pixel Space.
 */

import type {
  ExpeditionDistrictDef,
  ExpeditionDistrictId,
  WorldCoord,
} from '../types';

export interface SearchlightConfig {
  id: string;
  districtId: ExpeditionDistrictId;
  origin: WorldCoord;
  initialAngleRad: number;
  sweepHalfAngleRad: number;
  rangePx: number;
  sweepSpeedRad: number;
}

export interface WindShearZoneConfig {
  id: string;
  districtId: ExpeditionDistrictId;
  center: WorldCoord;
  radius: number;
  /** Gust direction unit angle in radians. */
  baseAngleRad: number;
  cyclePeriodSec: number;
  activeDurationSec: number;
  pushForcePx: number;
}

export const OUTER_SUBURBS_DISTRICT: ExpeditionDistrictDef = {
  id: 'outer_suburbs',
  nameZh: '远郊广域航道',
  shortNameZh: '远郊',
  traitKind: 'open_airspace',
  traitLabelZh: '开放空域',
  traitDescZh: '视野开阔，适合借助风道长途转场',
  accentColor: '#7CE8FF',
  center: { x: 7300, y: 10500 },
  radius: 9000,
  stealthMult: 1.0,
  heatDecayMult: 1.0,
  coolRateMult: 1.0,
  scanSpeedMult: 1.0,
  zoneTier: 'outer',
  landmarkIds: [
    'tongzhou-canal',
    'universal-beijing',
    'nanhaizi-park',
    'lugou-bridge',
    'beijing-south-stn',
    'jinhai-lake',
  ],
};

/**
 * Ordered from most specific inner/island zones to broad outer zones
 * so `getDistrictAt(coord)` resolves deterministically without ambiguity.
 */
export const EXPEDITION_DISTRICTS: readonly ExpeditionDistrictDef[] = [
  {
    id: 'qinghe_enclave',
    nameZh: '东南孤岛秘境',
    shortNameZh: '东南孤岛',
    traitKind: 'enclave_vault',
    traitLabelZh: '极境孤岛',
    traitDescZh: '东南孤岛金库必出高阶珍宝，触发秘境信标',
    accentColor: '#1EE0C2',
    center: { x: 15362, y: 16753 },
    radius: 440,
    extraCenters: [{ coord: { x: 16119, y: 16541 }, radius: 500 }],
    stealthMult: 0.85,
    heatDecayMult: 1.15,
    coolRateMult: 1.05,
    scanSpeedMult: 1.1,
    zoneTier: 'enclave',
    landmarkIds: [],
    specialtyLootIds: ['qinghe-secret-dossier'],
  },
  {
    id: 'forbidden_citadel',
    nameZh: '红墙禁飞区',
    shortNameZh: '红墙区',
    traitKind: 'searchlight_grid',
    traitLabelZh: '探照防空网',
    traitDescZh: '中高空易被探照灯锁定涨热，贴地或掠护城渠脱锁',
    accentColor: '#FF4655',
    center: { x: 7315, y: 10540 },
    radius: 255,
    stealthMult: 1.25,
    heatDecayMult: 0.72,
    coolRateMult: 0.9,
    scanSpeedMult: 1.0,
    zoneTier: 'core',
    landmarkIds: ['forbidden-city', 'tiananmen', 'temple-of-heaven'],
    specialtyLootIds: ['imperial-nine-dragon-seal', 'armillary-sphere-gold', 'temple-cobalt-finial', 'cloisonne-vase'],
  },
  {
    id: 'hutong_alley',
    nameZh: '老巷雷达盲区',
    shortNameZh: '老巷盲区',
    traitKind: 'radar_blindspot',
    traitLabelZh: '巷道盲区',
    traitDescZh: '低空穿巷信号骤降，热度快速消散且压低敌机索敌',
    accentColor: '#4CD98A',
    center: { x: 7290, y: 10190 },
    radius: 205,
    stealthMult: 0.4,
    heatDecayMult: 2.2,
    coolRateMult: 1.15,
    scanSpeedMult: 1.12,
    zoneTier: 'core',
    landmarkIds: ['drum-tower', 'beihai-park', 'yonghe-temple'],
    specialtyLootIds: ['shichahai-gold-whistle', 'beihai-white-stupa-relic', 'lama-gold-vajra', 'hutong-bronze-knocker'],
  },
  {
    id: 'cbd_canyon',
    nameZh: '摩天风切变区',
    shortNameZh: '摩天区',
    traitKind: 'wind_shear',
    traitLabelZh: '摩天风切变',
    traitDescZh: '楼宇峡谷周期横风切变，顺风洞突围极快',
    accentColor: '#3CE8F5',
    center: { x: 7747, y: 10370 },
    radius: 265,
    stealthMult: 1.1,
    heatDecayMult: 0.95,
    coolRateMult: 1.1,
    scanSpeedMult: 0.95,
    zoneTier: 'mid_ring',
    landmarkIds: ['cbd-china-zun', 'sanlitun', 'workers-stadium', 'chaoyang-park'],
    specialtyLootIds: ['cbd-vault-gold-case', 'peking-opera-crown'],
  },
  {
    id: 'royal_lakes',
    nameZh: '西湖园林水系',
    shortNameZh: '西湖园林',
    traitKind: 'water_stealth',
    traitLabelZh: '掠水冷却带',
    traitDescZh: '贴水掠飞骤降热度并清锁，湖畔搜箱加速',
    accentColor: '#2EC4F1',
    center: { x: 6550, y: 9740 },
    radius: 340,
    extraCenters: [{ coord: { x: 6710, y: 10420 }, radius: 245 }],
    stealthMult: 0.72,
    heatDecayMult: 1.45,
    coolRateMult: 1.45,
    scanSpeedMult: 1.25,
    zoneTier: 'mid_ring',
    landmarkIds: ['summer-palace', 'yuanmingyuan', 'zhongguancun', 'cctv-tower', 'beijing-west-stn'],
    specialtyLootIds: ['yuanmingyuan-bronze-head', 'summer-palace-jade-boat', 'porcelain-tea-set'],
  },
  {
    id: 'olympic_corridor',
    nameZh: '北塔中继空域',
    shortNameZh: '北塔空域',
    traitKind: 'drone_relay',
    traitLabelZh: '雷达中继网',
    traitDescZh: '盘旋骇入中继塔可透视广域密匣与敌机并降热',
    accentColor: '#B86BFF',
    center: { x: 7295, y: 9680 },
    radius: 315,
    extraCenters: [{ coord: { x: 7910, y: 9770 }, radius: 280 }],
    stealthMult: 1.0,
    heatDecayMult: 1.05,
    coolRateMult: 1.1,
    scanSpeedMult: 1.08,
    zoneTier: 'mid_ring',
    landmarkIds: ['olympic-tower', 'birds-nest', 'wangjing-soho', '798-art-zone'],
    specialtyLootIds: ['olympic-torch-gold', '798-neon-sculpture'],
  },
  {
    id: 'airport_hangars',
    nameZh: '双港禁航机库',
    shortNameZh: '双港机库',
    traitKind: 'encrypted_hangar',
    traitLabelZh: '加密机库区',
    traitDescZh: '高价值航空密库需密钥或强破，外场设有修补浮标',
    accentColor: '#F5B82E',
    center: { x: 8785, y: 9049 },
    radius: 470,
    extraCenters: [{ coord: { x: 7304, y: 14102 }, radius: 560 }],
    stealthMult: 1.18,
    heatDecayMult: 0.85,
    coolRateMult: 1.0,
    scanSpeedMult: 1.0,
    zoneTier: 'outer',
    landmarkIds: ['capital-airport', 'daxing-airport'],
    specialtyLootIds: ['daxing-phoenix-core', 'aviation-flight-log'],
  },
  {
    id: 'greatwall_highlands',
    nameZh: '北岭石城高地',
    shortNameZh: '北岭高地',
    traitKind: 'storm_highland',
    traitLabelZh: '峰脊急流区',
    traitDescZh: '高空急流与山脊热流密集，需规避雷暴切层',
    accentColor: '#FF8A54',
    center: { x: 5200, y: 6900 },
    radius: 1850,
    extraCenters: [
      { coord: { x: 10907, y: 5303 }, radius: 2100 },
      { coord: { x: 5760, y: 10050 }, radius: 520 },
      { coord: { x: 1650, y: 11200 }, radius: 2200 },
    ],
    stealthMult: 0.92,
    heatDecayMult: 1.1,
    coolRateMult: 1.3,
    scanSpeedMult: 1.0,
    zoneTier: 'outer',
    landmarkIds: [
      'juyongguan',
      'badaling-great-wall',
      'ming-tombs',
      'yeyahu-guanting',
      'yanqi-lake',
      'miyun-reservoir',
      'gubei-water-town',
      'fragrant-hills',
      'shougang-park',
      'shidu-geopark',
      'lingshan-peak',
    ],
    specialtyLootIds: ['great-wall-dragon-blade', 'miyun-jade-dragon-vessel', 'shougang-titanium-medal', 'fragrant-hills-amber'],
  },
];

export const ALL_EXPEDITION_DISTRICTS: readonly ExpeditionDistrictDef[] = [
  ...EXPEDITION_DISTRICTS,
  OUTER_SUBURBS_DISTRICT,
];

export const EXPEDITION_DISTRICT_BY_ID: Record<ExpeditionDistrictId, ExpeditionDistrictDef> =
  Object.fromEntries(ALL_EXPEDITION_DISTRICTS.map((d) => [d.id, d])) as Record<
    ExpeditionDistrictId,
    ExpeditionDistrictDef
  >;

/** Rotating air-defense searchlights guarding the Forbidden City / Tiananmen core. */
export const FORBIDDEN_SEARCHLIGHTS: readonly SearchlightConfig[] = [
  {
    id: 'sl-taihe-north',
    districtId: 'forbidden_citadel',
    origin: { x: 7283, y: 10427 },
    initialAngleRad: -Math.PI * 0.25,
    sweepHalfAngleRad: 0.24,
    rangePx: 290,
    sweepSpeedRad: 0.44,
  },
  {
    id: 'sl-tiananmen-south',
    districtId: 'forbidden_citadel',
    origin: { x: 7287, y: 10545 },
    initialAngleRad: Math.PI * 0.75,
    sweepHalfAngleRad: 0.22,
    rangePx: 270,
    sweepSpeedRad: -0.38,
  },
];

/** Periodic skyscraper wind-shear corridors in CBD canyon. */
export const CBD_WIND_SHEAR_ZONES: readonly WindShearZoneConfig[] = [
  {
    id: 'ws-cbd-zun',
    districtId: 'cbd_canyon',
    center: { x: 7747, y: 10440 },
    radius: 230,
    baseAngleRad: -Math.PI * 0.42,
    cyclePeriodSec: 11,
    activeDurationSec: 4.2,
    pushForcePx: 72,
  },
];

function isInsideCircle(coord: WorldCoord, center: WorldCoord, radius: number): boolean {
  const dx = coord.x - center.x;
  const dy = coord.y - center.y;
  return dx * dx + dy * dy <= radius * radius;
}

/** Deterministically resolves any world coordinate to its Beijing Expedition district. */
export function getDistrictAt(coord: WorldCoord): ExpeditionDistrictDef {
  for (const dist of EXPEDITION_DISTRICTS) {
    if (isInsideCircle(coord, dist.center, dist.radius)) return dist;
    if (dist.extraCenters) {
      for (const extra of dist.extraCenters) {
        if (isInsideCircle(coord, extra.coord, extra.radius)) return dist;
      }
    }
  }
  return OUTER_SUBURBS_DISTRICT;
}

/** Resolves a verified landmark ID to its owning Beijing Expedition district. */
export function getDistrictForLandmark(landmarkId: string): ExpeditionDistrictDef {
  for (const dist of EXPEDITION_DISTRICTS) {
    if (dist.landmarkIds.includes(landmarkId)) return dist;
  }
  return OUTER_SUBURBS_DISTRICT;
}
