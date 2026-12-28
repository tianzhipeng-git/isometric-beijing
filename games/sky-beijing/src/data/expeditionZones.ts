/**
 * Asymmetric extraction zones, aircraft cargo specs, crate tiers, world interactable anchors,
 * dynamic convoy routes, and re-exports of loadout definitions from `./expeditionLoadout`.
 * All coordinates & landmark IDs align with `src/data/landmarks.ts` & `MAP_CONSTANTS`.
 */

import { MAP_CONSTANTS, type WorldCoord } from '../types/core';
import { FORBIDDEN_SEARCHLIGHTS } from './expeditionDistricts';
import { LANDMARKS } from './landmarks';
import type {
  AiRivalProfile,
  AircraftCargoSpec,
  CrateDef,
  CrateTier,
  ExpeditionDistrictId,
  ExtractionPointDef,
  InteractableKind,
  RaidDifficultyDef,
  RaidDifficultyId,
  TacticalGearDef,
  TacticalGearId,
} from '../types/expedition';
import type { AircraftId } from '../types/progression';
import {
  EXPEDITION_CONSUMABLES,
  EXPEDITION_WEAPONS,
  RAID_DIFFICULTIES,
  TACTICAL_GEAR_LIST,
  getExpeditionConsumable,
  getExpeditionWeapon,
  getRaidDifficulty,
  getTacticalGear,
} from './expeditionLoadout';

export {
  EXPEDITION_CONSUMABLES,
  EXPEDITION_WEAPONS,
  RAID_DIFFICULTIES,
  TACTICAL_GEAR_LIST,
  getExpeditionConsumable,
  getExpeditionWeapon,
  getRaidDifficulty,
  getTacticalGear,
};

export const RAID_DIFFICULTY_BY_ID: Record<RaidDifficultyId, RaidDifficultyDef> =
  Object.fromEntries(RAID_DIFFICULTIES.map((d) => [d.id, d])) as Record<
    RaidDifficultyId,
    RaidDifficultyDef
  >;

export const TACTICAL_GEAR_BY_ID: Record<TacticalGearId, TacticalGearDef> =
  Object.fromEntries(TACTICAL_GEAR_LIST.map((g) => [g.id, g])) as Record<
    TacticalGearId,
    TacticalGearDef
  >;

/**
 * 10 asymmetric Beijing extraction sites spanning 4 strategic archetypes:
 * - `safe_corridor` (4): outer reliable corridors, 5.0s hover, zero flare alert
 * - `contested_flare` (3): central fast 3.0s pads, fires signal flare (+35 Heat + 8s perimeter)
 * - `smuggler_key` (2): silent 2.2s extraction via Keycard/Toll OR paired Lever switch
 * - `lightweight_glider` (1): fast 2.5s extraction gated at <= 18kg total cargo
 */
export const EXTRACTION_POINTS: readonly ExtractionPointDef[] = [
  // --- Safe Corridors (outer, reliable, slower hover) ---
  {
    id: 'extract-capital-runway',
    nameZh: '东航机场安全走廊',
    kind: 'safe_corridor',
    landmarkId: 'capital-airport',
    districtId: 'airport_hangars',
    coord: { x: 8785, y: 9049 },
    radius: 145,
    hoverDurationSec: 5.0,
    maxAlt: 'low',
    openAfterSec: 0,
    conditionZh: '远郊安全跑道，低空稳悬 5 秒无警报',
    regionTier: 'outer',
  },
  {
    id: 'extract-daxing-phoenix',
    nameZh: '海星凤凰安全走廊',
    kind: 'safe_corridor',
    landmarkId: 'daxing-airport',
    districtId: 'airport_hangars',
    coord: { x: 7304, y: 14102 },
    radius: 155,
    hoverDurationSec: 5.0,
    maxAlt: 'low',
    openAfterSec: 0,
    conditionZh: '南郊主跑道，低空稳悬 5 秒无警报',
    regionTier: 'outer',
  },
  {
    id: 'extract-miyun-dam',
    nameZh: '密雾水库安全走廊',
    kind: 'safe_corridor',
    landmarkId: 'miyun-reservoir',
    districtId: 'greatwall_highlands',
    coord: { x: 10907, y: 5303 },
    radius: 150,
    hoverDurationSec: 5.0,
    maxAlt: 'low',
    openAfterSec: 0,
    conditionZh: '北郊库区走廊，低空稳悬 5 秒',
    regionTier: 'outer',
  },
  {
    id: 'extract-tongzhou-canal',
    nameZh: '通舟运河安全走廊',
    kind: 'safe_corridor',
    landmarkId: 'tongzhou-canal',
    districtId: 'outer_suburbs',
    coord: { x: 9247, y: 10511 },
    radius: 140,
    hoverDurationSec: 5.0,
    maxAlt: 'low',
    openAfterSec: 0,
    conditionZh: '东郊运河走廊，低空稳悬 5 秒',
    regionTier: 'outer',
  },

  // --- Contested Flare Helipads (central, fast, fires perimeter alert) ---
  {
    id: 'extract-tiananmen-south',
    nameZh: '中心广场信号强撤坪',
    kind: 'contested_flare',
    landmarkId: 'tiananmen',
    districtId: 'forbidden_citadel',
    coord: { x: 7287, y: 10585 },
    radius: 112,
    hoverDurationSec: 3.0,
    maxAlt: 'low',
    openAfterSec: 25,
    conditionZh: '发信号弹警戒 8 秒，低空强撤 3 秒',
    regionTier: 'core',
  },
  {
    id: 'extract-olympic-helipad',
    nameZh: '北园信号强撤坪',
    kind: 'contested_flare',
    landmarkId: 'olympic-tower',
    districtId: 'olympic_corridor',
    coord: { x: 7300, y: 9590 },
    radius: 116,
    hoverDurationSec: 3.0,
    maxAlt: 'low',
    openAfterSec: 0,
    conditionZh: '发信号弹警戒 8 秒，低空强撤 3 秒',
    regionTier: 'mid_ring',
  },
  {
    id: 'extract-cbd-helipad',
    nameZh: '花瓶楼顶强撤坪',
    kind: 'contested_flare',
    landmarkId: 'cbd-china-zun',
    districtId: 'cbd_canyon',
    coord: { x: 7747, y: 10471 },
    radius: 112,
    hoverDurationSec: 3.0,
    maxAlt: 'low',
    openAfterSec: 15,
    conditionZh: '发信号弹警戒 8 秒，低空强撤 3 秒',
    regionTier: 'mid_ring',
  },

  // --- Smuggler Keycard / Lever Silent Pads (fast 2.2s, zero heat) ---
  {
    id: 'extract-summer-palace-dock',
    nameZh: '园林暗巷接应点',
    kind: 'smuggler_key',
    landmarkId: 'summer-palace',
    districtId: 'royal_lakes',
    coord: { x: 6433, y: 9751 },
    radius: 122,
    hoverDurationSec: 2.2,
    maxAlt: 'low',
    openAfterSec: 0,
    leverLandmarkId: 'yuanmingyuan',
    leverCoord: { x: 6673, y: 9609 },
    keycardId: 'key-imperial-vault',
    keyCost: 45_000,
    conditionZh: '持密钥或荷园拉闸，静默快撤 2.2 秒',
    regionTier: 'mid_ring',
  },
  {
    id: 'extract-798-hangar',
    nameZh: '897 暗巷秘密机库',
    kind: 'smuggler_key',
    landmarkId: '798-art-zone',
    districtId: 'olympic_corridor',
    coord: { x: 7964, y: 9830 },
    radius: 118,
    hoverDurationSec: 2.2,
    maxAlt: 'low',
    openAfterSec: 0,
    leverLandmarkId: 'wangjing-soho',
    leverCoord: { x: 7863, y: 9717 },
    keycardId: 'key-cbd-safe',
    keyCost: 45_000,
    conditionZh: '持密钥或鹅卵拉闸，静默快撤 2.2 秒',
    regionTier: 'mid_ring',
  },

  // --- Lightweight Glider Pad (fast 2.5s, <= 18kg jettison mind-game) ---
  {
    id: 'extract-yongding-glider',
    nameZh: '永宁河轻载滑翔点',
    kind: 'lightweight_glider',
    landmarkId: 'lugou-bridge',
    districtId: 'outer_suburbs',
    coord: { x: 6080, y: 11011 },
    radius: 130,
    hoverDurationSec: 2.5,
    maxAlt: 'low',
    openAfterSec: 0,
    maxCargoWeight: 18,
    conditionZh: '总载重 ≤ 18kg，轻载快撤 2.5 秒',
    regionTier: 'outer',
  },
];

export const EXTRACTION_BY_ID: Record<string, ExtractionPointDef> = Object.fromEntries(
  EXTRACTION_POINTS.map((p) => [p.id, p])
);

export interface InteractablePresetDef {
  id: string;
  kind: InteractableKind;
  nameZh: string;
  districtId: ExpeditionDistrictId;
  landmarkId: string;
  coord: WorldCoord;
  radius: number;
  durationSec: number;
  keycardId?: string;
}

/** Curated Beijing anchors for Radar Relays, Locked Vaults, and Sky-Buoy Repair stations. */
export const INTERACTABLE_PRESETS: readonly InteractablePresetDef[] = [
  // Radar Relays (hack 2.5s -> reveal 2800px crates/enemies for 30s + -25 Heat)
  {
    id: 'relay-olympic',
    kind: 'radar_relay',
    nameZh: '五钉塔雷达中继',
    districtId: 'olympic_corridor',
    landmarkId: 'olympic-tower',
    coord: { x: 7352, y: 9706 },
    radius: 96,
    durationSec: 2.5,
  },
  {
    id: 'relay-cctv',
    kind: 'radar_relay',
    nameZh: '信塔广域侦察站',
    districtId: 'royal_lakes',
    landmarkId: 'cctv-tower',
    coord: { x: 6664, y: 10406 },
    radius: 96,
    durationSec: 2.5,
  },
  {
    id: 'relay-wangjing',
    kind: 'radar_relay',
    nameZh: '鹅卵电子干扰塔',
    districtId: 'olympic_corridor',
    landmarkId: 'wangjing-soho',
    coord: { x: 7863, y: 9717 },
    radius: 96,
    durationSec: 2.5,
  },
  {
    id: 'relay-juyong',
    kind: 'radar_relay',
    nameZh: '雄关高空哨塔',
    districtId: 'greatwall_highlands',
    landmarkId: 'juyongguan',
    coord: { x: 5122, y: 7094 },
    radius: 105,
    durationSec: 2.5,
  },

  // Locked Vaults (silent instant with Keycard OR 5.5s loud breach +40 Heat)
  {
    id: 'vault-forbidden',
    kind: 'locked_vault',
    nameZh: '红墙绝密金库',
    districtId: 'forbidden_citadel',
    landmarkId: 'forbidden-city',
    coord: { x: 7283, y: 10427 },
    radius: 94,
    durationSec: 5.5,
    keycardId: 'key-imperial-vault',
  },
  {
    id: 'vault-cbd',
    kind: 'locked_vault',
    nameZh: '花瓶地下金库',
    districtId: 'cbd_canyon',
    landmarkId: 'cbd-china-zun',
    coord: { x: 7788, y: 10412 },
    radius: 94,
    durationSec: 5.5,
    keycardId: 'key-cbd-safe',
  },
  {
    id: 'vault-capital',
    kind: 'locked_vault',
    nameZh: '东航 T3 绝密机库',
    districtId: 'airport_hangars',
    landmarkId: 'capital-airport',
    coord: { x: 8650, y: 9120 },
    radius: 108,
    durationSec: 5.5,
    keycardId: 'key-airport-hangar',
  },
  {
    id: 'vault-daxing',
    kind: 'locked_vault',
    nameZh: '海星凤凰核心机库',
    districtId: 'airport_hangars',
    landmarkId: 'daxing-airport',
    coord: { x: 7180, y: 13960 },
    radius: 112,
    durationSec: 5.5,
    keycardId: 'key-airport-hangar',
  },

  // Sky-Buoy Repair / Refuel Stations (single-use low pass -> +1 Hull, +60 Boost)
  {
    id: 'buoy-shichahai',
    kind: 'repair_buoy',
    nameZh: '老巷应急补给浮标',
    districtId: 'hutong_alley',
    landmarkId: 'drum-tower',
    coord: { x: 7225, y: 10227 },
    radius: 86,
    durationSec: 0.6,
  },
  {
    id: 'buoy-chaoyang',
    kind: 'repair_buoy',
    nameZh: '晒阳湖修补浮标',
    districtId: 'cbd_canyon',
    landmarkId: 'chaoyang-park',
    coord: { x: 7861, y: 10168 },
    radius: 90,
    durationSec: 0.6,
  },
  {
    id: 'buoy-nanhaizi',
    kind: 'repair_buoy',
    nameZh: '麋鹿远郊补给浮标',
    districtId: 'outer_suburbs',
    landmarkId: 'nanhaizi-park',
    coord: { x: 7811, y: 11677 },
    radius: 98,
    durationSec: 0.6,
  },
  {
    id: 'buoy-yanqi',
    kind: 'repair_buoy',
    nameZh: '大雁湖高地补给浮标',
    districtId: 'greatwall_highlands',
    landmarkId: 'yanqi-lake',
    coord: { x: 9192, y: 6172 },
    radius: 104,
    durationSec: 0.6,
  },
];

export interface ConvoyRoutePreset {
  id: string;
  nameZh: string;
  points: readonly WorldCoord[];
}

/** Flight routes along Beijing wind corridors used by the `supply_convoy` world event. */
export const CONVOY_ROUTES: readonly ConvoyRoutePreset[] = [
  {
    id: 'convoy-changan',
    nameZh: '横贯大道装甲运输线',
    points: [
      { x: 5820, y: 10470 },
      { x: 6664, y: 10485 },
      { x: 7287, y: 10512 },
      { x: 7747, y: 10495 },
      { x: 8780, y: 10508 },
      { x: 9240, y: 10510 },
    ],
  },
  {
    id: 'convoy-north-axis',
    nameZh: '北中线补给航线',
    points: [
      { x: 6320, y: 7460 },
      { x: 6920, y: 8560 },
      { x: 7300, y: 9590 },
      { x: 7284, y: 10220 },
      { x: 7390, y: 10730 },
      { x: 7811, y: 11677 },
    ],
  },
  {
    id: 'convoy-airport-loop',
    nameZh: '东郊机场货运走廊',
    points: [
      { x: 8785, y: 9049 },
      { x: 7964, y: 9830 },
      { x: 7747, y: 10471 },
      { x: 8450, y: 10524 },
      { x: 9247, y: 10511 },
    ],
  },
];

export const AIRCRAFT_CARGO_SPECS: Record<AircraftId, AircraftCargoSpec> = {
  'swallow-kite': {
    aircraftId: 'swallow-kite',
    cargoCols: 4, cargoRows: 3, safeCols: 2, safeRows: 1, maxWeight: 24,
    roleNoteZh: '轻载跑刀首选，贴地钻巷快搜快撤',
  },
  'red-biplane': {
    aircraftId: 'red-biplane',
    cargoCols: 6, cargoRows: 4, safeCols: 2, safeRows: 2, maxWeight: 48,
    roleNoteZh: '重甲超大货舱，稳运多件大红与重货',
  },
  'pigeon-jet': {
    aircraftId: 'pigeon-jet',
    cargoCols: 4, cargoRows: 4, safeCols: 2, safeRows: 1, maxWeight: 32,
    roleNoteZh: '极速截击飞地，抢先洗劫远郊保险箱',
  },
  'imperial-crane': {
    aircraftId: 'imperial-crane',
    cargoCols: 5, cargoRows: 4, safeCols: 2, safeRows: 2, maxWeight: 38,
    roleNoteZh: '九霄避险加双倍安全箱，高危局稳保大红',
  },
  'dragonfly-heli': {
    aircraftId: 'dragonfly-heli',
    cargoCols: 5, cargoRows: 5, safeCols: 2, safeRows: 2, maxWeight: 52,
    roleNoteZh: '重型悬停货舱，稳悬快扫高危箱并轻松撤离',
  },
  'maglev-dart': {
    aircraftId: 'maglev-dart',
    cargoCols: 4, cargoRows: 4, safeCols: 2, safeRows: 1, maxWeight: 30,
    roleNoteZh: '磁轨折跃突入，三段弹射甩开猎手追击',
  },
  'rocket-pulse': {
    aircraftId: 'rocket-pulse',
    cargoCols: 5, cargoRows: 3, safeCols: 2, safeRows: 2, maxWeight: 40,
    roleNoteZh: '九霄高空巡航，掠地弹跳闪电撤离',
  },
  'mech-ornithopter': {
    aircraftId: 'mech-ornithopter',
    cargoCols: 5, cargoRows: 4, safeCols: 2, safeRows: 2, maxWeight: 36,
    roleNoteZh: '穿巷寻的摸金，时停护航安全入箱',
  },
};

export const CRATE_DEFS: readonly CrateDef[] = [
  {
    tier: 'common',
    nameZh: '青铜小巷空投箱',
    spritePath: '/assets/sprites/crate-common.webp',
    accentColor: '#68E4CD',
    glowColor: 'rgba(104, 228, 205, 0.35)',
    slotCountRange: [2, 3],
    rarityBonus: 0,
    searchRadius: 82,
    maxSearchAlt: 'low',
    baseScanSpeedMult: 1.0,
  },
  {
    tier: 'royal',
    nameZh: '朱红鎏金密匣',
    spritePath: '/assets/sprites/crate-royal.webp',
    accentColor: '#F5B82E',
    glowColor: 'rgba(245, 184, 46, 0.48)',
    slotCountRange: [3, 4],
    rarityBonus: 0.45,
    searchRadius: 92,
    maxSearchAlt: 'low',
    baseScanSpeedMult: 1.0,
  },
  {
    tier: 'secret',
    nameZh: '黑金绝密航空保险箱',
    spritePath: '/assets/sprites/crate-secret.webp',
    accentColor: '#FF4655',
    glowColor: 'rgba(255, 70, 85, 0.56)',
    slotCountRange: [3, 5],
    rarityBonus: 1.0,
    searchRadius: 104,
    maxSearchAlt: 'mid',
    baseScanSpeedMult: 0.95,
  },
  {
    tier: 'enclave_vault',
    nameZh: '东南孤岛绝密金库',
    spritePath: '/assets/sprites/crate-secret.webp',
    accentColor: '#FF6B4A',
    glowColor: 'rgba(255, 107, 74, 0.65)',
    slotCountRange: [4, 5],
    rarityBonus: 1.6,
    searchRadius: 125,
    maxSearchAlt: 'mid',
    baseScanSpeedMult: 0.9,
  },
];

export const CRATE_BY_TIER: Record<CrateTier, CrateDef> = {
  common: CRATE_DEFS[0],
  royal: CRATE_DEFS[1],
  secret: CRATE_DEFS[2],
  enclave_vault: CRATE_DEFS[3],
};

/** Aligned with the 5-archetype tactical AI roster (`scavenger`, `interceptor`, `gunship`, `jammer`, `ace_hunter`). */
export const AI_RIVAL_PROFILES: readonly AiRivalProfile[] = [
  {
    id: 'hutong-sparrow', callsignZh: '穿巷窜天燕', titleZh: '摸金飞贼',
    archetype: 'scavenger', aircraftId: 'swallow-kite', spritePath: '/assets/sprites/swallow-kite.webp',
    accentColor: '#4CD98A', speedMult: 1.12, aggroRange: 520, hull: 3, maxShield: 0, frontalArmor: false,
    preferredZone: 'core', preferredDistrict: 'hutong_alley', bountyHunter: false,
  },
  {
    id: 'shichahai-hawk', callsignZh: '老巷侦察蜂', titleZh: '电子干扰机',
    archetype: 'jammer', aircraftId: 'mech-ornithopter', spritePath: '/assets/sprites/mech-ornithopter.webp',
    accentColor: '#38B8FF', speedMult: 1.02, aggroRange: 700, hull: 3, maxShield: 1, frontalArmor: false,
    preferredZone: 'core', preferredDistrict: 'olympic_corridor', bountyHunter: false,
  },
  {
    id: 'nanyuan-ironclad', callsignZh: '赤焰重装炮艇', titleZh: '密库守卫',
    archetype: 'gunship', aircraftId: 'red-biplane', spritePath: '/assets/sprites/red-biplane.webp',
    accentColor: '#FF8A54', speedMult: 0.88, aggroRange: 640, hull: 6, maxShield: 2, frontalArmor: true,
    preferredZone: 'mid_ring', preferredDistrict: 'cbd_canyon', bountyHunter: false,
  },
  {
    id: 'cbd-shark', callsignZh: '摩天游隼', titleZh: '高速截击手',
    archetype: 'interceptor', aircraftId: 'pigeon-jet', spritePath: '/assets/sprites/pigeon-jet.webp',
    accentColor: '#3CE8F5', speedMult: 1.22, aggroRange: 760, hull: 4, maxShield: 1, frontalArmor: false,
    preferredZone: 'mid_ring', preferredDistrict: 'cbd_canyon', bountyHunter: true,
  },
  {
    id: 'greatwall-warden', callsignZh: '雄关重装艇', titleZh: '关口炮艇',
    archetype: 'gunship', aircraftId: 'dragonfly-heli', spritePath: '/assets/sprites/dragonfly-heli.webp',
    accentColor: '#F5B82E', speedMult: 0.92, aggroRange: 800, hull: 6, maxShield: 2, frontalArmor: true,
    preferredZone: 'outer', preferredDistrict: 'greatwall_highlands', bountyHunter: true,
  },
  {
    id: 'jiuxiao-phantom', callsignZh: '九霄夺宝鹤', titleZh: '远郊飞贼',
    archetype: 'scavenger', aircraftId: 'imperial-crane', spritePath: '/assets/sprites/imperial-crane.webp',
    accentColor: '#B86BFF', speedMult: 1.16, aggroRange: 720, hull: 3, maxShield: 1, frontalArmor: false,
    preferredZone: 'outer', preferredDistrict: 'royal_lakes', bountyHunter: false,
  },
  {
    id: 'beijing-reaper', callsignZh: '赤锋王牌', titleZh: '通缉拦截王牌',
    archetype: 'ace_hunter', aircraftId: 'pigeon-jet', spritePath: '/assets/sprites/hunter-interceptor.webp',
    accentColor: '#FF4655', speedMult: 1.28, aggroRange: 1250, hull: 7, maxShield: 3, frontalArmor: true,
    preferredZone: 'enclave', preferredDistrict: 'forbidden_citadel', bountyHunter: true,
  },
];

export const AI_RIVAL_BY_ID: Record<string, AiRivalProfile> = Object.fromEntries(
  AI_RIVAL_PROFILES.map((p) => [p.id, p])
);

export const INITIAL_EXPEDITION_JINGCHAO = 200_000;

/** Picks a random non-center Beijing infiltration pose for Mode 2 when no geolocation anchor is active. */
export function pickExpeditionSpawnPose(
  rng: () => number = Math.random
): { coord: WorldCoord; heading: number } {
  const center = MAP_CONSTANTS.START_COORD;
  const b = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  const margin = 450;
  const pool = LANDMARKS.filter((lm) => {
    if (lm.regionTier !== 'mid_ring' && lm.regionTier !== 'outer') return false;
    const { x, y } = lm.coord;
    if (x < b.minX + margin || x > b.maxX - margin || y < b.minY + margin || y > b.maxY - margin) return false;
    if (Math.hypot(x - center.x, y - center.y) < 650) return false;
    if (FORBIDDEN_SEARCHLIGHTS.some((sl) => Math.hypot(x - sl.origin.x, y - sl.origin.y) < sl.rangePx + 220)) return false;
    return EXTRACTION_POINTS.every((ep) => Math.hypot(x - ep.coord.x, y - ep.coord.y) >= 350);
  });
  const base = pool.length > 0 ? pool[Math.floor(rng() * pool.length) % pool.length].coord : { x: center.x + 900, y: center.y - 600 };
  const ang = rng() * Math.PI * 2;
  const dist = 80 + rng() * 70;
  const coord: WorldCoord = {
    x: Math.max(b.minX + margin, Math.min(b.maxX - margin, base.x + Math.cos(ang) * dist)),
    y: Math.max(b.minY + margin, Math.min(b.maxY - margin, base.y + Math.sin(ang) * dist)),
  };
  const heading = Math.atan2(center.y - coord.y, center.x - coord.x) + (rng() - 0.5) * 0.5;
  return { coord, heading };
}
