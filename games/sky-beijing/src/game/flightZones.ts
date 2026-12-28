/**
 * Spatial geometry queries, silky continuous vertical velocity kinematics,
 * unlocked altitude rules, and full Greater Beijing world bounds.
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import {
  THERMAL_ZONES,
  WATER_ZONES,
  WIND_CORRIDORS,
  findWaterZoneAt,
  pointInWaterZone,
} from '../data/landmarks';
import {
  ALTITUDE_TIER_META,
  ALTITUDE_TIER_ORDER,
  ALTITUDE_TIER_VALUES,
  MAP_CONSTANTS,
  type AircraftId,
  type AltitudeTier,
  type ThermalZone,
  type UnlockedAltitudeRange,
  type UpgradeEffects,
  type WaterZone,
  type WindCorridor,
} from '../types';
import type { FlightInput, FlightState, FlightStepEvents } from './physics';
import { STATUS_EFFECT_IDS, addStatusEffect } from './statusEffects';

export const TIER_ORDER: readonly AltitudeTier[] = ALTITUDE_TIER_ORDER;

/** Full unlocked Greater Beijing playable soft bounds (all 16 districts + both SE enclaves). */
export const SOFT_WORLD_BOUNDS = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
export const HARD_WORLD_BOUNDS = MAP_CONSTANTS.HARD_WORLD_BOUNDS;

const ALT_KNOTS: readonly number[] = [
  ALTITUDE_TIER_VALUES.ultra_low,
  ALTITUDE_TIER_VALUES.low,
  ALTITUDE_TIER_VALUES.mid,
  ALTITUDE_TIER_VALUES.high,
  ALTITUDE_TIER_VALUES.stratosphere,
];

const ALT_METER_VALS: readonly number[] = [35, 180, 850, 3200, 12000];
const ALT_LOG_METERS: readonly number[] = ALT_METER_VALS.map((m) => Math.log(m));

const ALT_SPEED_VALS: readonly number[] = [
  ALTITUDE_TIER_META.ultra_low.speedMult,
  ALTITUDE_TIER_META.low.speedMult,
  ALTITUDE_TIER_META.mid.speedMult,
  ALTITUDE_TIER_META.high.speedMult,
  ALTITUDE_TIER_META.stratosphere.speedMult,
];

const ALT_TURN_VALS: readonly number[] = [1.15, 1.08, 1.0, 0.9, 0.82];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** Smooth C1 Hermite transition from 0 (at edge0) to 1 (at edge1). */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (Math.abs(edge1 - edge0) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** C1-smooth Fritsch-Carlson monotone cubic interpolation across sorted knots. */
function evalMonotoneCubic(xs: readonly number[], ys: readonly number[], x: number): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];

  const hs = new Array<number>(n - 1);
  const ds = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i++) {
    hs[i] = xs[i + 1] - xs[i];
    ds[i] = (ys[i + 1] - ys[i]) / hs[i];
  }
  const ms = new Array<number>(n).fill(0);
  ms[0] = ds[0];
  ms[n - 1] = ds[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (ds[i - 1] * ds[i] > 0) {
      const w1 = 2 * hs[i] + hs[i - 1];
      const w2 = hs[i] + 2 * hs[i - 1];
      ms[i] = (w1 + w2) / (w1 / ds[i - 1] + w2 / ds[i]);
    }
  }

  let seg = 0;
  while (seg < n - 2 && x > xs[seg + 1]) seg++;
  const h = hs[seg];
  const t = (x - xs[seg]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * ys[seg] +
    (t3 - 2 * t2 + t) * h * ms[seg] +
    (-2 * t3 + 3 * t2) * ys[seg + 1] +
    (t3 - t2) * h * ms[seg + 1]
  );
}

export function normalizeAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function speedToKmh(speedPxPerSec: number): number {
  return Math.round(speedPxPerSec * 4.8);
}

/** Computes the player's currently unlocked altitude range from craft traits, relics, or Free Flight. */
export function getUnlockedAltitudeRange(
  aircraftId: AircraftId,
  mods: Partial<UpgradeEffects> = {},
  freeFlight = false
): UnlockedAltitudeRange {
  const craft = AIRCRAFT_BY_ID[aircraftId];
  const canUltraLow = Boolean(freeFlight || craft?.handling.innateUltraLow || mods.unlockUltraLow);
  const canStratosphere = Boolean(freeFlight || craft?.handling.innateStratosphere || mods.unlockStratosphere);
  return {
    minTier: canUltraLow ? 'ultra_low' : 'low',
    maxTier: canStratosphere ? 'stratosphere' : 'high',
    canUltraLow,
    canStratosphere,
  };
}

/** Continuous unlocked [minAlt, maxAlt] normAlt bounds for smooth continuous W/S flight. */
export function getUnlockedAltitudeBounds(
  range: UnlockedAltitudeRange
): { minAlt: number; maxAlt: number } {
  return {
    minAlt: ALTITUDE_TIER_VALUES[range.minTier],
    maxAlt: ALTITUDE_TIER_VALUES[range.maxTier],
  };
}

export function clampAltitudeTier(
  tier: AltitudeTier,
  range: UnlockedAltitudeRange
): AltitudeTier {
  const minIdx = TIER_ORDER.indexOf(range.minTier);
  const maxIdx = TIER_ORDER.indexOf(range.maxTier);
  const idx = TIER_ORDER.indexOf(tier);
  return TIER_ORDER[Math.max(minIdx, Math.min(maxIdx, idx))];
}

/** Dynamically derives the current atmospheric band label from continuous `altitude01`. */
export function altitudeToTier(
  altitude01: number,
  range?: UnlockedAltitudeRange
): AltitudeTier {
  let tier: AltitudeTier;
  if (altitude01 < 0.095) tier = 'ultra_low';
  else if (altitude01 < 0.325) tier = 'low';
  else if (altitude01 < 0.71) tier = 'mid';
  else if (altitude01 < 1.135) tier = 'high';
  else tier = 'stratosphere';
  return range ? clampAltitudeTier(tier, range) : tier;
}

/** Smooth C1-continuous conversion from `altitude01` (0.04..1.35) to Beijing airspace meters (35m..12000m). */
export function altitudeToMeters(altitude01: number): number {
  return Math.max(20, Math.round(Math.exp(evalMonotoneCubic(ALT_KNOTS, ALT_LOG_METERS, altitude01))));
}

/** Smooth continuous cruise speed multiplier across `altitude01` (zero discrete steps). */
export function altitudeSpeedMultiplier(altitude01: number): number {
  return evalMonotoneCubic(ALT_KNOTS, ALT_SPEED_VALS, altitude01);
}

/** Smooth continuous turn-rate multiplier across `altitude01` (zero discrete steps). */
export function altitudeTurnMultiplier(altitude01: number): number {
  return evalMonotoneCubic(ALT_KNOTS, ALT_TURN_VALS, altitude01);
}

export function stepAltitudeTier(
  current: AltitudeTier,
  delta: -1 | 1,
  range?: UnlockedAltitudeRange
): AltitudeTier {
  const minIdx = range ? TIER_ORDER.indexOf(range.minTier) : 0;
  const maxIdx = range ? TIER_ORDER.indexOf(range.maxTier) : TIER_ORDER.length - 1;
  const idx = TIER_ORDER.indexOf(current);
  return TIER_ORDER[Math.max(minIdx, Math.min(maxIdx, idx + delta))];
}

/**
 * Integrates silky continuous vertical velocity (`altVelocity`) so holding or tapping `W`/`S`
 * glides effortlessly and stops at ANY intermediate altitude with zero discrete snaps or jolts.
 * Keeps explicit `[F]`/`[C]` Power Dive explosive and applies clean hysteresis to breakthrough cues.
 */
export function stepContinuousAltitude(
  state: FlightState,
  input: FlightInput,
  mods: UpgradeEffects,
  unlockedRange: UnlockedAltitudeRange,
  step: number,
  events: FlightStepEvents,
  climbMult = 1
): void {
  const stats = state.effectiveStats;
  const freeFlight = state.rules.zeroSkillCooldown;
  const { minAlt, maxAlt } = getUnlockedAltitudeBounds(unlockedRange);

  const prevAlt01 = clamp(state.altitude01, minAlt, maxAlt);
  state.altitude01 = prevAlt01;
  const prevTier = altitudeToTier(prevAlt01, unlockedRange);
  const climbAxis = clamp(input.climbAxis ?? 0, -1, 1);
  const canFirePowerDive =
    (prevTier === 'high' || prevTier === 'stratosphere' || prevAlt01 >= 0.71) &&
    state.powerDiveCooldown <= 0;

  // Silky ~0.48..0.58 normAlt/s max vertical cruise rate
  const maxClimbRate = 0.48 * (0.88 + (stats.altSnap / 9.0) * 0.24);

  if (input.powerDiveEdge && canFirePowerDive) {
    const fromStrato = prevTier === 'stratosphere' || prevAlt01 >= 1.135;
    state.targetAltitude01 = unlockedRange.canUltraLow
      ? ALTITUDE_TIER_VALUES.ultra_low
      : ALTITUDE_TIER_VALUES.low;
    state.powerDiveActive = true;
    state.powerDiveFromStratosphere = fromStrato;
    state.powerDiveCooldown = freeFlight ? 0.8 : 2.5;
    addStatusEffect(state.activeEffects, {
      id: STATUS_EFFECT_IDS.DIVE_SURGE,
      kind: 'speed_mult',
      polarity: 'positive',
      magnitude: 0,
      durationSec: stats.diveDuration * (1 + mods.diveDurationMult) * (fromStrato ? 1.45 : 1.15),
    });
    state.boost = Math.min(state.boostMax, state.boost + (fromStrato ? 45 : 28));
    state.speed = Math.max(state.speed * 1.28, stats.cruiseSpeed * stats.diveSurgeMult * (fromStrato ? 1.2 : 1.04));
    state.altTransitionPulse = 1.0;
    state.pitchAngle = fromStrato ? -1.0 : -0.94;
    events.triggeredPowerDive = true;
    events.powerDiveFromStratosphere = fromStrato;
    events.triggeredDiveSurge = true;
    events.diveShockRadius = Math.max(fromStrato ? 148 : 84, mods.diveShockRadius * (fromStrato ? 1.6 : 1.2));
  } else if (Math.abs(climbAxis) > 0.01) {
    // Manual continuous climb/dive: cancel any auto-glide and smoothly accelerate vertical velocity
    state.targetAltitude01 = null;
    if (climbAxis > 0) {
      state.powerDiveActive = false;
      state.powerDiveFromStratosphere = false;
    }
    const effectiveRate = climbAxis > 0 ? maxClimbRate * Math.max(0.25, climbMult) : maxClimbRate;
    const desiredVel = climbAxis * effectiveRate;
    state.altVelocity += (desiredVel - state.altVelocity) * (1 - Math.exp(-11.5 * step));
  } else if (input.targetAltitude01 != null) {
    state.targetAltitude01 = clamp(input.targetAltitude01, minAlt, maxAlt);
    if (state.targetAltitude01 > state.altitude01) state.powerDiveActive = false;
  } else if (input.directTier) {
    state.targetAltitude01 = ALTITUDE_TIER_VALUES[clampAltitudeTier(input.directTier, unlockedRange)];
    if (state.targetAltitude01 > state.altitude01) state.powerDiveActive = false;
  } else if (input.climbEdge && !input.diveEdge) {
    state.targetAltitude01 = clamp((state.targetAltitude01 ?? state.altitude01) + 0.16, minAlt, maxAlt);
    state.powerDiveActive = false;
  } else if (input.diveEdge && !input.climbEdge) {
    state.targetAltitude01 = clamp((state.targetAltitude01 ?? state.altitude01) - 0.16, minAlt, maxAlt);
  } else if (state.targetAltitude01 === null) {
    // Released W/S: silky aerodynamic damping smoothly settles vertical velocity to 0 at exact intermediate height
    state.altVelocity *= Math.exp(-13.5 * step);
    if (Math.abs(state.altVelocity) < 0.0025) state.altVelocity = 0;
  }

  // Integrate altitude continuously via either smooth vertical velocity or guided glide/Power Dive
  if (state.targetAltitude01 !== null) {
    const goal = clamp(state.targetAltitude01, minAlt, maxAlt);
    if (state.powerDiveActive) {
      const plungeRate = stats.altSnap * 1.6;
      const nextAlt = state.altitude01 + (goal - state.altitude01) * (1 - Math.exp(-plungeRate * step));
      state.altVelocity = step > 1e-5 ? (nextAlt - state.altitude01) / step : state.altVelocity;
      state.altitude01 = clamp(nextAlt, minAlt, maxAlt);
    } else {
      const diff = goal - state.altitude01;
      const maxGlideVel = maxClimbRate * 1.45 * (diff > 0 ? Math.max(0.25, climbMult) : 1);
      const desiredVel = clamp(diff * 5.8, -maxGlideVel, maxGlideVel);
      state.altVelocity += (desiredVel - state.altVelocity) * (1 - Math.exp(-12.5 * step));
      const nextAlt = clamp(state.altitude01 + state.altVelocity * step, minAlt, maxAlt);
      if (Math.abs(goal - nextAlt) <= 0.004 && Math.abs(state.altVelocity) <= 0.04) {
        state.altitude01 = goal;
        state.altVelocity = 0;
        state.targetAltitude01 = null;
      } else {
        state.altitude01 = nextAlt;
      }
    }
  } else {
    const unclamped = state.altitude01 + state.altVelocity * step;
    if (unclamped <= minAlt) {
      state.altitude01 = minAlt;
      if (state.altVelocity < 0) state.altVelocity = 0;
    } else if (unclamped >= maxAlt) {
      state.altitude01 = maxAlt;
      if (state.altVelocity > 0) state.altVelocity = 0;
    } else {
      state.altitude01 = unclamped;
    }
  }

  // Pull-up radial shockwave when explicit [F] Power Dive reaches target low altitude
  if (state.powerDiveActive && state.targetAltitude01 !== null && state.altitude01 <= state.targetAltitude01 + 0.1) {
    const fromStrato = state.powerDiveFromStratosphere;
    events.powerDiveImpact = true;
    events.powerDiveFromStratosphere = fromStrato;
    events.diveShockRadius = Math.max(fromStrato ? 156 : 92, mods.diveShockRadius * (fromStrato ? 1.65 : 1.25));
    state.powerDiveActive = false;
    state.targetAltitude01 = null;
    state.altTransitionPulse = 1.0;
  }

  // Dynamically derive atmospheric band label (zero jolts or forced pulses on normal W/S flight!)
  state.altitudeTier = altitudeToTier(state.altitude01, unlockedRange);
  state.altitudeMeters = altitudeToMeters(state.altitude01);

  // Hysteresis (~0.055) + cooldown on breakthrough entries so crossing feels ethereal & never chatters
  if (unlockedRange.canUltraLow) {
    if (!state.ultraLowLatched && state.altitude01 <= 0.075) {
      state.ultraLowLatched = true;
      if (state.breakthroughToastCooldown <= 0) {
        events.enteredUltraLow = true;
        state.breakthroughToastCooldown = 2.8;
      }
    } else if (state.ultraLowLatched && state.altitude01 >= 0.13) {
      state.ultraLowLatched = false;
    }
  } else {
    state.ultraLowLatched = false;
  }

  if (unlockedRange.canStratosphere) {
    if (!state.stratosphereLatched && state.altitude01 >= 1.16) {
      state.stratosphereLatched = true;
      if (state.breakthroughToastCooldown <= 0) {
        events.enteredStratosphere = true;
        state.breakthroughToastCooldown = 2.8;
      }
    } else if (state.stratosphereLatched && state.altitude01 <= 1.1) {
      state.stratosphereLatched = false;
    }
  } else {
    state.stratosphereLatched = false;
  }

  // Smooth signed pitch angle proportional to continuous vertical velocity & Power Dive
  const velRatio = clamp(state.altVelocity / Math.max(0.35, maxClimbRate), -1, 1);
  let targetPitch = velRatio * 0.92;
  if (state.powerDiveActive) targetPitch = -1.0;
  else if (Math.abs(climbAxis) > 0.01 && Math.abs(state.altVelocity) > 0.02) {
    targetPitch = clamp(velRatio * 0.72 + climbAxis * 0.28, -1, 1);
  }
  const pitchRate = Math.abs(targetPitch) > Math.abs(state.pitchAngle) ? 13.5 : 5.2;
  state.pitchAngle += (targetPitch - state.pitchAngle) * (1 - Math.exp(-pitchRate * step));

  state.canPowerDive =
    (state.altitudeTier === 'high' || state.altitudeTier === 'stratosphere' || state.altitude01 >= 0.71) &&
    state.powerDiveCooldown <= 0;
}

export function pointToSegmentDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const sx = bx - ax;
  const sy = by - ay;
  const lenSq = sx * sx + sy * sy;
  if (lenSq < 1e-6) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * sx + (py - ay) * sy) / lenSq));
  return (px - (ax + sx * t)) ** 2 + (py - (ay + sy * t)) ** 2;
}

/** Pixel-accurate water containment delegating to `@cartographer`'s multi-shape waterZones geometry. */
export function isPointInWaterZone(x: number, y: number, zone: WaterZone): boolean {
  return pointInWaterZone(x, y, zone);
}

export function findWaterZone(
  x: number,
  y: number,
  zones?: readonly WaterZone[]
): WaterZone | null {
  if (!zones || zones === WATER_ZONES) return findWaterZoneAt(x, y);
  for (const z of zones) {
    if (pointInWaterZone(x, y, z)) return z;
  }
  return null;
}

export function findThermalZone(
  x: number,
  y: number,
  zones: readonly ThermalZone[] = THERMAL_ZONES
): ThermalZone | null {
  for (const z of zones) {
    if ((x - z.coord.x) ** 2 + (y - z.coord.y) ** 2 <= z.radius * z.radius) return z;
  }
  return null;
}

export function findWindCorridor(
  x: number,
  y: number,
  heading: number,
  corridors: readonly WindCorridor[] = WIND_CORRIDORS
): { corridor: WindCorridor; aligned: boolean } | null {
  const cosAlign = Math.cos((38 * Math.PI) / 180);
  const hx = Math.cos(heading);
  const hy = Math.sin(heading);

  for (const c of corridors) {
    const pts = c.points;
    if (!pts || pts.length < 2) continue;
    const hwSq = c.halfWidth * c.halfWidth;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const sx = b.x - a.x;
      const sy = b.y - a.y;
      const lenSq = sx * sx + sy * sy;
      if (lenSq < 1e-4) continue;
      if (pointToSegmentDistSq(x, y, a.x, a.y, b.x, b.y) <= hwSq) {
        const dot = (hx * sx + hy * sy) / Math.sqrt(lenSq);
        const aligned = c.bidirectional ? Math.abs(dot) >= cosAlign : dot >= cosAlign;
        return { corridor: c, aligned };
      }
    }
  }
  return null;
}
