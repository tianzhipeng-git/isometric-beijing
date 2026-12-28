/**
 * Mode 4 "京城专送" (`courier`) TypeScript contracts.
 * Covers cargo traits, compartmentalized 2D delivery pack, aircraft courier specs,
 * shifts, persistent rig upgrades, dynamic orders, route waypoints, depots & HUD state.
 */

import type { WeatherPhase, WorldCoord } from './core';
import type { AircraftId } from './progression';
import type { RegionTier } from './world';

export type CargoTrait = 'hot' | 'cold' | 'fragile' | 'heavy' | 'urgent';

export type CargoSlotKind = 'standard' | 'insulated' | 'padded';

export type CourierShiftId = 'morning_core' | 'noon_ring' | 'storm_greater';

export type CourierRigId =
  | 'cargo_expander'
  | 'thermo_liner'
  | 'gyro_cradle'
  | 'heavy_thruster'
  | 'smart_dispatch'
  | 'quick_winch';

export interface CargoTraitMeta {
  id: CargoTrait;
  labelZh: string;
  color: string;
  glowColor: string;
  badgeBg: string;
  preferredSlot: CargoSlotKind;
  alertHintZh: string;
}

export const CARGO_TRAIT_ORDER: readonly CargoTrait[] = [
  'hot',
  'cold',
  'fragile',
  'heavy',
  'urgent',
] as const;

export const CARGO_TRAIT_META: Record<CargoTrait, CargoTraitMeta> = {
  hot: {
    id: 'hot',
    labelZh: '热食',
    color: '#FF7A38',
    glowColor: 'rgba(255, 122, 56, 0.45)',
    badgeBg: 'rgba(255, 122, 56, 0.22)',
    preferredSlot: 'insulated',
    alertHintZh: '↓低空保温',
  },
  cold: {
    id: 'cold',
    labelZh: '冷链',
    color: '#38C8FF',
    glowColor: 'rgba(56, 200, 255, 0.45)',
    badgeBg: 'rgba(56, 200, 255, 0.22)',
    preferredSlot: 'insulated',
    alertHintZh: '↑高空保冷',
  },
  fragile: {
    id: 'fragile',
    labelZh: '易碎',
    color: '#C985FF',
    glowColor: 'rgba(201, 133, 255, 0.45)',
    badgeBg: 'rgba(201, 133, 255, 0.22)',
    preferredSlot: 'padded',
    alertHintZh: '稳飞防震',
  },
  heavy: {
    id: 'heavy',
    labelZh: '重件',
    color: '#F5B82E',
    glowColor: 'rgba(245, 184, 46, 0.42)',
    badgeBg: 'rgba(245, 184, 46, 0.22)',
    preferredSlot: 'standard',
    alertHintZh: '借风省能',
  },
  urgent: {
    id: 'urgent',
    labelZh: '加急',
    color: '#FF4655',
    glowColor: 'rgba(255, 70, 85, 0.50)',
    badgeBg: 'rgba(255, 70, 85, 0.24)',
    preferredSlot: 'standard',
    alertHintZh: '加急冲刺',
  },
};

export interface CargoSlotMeta {
  id: CargoSlotKind;
  labelZh: string;
  shortZh: string;
  color: string;
  borderColor: string;
  bgColor: string;
  effectZh: string;
}

export const CARGO_SLOT_META: Record<CargoSlotKind, CargoSlotMeta> = {
  standard: {
    id: 'standard',
    labelZh: '通用格',
    shortZh: '通',
    color: '#9FB8C4',
    borderColor: 'rgba(159, 184, 196, 0.34)',
    bgColor: 'rgba(15, 27, 36, 0.56)',
    effectZh: '适配全品类货物',
  },
  insulated: {
    id: 'insulated',
    labelZh: '保温格',
    shortZh: '温',
    color: '#FF9A4A',
    borderColor: 'rgba(255, 154, 74, 0.62)',
    bgColor: 'rgba(255, 122, 56, 0.14)',
    effectZh: '热冷温控衰减 -58%',
  },
  padded: {
    id: 'padded',
    labelZh: '防震格',
    shortZh: '震',
    color: '#C985FF',
    borderColor: 'rgba(201, 133, 255, 0.62)',
    bgColor: 'rgba(184, 107, 255, 0.14)',
    effectZh: '易碎过载与湍流冲击 -55%',
  },
};

export interface CourierRankMeta {
  level: number;
  titleZh: string;
  minCompletedShifts: number;
  minTotalDelivered: number;
  maxLoadoutSlots: number;
  color: string;
}

export const COURIER_RANK_META: readonly CourierRankMeta[] = [
  { level: 1, titleZh: '见习飞手', minCompletedShifts: 0, minTotalDelivered: 0, maxLoadoutSlots: 2, color: '#9FB8C4' },
  { level: 2, titleZh: '城区专送', minCompletedShifts: 1, minTotalDelivered: 5, maxLoadoutSlots: 3, color: '#38C8FF' },
  { level: 3, titleZh: '环线调度', minCompletedShifts: 3, minTotalDelivered: 18, maxLoadoutSlots: 3, color: '#68E4CD' },
  { level: 4, titleZh: '云端王牌', minCompletedShifts: 6, minTotalDelivered: 40, maxLoadoutSlots: 3, color: '#C985FF' },
  { level: 5, titleZh: '首席空运官', minCompletedShifts: 10, minTotalDelivered: 75, maxLoadoutSlots: 3, color: '#F5B82E' },
] as const;

export interface CourierCargoDef {
  id: string;
  nameZh: string;
  trait: CargoTrait;
  gridW: 1 | 2 | 3;
  gridH: 1 | 2 | 3;
  weightKg: number;
  baseFee: number;
  slaSec: number;
  /** Icon key resolved via `getCourierIconUrl(iconId)`. */
  iconId: string;
  pickupLandmarks: readonly string[];
}

export interface AircraftCourierSpec {
  aircraftId: AircraftId;
  roleZh: string;
  cols: number;
  rows: number;
  insulatedSlots: number;
  paddedSlots: number;
  maxWeightKg: number;
  skillSynergyNameZh: string;
  skillSynergyDescZh: string;
}

export interface CourierShiftDef {
  id: CourierShiftId;
  nameZh: string;
  badgeZh: string;
  durationSec: number;
  targetOrders: number;
  targetEarnings: number;
  baseSurge: number;
  rushSurge: number;
  rushStartSec: number;
  allowedTiers: readonly RegionTier[];
  /** Extra outer landmark IDs included even when `outer` is not in `allowedTiers`. */
  extraLandmarkIds?: readonly string[];
  weatherSequence: readonly WeatherPhase[];
  unlockHintZh: string;
  accentColor: string;
}

export interface CourierRigLevelEffect {
  colsAdd?: number;
  rowsAdd?: number;
  maxWeightAdd?: number;
  insulatedConvert?: number;
  paddedConvert?: number;
  thermoDecayMult?: number;
  fragileShockMult?: number;
  dragMitigation?: number;
  extraMaxOrders?: number;
  chainBonusCap?: number;
  captureRadiusMult?: number;
  captureSpeedMult?: number;
  depotCooldownMult?: number;
}

export interface CourierRigDef {
  id: CourierRigId;
  nameZh: string;
  /** Icon key resolved via `getCourierIconUrl(iconId)` -> `/assets/icons/courier/rig-<id>.webp`. */
  iconId: string;
  accentColor: string;
  costs: readonly [number, number, number];
  descByLevel: readonly [string, string, string];
  effectsByLevel: readonly [CourierRigLevelEffect, CourierRigLevelEffect, CourierRigLevelEffect];
}

export interface CourierDepotDef {
  id: string;
  nameZh: string;
  landmarkId: string;
  coord: WorldCoord;
  radius: number;
  hoverSec: number;
  outerOnly: boolean;
}

// ---------------------------------------------------------------------------
// Persistent Career & Pre-Shift Loadout Contracts
// ---------------------------------------------------------------------------

export interface CourierLoadoutConfig {
  shiftId: CourierShiftId;
  equippedRigs: CourierRigId[];
}

export interface CourierProfile {
  version: number;
  /** Persistent courier currency balance (¥). */
  courierFunds: number;
  /** Career rank 1..5. */
  rankLevel: number;
  /** Rolling career rating 1.0..5.0★. */
  careerRating: number;
  completedShifts: number;
  totalDelivered: number;
  totalEarnings: number;
  bestShiftEarnings: number;
  unlockedShiftIds: CourierShiftId[];
  rigLevels: Record<CourierRigId, number>;
  lastShiftId: CourierShiftId;
  lastEquippedRigs: CourierRigId[];
}

// ---------------------------------------------------------------------------
// Runtime Simulation & HUD / Renderer Contracts
// ---------------------------------------------------------------------------

export type CourierOrderStatus =
  | 'available'
  | 'accepted'
  | 'picked_up'
  | 'delivered'
  | 'expired'
  | 'abandoned';

export interface CourierOrder {
  id: string;
  cargoId: string;
  cargoNameZh: string;
  trait: CargoTrait;
  iconId: string;
  gridW: 1 | 2 | 3;
  gridH: 1 | 2 | 3;
  weightKg: number;
  pickupLandmarkId: string;
  pickupNameZh: string;
  pickupCoord: WorldCoord;
  dropoffLandmarkId: string;
  dropoffNameZh: string;
  dropoffCoord: WorldCoord;
  distanceKm: number;
  baseFee: number;
  surgeMult: number;
  estimatedPayout: number;
  slaTotalSec: number;
  slaRemainingSec: number;
  offerExpiresSec: number;
  status: CourierOrderStatus;
  /** 0..1 cargo freshness/temperature/integrity condition. */
  condition01: number;
  /** 0..1 corridor & heading alignment score. */
  corridorScore: number;
  corridorNameZh: string | null;
  isRecommended: boolean;
  warned: boolean;
}

export interface CargoPackCell {
  col: number;
  row: number;
  kind: CargoSlotKind;
  orderId: string | null;
}

export interface PlacedParcel {
  orderId: string;
  cargoId: string;
  cargoNameZh: string;
  trait: CargoTrait;
  iconId: string;
  col: number;
  row: number;
  width: number;
  height: number;
  rotated: boolean;
  weightKg: number;
  condition01: number;
  slaRemainingSec: number;
  slaTotalSec: number;
  slotCoverage01: number;
  slotProtectionActive: boolean;
  alertHintZh: string | null;
}

export interface CargoPackSummary {
  cols: number;
  rows: number;
  totalCells: number;
  usedCells: number;
  cells: readonly CargoPackCell[];
  parcels: readonly PlacedParcel[];
  carriedWeightKg: number;
  maxWeightKg: number;
  hardMaxWeightKg: number;
  loadRatio: number;
  isHeavy: boolean;
  isOverloaded: boolean;
  speedPenaltyPct: number;
  climbPenaltyPct: number;
}

export type CourierWaypointKind = 'pickup' | 'dropoff';

export interface CourierWaypoint {
  id: string;
  orderId: string;
  kind: CourierWaypointKind;
  landmarkId: string;
  nameZh: string;
  coord: WorldCoord;
  trait: CargoTrait;
  cargoNameZh: string;
  iconId: string;
  distanceKm: number;
  slaRemainingSec: number;
  urgent: boolean;
}

export interface CourierActiveDepot {
  id: string;
  nameZh: string;
  landmarkId: string;
  coord: WorldCoord;
  radius: number;
  cooldownRemainingSec: number;
  cooldownMaxSec: number;
  isReady: boolean;
  hoverProgress01: number;
}

export interface CourierActiveCapture {
  kind: 'pickup' | 'dropoff' | 'depot';
  targetId: string;
  nameZh: string;
  progress01: number;
  blockedReason: string | null;
}

export interface CourierAlert {
  orderId: string;
  cargoNameZh: string;
  trait: CargoTrait;
  hintZh: string;
  condition01: number;
  slaRemainingSec: number;
}

export interface CourierDeliveryToast {
  orderId: string;
  cargoNameZh: string;
  payout: number;
  ratingDelta: number;
  onTime: boolean;
  perfectCondition: boolean;
  chainCount: number;
  atSec: number;
}

export interface CourierShiftSettlement {
  shiftId: CourierShiftId;
  shiftNameZh: string;
  passed: boolean;
  reason: 'shift_complete' | 'clock_expired' | 'hull_destroyed' | 'manual_finish';
  deliveredCount: number;
  targetOrders: number;
  failedOrAbandonedCount: number;
  onTimeCount: number;
  perfectConditionCount: number;
  maxChain: number;
  orderEarnings: number;
  starBonus: number;
  penaltyFactor: number;
  totalPayout: number;
  /** Equipment repair fee charged only when hull is destroyed with equipped rigs. */
  repairCost: number;
  /** Net change applied to courierFunds (`totalPayout - repairCost`). */
  netFundsDelta: number;
  equippedRigs: CourierRigId[];
  finalRating: number;
  ratingDelta: number;
  previousRankLevel: number;
  newRankLevel: number;
  newlyUnlockedShiftIds: CourierShiftId[];
}

export interface CourierHudState {
  shiftId: CourierShiftId;
  shiftNameZh: string;
  shiftBadgeZh: string;
  equippedRigs: readonly CourierRigId[];
  surgeMult: number;
  rushActive: boolean;
  rushStartsInSec: number;
  deliveredCount: number;
  targetOrders: number;
  targetEarnings: number;
  earnings: number;
  shiftRating: number;
  chainCount: number;
  maxChain: number;
  maxConcurrentOrders: number;
  activeOrderCount: number;
  drawerOpen: boolean;
  pack: CargoPackSummary;
  availableOrders: readonly CourierOrder[];
  activeOrders: readonly CourierOrder[];
  recommendedOrder: CourierOrder | null;
  waypoints: readonly CourierWaypoint[];
  /** Ordered polyline coordinates [playerCoord, ...waypointCoords] for world route & radar rendering. */
  routePreviewCoords: readonly WorldCoord[];
  depots: readonly CourierActiveDepot[];
  activeCapture: CourierActiveCapture | null;
  activeAlerts: readonly CourierAlert[];
  lastDelivery: CourierDeliveryToast | null;
  feedbackNotice: string | null;
  skillSynergyActiveNameZh: string | null;
  settlement: CourierShiftSettlement | null;
}
