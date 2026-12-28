/**
 * Mode 4 "云端专送" flight-weight physics coupling, altitude/weather cargo condition
 * simulation, and per-order payout/rating settlement formulas.
 */

import {
  CARGO_TRAIT_META,
  type AltitudeTier,
  type CargoTrait,
  type CourierActiveDepot,
  type CourierAlert,
  type CourierOrder,
  type CourierWaypoint,
  type WeatherPhase,
} from '../../types';
import type { ModeMarker } from '../modes/types';
import type { FlightState } from '../physics';
import { STATUS_EFFECT_IDS, addStatusEffect, hasStatusEffect } from '../statusEffects';

export interface CargoLoadPenalties {
  loadRatio: number;
  speedDelta: number;
  turnDelta: number;
  climbDelta: number;
  boostDrainDelta: number;
  heavyDiveSpeedBonus: number;
}

export interface OrderConditionStepInput {
  order: CourierOrder;
  dt: number;
  altitudeTier: AltitudeTier;
  weatherPhase: WeatherPhase;
  inThermal: boolean;
  skimmingWater: boolean;
  gForce: number;
  strongCrosswind: boolean;
  powerDiveImpact: boolean;
  hullHit: boolean;
  aircraftId: string;
  slotCoverage01: number;
  rigThermoMult: number;
  rigFragileMult: number;
  freezeThermalAndSla: boolean;
  fragileImmune: boolean;
  hotFurnaceRate?: number;
}

export interface OrderSettlementResult {
  payout: number;
  ratingDelta: number;
  conditionMult: number;
  onTimeMult: number;
  chainMult: number;
  onTime: boolean;
  perfectCondition: boolean;
}

const HOT_ALT_MULT: Record<AltitudeTier, number> = {
  ultra_low: 0.6,
  low: 0.75,
  mid: 1.0,
  high: 2.2,
  stratosphere: 3.2,
};

const COLD_ALT_MULT: Record<AltitudeTier, number> = {
  ultra_low: 1.8,
  low: 1.45,
  mid: 1.0,
  high: 0.45,
  stratosphere: 0,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeLoadPhysicsPenalties(
  carriedWeightKg: number,
  maxWeightKg: number,
  dragMitigation: number
): CargoLoadPenalties {
  const safeMax = Math.max(1, maxWeightKg);
  const loadRatio = clamp(Math.max(0, carriedWeightKg) / safeMax, 0, 1.35);
  const mit = clamp(1 - Math.max(0, dragMitigation), 0.1, 1);
  const heavyDiveSpeedBonus = loadRatio >= 0.5 ? 0.12 : 0;

  if (loadRatio <= 0.4) {
    return {
      loadRatio,
      speedDelta: 0,
      turnDelta: 0,
      climbDelta: 0,
      boostDrainDelta: 0,
      heavyDiveSpeedBonus: 0,
    };
  }

  if (loadRatio <= 1.0) {
    const t = (loadRatio - 0.4) / 0.6;
    return {
      loadRatio,
      speedDelta: -0.16 * t * mit,
      turnDelta: -0.22 * t * mit,
      climbDelta: -0.34 * t * mit,
      boostDrainDelta: 0.35 * t * mit,
      heavyDiveSpeedBonus,
    };
  }

  const over = clamp((loadRatio - 1.0) / 0.25, 0, 1);
  return {
    loadRatio,
    speedDelta: (-0.16 - 0.1 * over) * mit,
    turnDelta: (-0.22 - 0.12 * over) * mit,
    climbDelta: (-0.34 - 0.18 * over) * mit,
    boostDrainDelta: (0.35 + 0.25 * over) * mit,
    heavyDiveSpeedBonus,
  };
}

export function applyCargoLoadStatusEffects(
  flight: FlightState,
  penalties: CargoLoadPenalties
): void {
  const dur = 0.22;
  if (penalties.speedDelta < -0.002) {
    addStatusEffect(flight.activeEffects, {
      id: 'courier_load_speed',
      kind: 'speed_mult',
      polarity: 'negative',
      magnitude: penalties.speedDelta,
      durationSec: dur,
    });
  }
  if (penalties.turnDelta < -0.002) {
    addStatusEffect(flight.activeEffects, {
      id: 'courier_load_turn',
      kind: 'turn_mult',
      polarity: 'negative',
      magnitude: penalties.turnDelta,
      durationSec: dur,
    });
  }
  if (penalties.climbDelta < -0.002) {
    addStatusEffect(flight.activeEffects, {
      id: 'courier_load_climb',
      kind: 'climb_mult',
      polarity: 'negative',
      magnitude: penalties.climbDelta,
      durationSec: dur,
    });
  }
  if (penalties.boostDrainDelta > 0.002) {
    addStatusEffect(flight.activeEffects, {
      id: 'courier_load_drain',
      kind: 'boost_drain_mult',
      polarity: 'negative',
      magnitude: penalties.boostDrainDelta,
      durationSec: dur,
    });
  }
  if (
    penalties.heavyDiveSpeedBonus > 0 &&
    hasStatusEffect(flight.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE)
  ) {
    addStatusEffect(flight.activeEffects, {
      id: 'courier_heavy_dive',
      kind: 'speed_mult',
      polarity: 'positive',
      magnitude: penalties.heavyDiveSpeedBonus,
      durationSec: dur,
    });
  }
}

export function getSlotProtectionMult(trait: CargoTrait, coverage01: number): number {
  if (trait === 'hot' || trait === 'cold') {
    if (coverage01 >= 0.99) return 0.42;
    if (coverage01 >= 0.5) return 0.68;
    return 1.0;
  }
  if (trait === 'fragile') {
    if (coverage01 >= 0.99) return 0.45;
    if (coverage01 >= 0.5) return 0.7;
    return 1.0;
  }
  return 1.0;
}

/** Advances an in-transit parcel's `condition01` in [0, 1] according to altitude, weather, G-force & slot protection. */
export function stepOrderCondition(p: OrderConditionStepInput): number {
  const { order, dt } = p;
  if (order.status !== 'picked_up' || dt <= 0) return order.condition01;
  let cond = order.condition01;
  const slotMult = getSlotProtectionMult(order.trait, p.slotCoverage01);

  if (order.trait === 'hot') {
    if ((p.hotFurnaceRate ?? 0) > 0) {
      cond += (p.hotFurnaceRate ?? 0) * dt;
    } else if (p.inThermal) {
      cond += 0.06 * dt;
    } else if (!p.freezeThermalAndSla) {
      const altMult = HOT_ALT_MULT[p.altitudeTier];
      const weatherMult = p.weatherPhase === 'snow' ? 1.45 : p.weatherPhase === 'storm' ? 1.25 : 1.0;
      const decay = 0.0155 * altMult * weatherMult * slotMult * p.rigThermoMult;
      cond -= decay * dt;
    }
  } else if (order.trait === 'cold') {
    let recovered = false;
    if (p.altitudeTier === 'stratosphere') {
      cond += 0.05 * dt;
      recovered = true;
    }
    if (p.weatherPhase === 'snow') {
      cond += 0.03 * dt;
      recovered = true;
    }
    if (p.skimmingWater) {
      cond += 0.04 * dt;
      recovered = true;
    }
    if (!recovered && !p.freezeThermalAndSla) {
      const altMult = COLD_ALT_MULT[p.altitudeTier];
      const weatherMult = p.weatherPhase === 'noon' || p.weatherPhase === 'dawn' ? 1.25 : 1.0;
      const decay = 0.015 * altMult * weatherMult * slotMult * p.rigThermoMult;
      cond -= decay * dt;
    }
  } else if (order.trait === 'fragile') {
    if (!p.fragileImmune) {
      const biplaneMult = p.aircraftId === 'red-biplane' ? 0.7 : 1.0;
      const shockMult = slotMult * p.rigFragileMult * biplaneMult;
      if (p.gForce > 2.6) {
        cond -= 0.065 * (p.gForce - 2.6) * shockMult * dt;
      }
      if (p.weatherPhase === 'storm' || p.strongCrosswind) {
        cond -= 0.08 * shockMult * dt;
      }
      if (p.powerDiveImpact) {
        cond -= 0.28 * shockMult;
      }
      if (p.hullHit) {
        cond -= 0.32 * shockMult;
      }
    }
  } else if (order.trait === 'heavy') {
    if (p.hullHit) {
      cond -= 0.15;
    }
  }

  order.condition01 = clamp(cond, 0, 1);
  return order.condition01;
}

export function computeOrderPayout(
  order: Pick<CourierOrder, 'baseFee' | 'surgeMult' | 'condition01' | 'slaRemainingSec' | 'slaTotalSec' | 'trait'>,
  chainCount: number,
  chainBonusCap = 0.45
): OrderSettlementResult {
  let conditionMult = 0.5;
  let ratingDelta = -0.35;
  const perfectCondition = order.condition01 >= 0.9;
  if (order.condition01 >= 0.9) {
    conditionMult = 1.35;
    ratingDelta = 0.15;
  } else if (order.condition01 >= 0.7) {
    conditionMult = 1.1;
    ratingDelta = 0.05;
  } else if (order.condition01 >= 0.4) {
    conditionMult = 0.85;
    ratingDelta = -0.1;
  }

  const slaRatio = order.slaTotalSec > 0 ? order.slaRemainingSec / order.slaTotalSec : 0;
  const onTime = order.slaRemainingSec >= 0;
  let onTimeMult = 1.0;
  if (slaRatio > 0.35) {
    onTimeMult = order.trait === 'urgent' ? 1.5 : 1.25;
  } else if (!onTime) {
    onTimeMult = 0.6;
    ratingDelta -= 0.45;
  }

  const chainMult = 1 + Math.min(chainBonusCap, Math.max(0, chainCount) * 0.1);
  const payout = Math.max(0, Math.round(order.baseFee * order.surgeMult * conditionMult * onTimeMult * chainMult));

  return {
    payout,
    ratingDelta: Math.round(ratingDelta * 100) / 100,
    conditionMult,
    onTimeMult,
    chainMult,
    onTime,
    perfectCondition,
  };
}

export interface AircraftSynergyState {
  instantCapture: boolean;
  captureRadiusMult: number;
  fragileImmune: boolean;
  freezeThermalAndSla: boolean;
  ignoreLoadPenalty: boolean;
  hotFurnaceRate: number;
  instantRestoreHotCold: number;
  instantRestoreFragile: number;
  activeNameZh: string | null;
}

const NEUTRAL_SYNERGY: AircraftSynergyState = {
  instantCapture: false,
  captureRadiusMult: 1.0,
  fragileImmune: false,
  freezeThermalAndSla: false,
  ignoreLoadPenalty: false,
  hotFurnaceRate: 0,
  instantRestoreHotCold: 0,
  instantRestoreFragile: 0,
  activeNameZh: null,
};

export function resolveAircraftSynergy(aircraftId: string, skillActive: boolean): AircraftSynergyState {
  if (!skillActive) return { ...NEUTRAL_SYNERGY };
  switch (aircraftId) {
    case 'swallow-kite':
      return { ...NEUTRAL_SYNERGY, instantCapture: true, captureRadiusMult: 1.8, activeNameZh: '旋风速取' };
    case 'red-biplane':
      return { ...NEUTRAL_SYNERGY, fragileImmune: true, activeNameZh: '铁翼护货' };
    case 'pigeon-jet':
      return { ...NEUTRAL_SYNERGY, freezeThermalAndSla: true, activeNameZh: '音爆冻结' };
    case 'imperial-crane':
      return {
        ...NEUTRAL_SYNERGY,
        instantRestoreHotCold: 0.18,
        instantRestoreFragile: 0.08,
        activeNameZh: '灵域稳态',
      };
    case 'dragonfly-heli':
      return {
        ...NEUTRAL_SYNERGY,
        instantCapture: true,
        captureRadiusMult: 1.6,
        fragileImmune: true,
        activeNameZh: '旋翼稳吊',
      };
    case 'maglev-dart':
      return {
        ...NEUTRAL_SYNERGY,
        ignoreLoadPenalty: true,
        freezeThermalAndSla: true,
        fragileImmune: true,
        activeNameZh: '磁轨无阻',
      };
    case 'rocket-pulse':
      return {
        ...NEUTRAL_SYNERGY,
        ignoreLoadPenalty: true,
        hotFurnaceRate: 0.12,
        activeNameZh: '炎龙免载',
      };
    case 'mech-ornithopter':
      return {
        ...NEUTRAL_SYNERGY,
        freezeThermalAndSla: true,
        fragileImmune: true,
        instantRestoreHotCold: 0.12,
        instantRestoreFragile: 0.12,
        activeNameZh: '墨影护箱',
      };
    default:
      return { ...NEUTRAL_SYNERGY };
  }
}

/** Applies instant parcel condition recovery on skill activation (e.g. Imperial Crane, Mohist Ornithopter). */
export function applySkillConditionRestore(
  orders: readonly CourierOrder[],
  syn: AircraftSynergyState
): number {
  if (syn.instantRestoreHotCold <= 0 && syn.instantRestoreFragile <= 0) return 0;
  let restored = 0;
  for (const ord of orders) {
    if (ord.status !== 'picked_up') continue;
    if ((ord.trait === 'hot' || ord.trait === 'cold') && syn.instantRestoreHotCold > 0) {
      ord.condition01 = Math.min(1, ord.condition01 + syn.instantRestoreHotCold);
      restored++;
    } else if (ord.trait === 'fragile' && syn.instantRestoreFragile > 0) {
      ord.condition01 = Math.min(1, ord.condition01 + syn.instantRestoreFragile);
      restored++;
    }
  }
  return restored;
}

export function buildCourierAlerts(activeOrders: readonly CourierOrder[]): CourierAlert[] {
  const alerts: CourierAlert[] = [];
  for (const ord of activeOrders) {
    if (ord.status === 'picked_up' && (ord.condition01 < 0.3 || ord.slaRemainingSec < 12)) {
      alerts.push({
        orderId: ord.id,
        cargoNameZh: ord.cargoNameZh,
        trait: ord.trait,
        hintZh: CARGO_TRAIT_META[ord.trait].alertHintZh,
        condition01: Math.round(ord.condition01 * 100) / 100,
        slaRemainingSec: Math.round(ord.slaRemainingSec * 10) / 10,
      });
    }
  }
  return alerts;
}

export function buildCourierMarkers(
  waypoints: readonly CourierWaypoint[],
  depots: readonly CourierActiveDepot[],
  pickupRadius: number,
  dropoffRadius: number
): ModeMarker[] {
  const markers: ModeMarker[] = waypoints.map((wp, i) => {
    const isPickup = wp.kind === 'pickup';
    return {
      id: wp.id,
      landmarkId: wp.landmarkId,
      coord: wp.coord,
      radius: isPickup ? pickupRadius : dropoffRadius,
      nameZh: `${isPickup ? '取' : '送'}·${wp.nameZh}`,
      nameEn: wp.nameZh,
      visual: isPickup ? 'courier_pickup' : 'courier_dropoff',
      isPrimary: i === 0,
      color: isPickup ? '#F5B82E' : '#4CD98A',
      compassTier: wp.urgent ? 'imperial' : i === 0 ? 'express' : 'hop',
      condition: 'low_pass',
      radarKind: isPickup ? 'courier_pickup' : 'courier_dropoff',
      label: `${i + 1}`,
      badgeText: isPickup ? '取件' : '交付',
      urgent: wp.urgent,
    };
  });
  for (const d of depots) {
    markers.push({
      id: d.id,
      landmarkId: d.landmarkId,
      coord: d.coord,
      radius: d.radius,
      nameZh: d.nameZh,
      nameEn: d.nameZh,
      visual: 'courier_depot',
      isPrimary: false,
      color: d.isReady ? '#38C8FF' : '#7B98A6',
      compassTier: 'hop',
      condition: 'low_pass',
      radarKind: 'courier_depot',
      label: '补',
      badgeText: d.isReady ? '补给' : '冷却',
    });
  }
  return markers;
}
