/**
 * Shared precision autopilot kinematics, calm-airspace wind/boundary handling,
 * and physically grounded turning-radius estimation across all 8 aircraft.
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import {
  ALTITUDE_TIER_VALUES,
  type AircraftId,
  type AircraftStats,
  type AltitudeTier,
  type UpgradeEffects,
  type WeatherState,
} from '../types';
import type { FlightModelStepContext } from './flightModels';
import {
  HARD_WORLD_BOUNDS,
  SOFT_WORLD_BOUNDS,
  altitudeSpeedMultiplier,
  altitudeTurnMultiplier,
  normalizeAngle,
  smoothstep,
} from './flightZones';
import type { ExternalWindForce, FlightState, FlightStepEvents } from './physics';
import type { SkillSpec } from './skills/registry';

export interface EffectiveFlightKinematics {
  cruiseSpeedPxPerSec: number;
  turnRateRadPerSec: number;
  turnRadiusPx: number;
}

const PRECISION_SOFT_MARGIN = 48;
const PRECISION_WORLD_BOUNDS = {
  minX: HARD_WORLD_BOUNDS.minX + PRECISION_SOFT_MARGIN,
  maxX: HARD_WORLD_BOUNDS.maxX - PRECISION_SOFT_MARGIN,
  minY: HARD_WORLD_BOUNDS.minY + PRECISION_SOFT_MARGIN,
  maxY: HARD_WORLD_BOUNDS.maxY - PRECISION_SOFT_MARGIN,
} as const;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Computes effective steady-state cruise airspeed at `altitude01` including altitude passives. */
export function computeEffectiveCruiseSpeed(
  stats: AircraftStats,
  altitude01: number,
  mods?: Partial<UpgradeEffects> | null,
  precisionSpeedScale = 1
): number {
  const cruiseMult = 1 + (mods?.cruiseSpeedMult ?? 0);
  const ultraW = smoothstep(0.14, 0.05, altitude01);
  const lowW = smoothstep(0.38, 0.16, altitude01);
  const highW = smoothstep(0.62, 0.92, altitude01);
  const altPassives =
    1 +
    (mods?.ultraLowSpeedMult ?? 0) * ultraW +
    (mods?.lowAltSpeedMult ?? 0) * lowW +
    (mods?.highAltSpeedMult ?? 0) * highW;
  const scale = clamp(precisionSpeedScale, 0.45, 1.0);
  return stats.cruiseSpeed * cruiseMult * altitudeSpeedMultiplier(altitude01) * altPassives * scale;
}

function computeKinematicsFromStats(
  stats: AircraftStats,
  altitude01: number,
  mods?: Partial<UpgradeEffects> | null,
  precisionSpeedScale = 1
): EffectiveFlightKinematics {
  const cruiseSpeedPxPerSec = computeEffectiveCruiseSpeed(stats, altitude01, mods, precisionSpeedScale);
  const turnRateRadPerSec = Math.max(0.5, stats.turnRate * altitudeTurnMultiplier(altitude01));
  const bankDrag = 1 - (0.02 + stats.drift * 0.16);
  const turnRadiusPx = Math.max(10, (cruiseSpeedPxPerSec * bankDrag) / turnRateRadPerSec);
  return { cruiseSpeedPxPerSec, turnRateRadPerSec, turnRadiusPx };
}

/** Estimates effective steady-state cruise speed, yaw rate, and turn radius for an aircraft & altitude. */
export function estimateEffectiveKinematics(
  aircraftId: AircraftId,
  altitude: AltitudeTier | number,
  mods?: Partial<UpgradeEffects> | null,
  precisionSpeedScale = 1
): EffectiveFlightKinematics {
  const craft = AIRCRAFT_BY_ID[aircraftId] ?? AIRCRAFT_BY_ID['swallow-kite'];
  const alt01 = typeof altitude === 'number' ? altitude : ALTITUDE_TIER_VALUES[altitude];
  const resolvedMods = mods ?? craft.handling.passiveMods;
  return computeKinematicsFromStats(craft.handling.stats, alt01, resolvedMods, precisionSpeedScale);
}

/** Estimates effective turn radius (px) for an aircraft & altitude preset or normalized altitude. */
export function estimateEffectiveTurnRadiusPx(
  aircraftId: AircraftId,
  altitude: AltitudeTier | number,
  mods?: Partial<UpgradeEffects> | null,
  precisionSpeedScale = 1
): number {
  return estimateEffectiveKinematics(aircraftId, altitude, mods, precisionSpeedScale).turnRadiusPx;
}

/** Estimates live effective kinematics from an active `FlightState`. */
export function estimateFlightKinematics(
  flight: FlightState,
  mods?: Partial<UpgradeEffects> | null,
  precisionSpeedScale = 1
): EffectiveFlightKinematics {
  const craft = AIRCRAFT_BY_ID[flight.aircraftId] ?? AIRCRAFT_BY_ID['swallow-kite'];
  const resolvedMods = mods ?? craft.handling.passiveMods;
  return computeKinematicsFromStats(flight.effectiveStats, flight.altitude01, resolvedMods, precisionSpeedScale);
}

/** Shared wind resistance and world-boundary push honoring `calmAirspace` & precision autopilot margins. */
export function computeWindAndBoundary(
  state: FlightState,
  stats: AircraftStats,
  weather: WeatherState,
  activeSkillSpec: SkillSpec | null,
  externalWind: ExternalWindForce | null | undefined,
  events: FlightStepEvents,
  step: number,
  autopilotPrecision = false
): { windVx: number; windVy: number; pushVx: number; pushVy: number } {
  const calmAir = Boolean(state.rules.calmAirspace);
  const stratoWindDamp = 1 - smoothstep(1.02, 1.24, state.altitude01);
  const windResist =
    calmAir || activeSkillSpec?.windImmune
      ? 0
      : ((1 - stats.stability * 0.68) / Math.max(0.55, stats.weight)) * stratoWindDamp;
  const windVx = (weather.windX + (externalWind?.x ?? 0)) * windResist;
  const windVy = (weather.windY + (externalWind?.y ?? 0)) * windResist;

  const bounds = autopilotPrecision && calmAir ? PRECISION_WORLD_BOUNDS : SOFT_WORLD_BOUNDS;
  let pushVx = 0;
  let pushVy = 0;
  if (state.x < bounds.minX) { pushVx = (bounds.minX - state.x) * 0.55; events.boundaryPush = true; }
  else if (state.x > bounds.maxX) { pushVx = (bounds.maxX - state.x) * 0.55; events.boundaryPush = true; }
  if (state.y < bounds.minY) { pushVy = (bounds.minY - state.y) * 0.55; events.boundaryPush = true; }
  else if (state.y > bounds.maxY) { pushVy = (bounds.maxY - state.y) * 0.55; events.boundaryPush = true; }

  if (!autopilotPrecision && events.boundaryPush && (pushVx !== 0 || pushVy !== 0)) {
    state.heading = normalizeAngle(
      state.heading + normalizeAngle(Math.atan2(pushVy, pushVx) - state.heading) * Math.min(1, step * 1.4)
    );
  }
  return { windVx, windVy, pushVx, pushVy };
}

/**
 * Deterministic, sabotage-free precision flight step used during autonomous autopilot across all 8 craft.
 * Neutralizes involuntary VTOL hover-strafe, Maglev drift-slingshot, Rocket charge-blast, and
 * Ornithopter flap bursts while honoring each aircraft's real cruise speed, turn rate, and visuals.
 */
export function stepAutopilotPrecisionFlight(ctx: FlightModelStepContext): void {
  const { state, input, stats, weather, mods, statusAgg, activeSkillSpec, corridorBonus, step, steerCmd, externalWind, events } = ctx;
  const rt = state.modelRuntime;

  // Keep bespoke model runtimes neutralized and visual indicators smooth/finite
  state.visualSlipAngle *= Math.exp(-16 * step);
  if (Math.abs(state.visualSlipAngle) < 1e-4) state.visualSlipAngle = 0;

  if (state.flightModel === 'vtol') {
    state.hoverFactor01 *= Math.exp(-10 * step);
    if (state.hoverFactor01 < 1e-3) state.hoverFactor01 = 0;
    rt.downwashPulseTimer = 0;
    state.rotorSpinRad = (state.rotorSpinRad + step * (22 + (state.boosting ? 18 : 0))) % (Math.PI * 2);
    state.mechanicCharge01 = state.boosting ? 1 : 0;
    state.mechanicStage = state.boosting ? 2 : 0;
    state.mechanicActive = state.boosting;
    state.mechanicLabelZh = '精密定航';
  } else if (state.flightModel === 'drift_slingshot') {
    rt.driftSign = 0; rt.driftHoldSec = 0; rt.driftChargeSec = 0;
    rt.slingshotTimer = 0; rt.slingshotStage = 0; rt.railLockTimer = 0;
    state.mechanicCharge01 = 0; state.mechanicStage = 0; state.mechanicActive = false;
    state.mechanicLabelZh = '精密定航';
  } else if (state.flightModel === 'pulse_ballistic') {
    rt.rocketCharging = false; rt.rocketCharge01 = 0; rt.rocketHoldSec = 0;
    rt.rocketBlastTimer = 0; rt.rocketBlastDuration = 0; rt.rocketBlastPower = 0;
    rt.prevBoostInput = false;
    state.mechanicCharge01 = 0; state.mechanicStage = 0; state.mechanicActive = false;
    state.mechanicLabelZh = '精密定航';
  } else if (state.flightModel === 'ornithopter') {
    rt.flapStrokeTimer = 0; rt.flapSurgeTimer = 0; rt.kunpengBurstTimer = 0;
    rt.flapChainCount = 0; rt.flapChainWindow = 0; rt.flapAutoCooldown = 0;
    rt.prevBoostInput = false; rt.flapCharges = 3;
    state.wingFlapPhase = 0;
    state.mechanicCharge01 = 1; state.mechanicStage = 3; state.mechanicActive = false;
    state.mechanicLabelZh = '精密定航';
  }

  // Responsive yaw & bank matching physical turnRate * altitudeTurnMultiplier
  const boostTurn =
    activeSkillSpec && activeSkillSpec.turnMult !== 1.0
      ? activeSkillSpec.turnMult
      : state.boosting
        ? 0.85
        : 1.0;
  const targetYaw = steerCmd * stats.turnRate * boostTurn * altitudeTurnMultiplier(state.altitude01) * statusAgg.turnMult;
  const precisionTurnAccel = Math.max(stats.turnAccel, 18);
  state.angularVelocity += (targetYaw - state.angularVelocity) * (1 - Math.exp(-precisionTurnAccel * step));
  state.heading = normalizeAngle(state.heading + state.angularVelocity * step);

  const yawBank = state.angularVelocity / Math.max(0.5, stats.turnRate);
  const desiredBank = clamp(yawBank * 0.78 + steerCmd * 0.34, -1, 1);
  state.bank += (desiredBank - state.bank) * (1 - Math.exp(-16 * step));
  state.bankAngle = state.bank;

  // Clean airspeed & optional precision throttle modulation for tight aerobatic turns
  const speedScale = input.precisionSpeedScale != null ? clamp(input.precisionSpeedScale, 0.45, 1.0) : 1.0;
  let targetSpeed = computeEffectiveCruiseSpeed(stats, state.altitude01, mods, speedScale);
  if (state.boosting) {
    const stratoBlend = smoothstep(0.95, 1.32, state.altitude01);
    const fullCruise = computeEffectiveCruiseSpeed(stats, state.altitude01, mods, 1.0);
    targetSpeed = Math.max(
      fullCruise * (1.44 - 0.12 * stratoBlend),
      stats.boostSpeed * (1 + mods.boostSpeedMult)
    );
  }
  if (corridorBonus > 0) targetSpeed *= 1 + corridorBonus;
  targetSpeed *= (1 - Math.abs(state.bank) * (0.02 + stats.drift * 0.16)) * statusAgg.speedMult;

  const accelRate = Math.max(stats.accel * 2.2, 240);
  state.speed += clamp(targetSpeed - state.speed, -accelRate * step, accelRate * step);

  // High-grip velocity alignment so turning arcs match physical heading without drift slide
  const gripRate = Math.max(18, activeSkillSpec?.gripRateOverride ?? 1.45 / Math.max(0.05, stats.drift));
  const gripFactor = 1 - Math.exp(-gripRate * step);
  const { windVx, windVy, pushVx, pushVy } = computeWindAndBoundary(
    state, stats, weather, activeSkillSpec, externalWind, events, step, true
  );
  state.vx += (Math.cos(state.heading) * state.speed + windVx + pushVx - state.vx) * gripFactor;
  state.vy += (Math.sin(state.heading) * state.speed + windVy + pushVy - state.vy) * gripFactor;

  const prevX = state.x;
  const prevY = state.y;
  state.x = clamp(state.x + state.vx * step, HARD_WORLD_BOUNDS.minX, HARD_WORLD_BOUNDS.maxX);
  state.y = clamp(state.y + state.vy * step, HARD_WORLD_BOUNDS.minY, HARD_WORLD_BOUNDS.maxY);
  state.distancePx += Math.hypot(state.x - prevX, state.y - prevY);
  state.speedRatio = state.speed / stats.cruiseSpeed;
  state.machFactor = state.speed / 115;
  state.gForce = Math.min(9.9, 1 + Math.abs(state.angularVelocity) * (state.speed / 65));
}

/**
 * Smooth in-place airbrake / hover-stop used in Free Flight (`allowBrake`) across all 8 craft.
 * Rapidly brings horizontal velocity to zero without wind drift while preserving continuous
 * altitude zooming (`W`/`S` or altimeter scrub) and level in-place heading pivot (`A`/`D`).
 */
export function stepAirbrakeHoverFlight(ctx: FlightModelStepContext): void {
  const { state, stats, statusAgg, step, steerCmd } = ctx;
  const rt = state.modelRuntime;

  state.boosting = false;
  state.boostElapsed = 0;
  if (state.rules.infiniteBoost) state.boost = state.boostMax;

  if (state.flightModel === 'vtol') {
    state.hoverFactor01 += (1 - state.hoverFactor01) * (1 - Math.exp(-8 * step));
    rt.downwashPulseTimer = 0;
    state.rotorSpinRad = (state.rotorSpinRad + step * 24) % (Math.PI * 2);
    state.mechanicCharge01 = state.hoverFactor01;
    state.mechanicStage = 1;
    state.mechanicActive = true;
    state.mechanicLabelZh = '刹车驻停';
  } else if (state.flightModel === 'drift_slingshot') {
    rt.driftSign = 0; rt.driftHoldSec = 0; rt.driftChargeSec = 0;
    rt.slingshotTimer = 0; rt.slingshotStage = 0; rt.railLockTimer = 0;
    state.mechanicCharge01 = 0; state.mechanicStage = 0; state.mechanicActive = false;
    state.mechanicLabelZh = '刹车驻停';
  } else if (state.flightModel === 'pulse_ballistic') {
    rt.rocketCharging = false; rt.rocketCharge01 = 0; rt.rocketHoldSec = 0;
    rt.rocketBlastTimer = 0; rt.rocketBlastDuration = 0; rt.rocketBlastPower = 0;
    rt.prevBoostInput = false;
    state.mechanicCharge01 = 0; state.mechanicStage = 0; state.mechanicActive = false;
    state.mechanicLabelZh = '刹车驻停';
  } else if (state.flightModel === 'ornithopter') {
    rt.flapStrokeTimer = 0; rt.flapSurgeTimer = 0; rt.kunpengBurstTimer = 0;
    rt.flapChainCount = 0; rt.flapChainWindow = 0; rt.flapAutoCooldown = 0;
    rt.prevBoostInput = false;
    rt.flapCharges = Math.min(3, rt.flapCharges + 1.18 * step);
    state.wingFlapPhase = 0;
    state.mechanicCharge01 = clamp(rt.flapCharges / 3, 0, 1);
    state.mechanicStage = Math.min(3, Math.floor(rt.flapCharges + 1e-6));
    state.mechanicActive = false;
    state.mechanicLabelZh = '刹车驻停';
  }

  const targetYaw = steerCmd * stats.turnRate * 0.9 * statusAgg.turnMult;
  state.angularVelocity += (targetYaw - state.angularVelocity) * (1 - Math.exp(-16 * step));
  state.heading = normalizeAngle(state.heading + state.angularVelocity * step);

  state.bank *= Math.exp(-12 * step);
  if (Math.abs(state.bank) < 1e-3) state.bank = 0;
  state.bankAngle = state.bank;
  state.visualSlipAngle *= Math.exp(-14 * step);
  if (Math.abs(state.visualSlipAngle) < 1e-4) state.visualSlipAngle = 0;

  const decay = Math.exp(-11.5 * step);
  state.vx *= decay;
  state.vy *= decay;
  const spd = Math.hypot(state.vx, state.vy);
  if (spd < 0.6) {
    state.vx = 0;
    state.vy = 0;
  }

  const prevX = state.x;
  const prevY = state.y;
  state.x = clamp(state.x + state.vx * step, HARD_WORLD_BOUNDS.minX, HARD_WORLD_BOUNDS.maxX);
  state.y = clamp(state.y + state.vy * step, HARD_WORLD_BOUNDS.minY, HARD_WORLD_BOUNDS.maxY);
  state.distancePx += Math.hypot(state.x - prevX, state.y - prevY);
  state.speed = Math.hypot(state.vx, state.vy);
  state.speedRatio = state.speed / stats.cruiseSpeed;
  state.machFactor = state.speed / 115;
  state.gForce = 1;
}
