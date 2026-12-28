/**
 * Distinct 4-aircraft arcade flight physics for Sky Beijing.
 * Implements silky continuous vertical-velocity altitude (`ultra_low`..`stratosphere`),
 * explosive Wind Boost acceleration, `[F]` Power Dive plunge & pull-up shockwaves,
 * rich banking/pitch kinematics, full Greater Beijing unlocked bounds, and Free-Flight hot-swap.
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { resolveSkin } from '../data/skins';
import {
  ALTITUDE_TIER_VALUES, MAP_CONSTANTS, type ActiveSkillId, type ActiveSkillState,
  type AircraftId, type AircraftStats, type AltitudeTier, type FlightModelId,
  type ResolvedAircraftBuild, type SkinId, type ThermalZone, type UnlockedAltitudeRange,
  type UpgradeEffects, type WeatherState, type WorldCoord,
} from '../types';
import {
  createFlightModelRuntime, resetFlightModelState, stepCustomFlightModel,
  type FlightModelRuntime,
} from './flightModels';
import {
  computeEffectiveCruiseSpeed, computeWindAndBoundary, estimateEffectiveKinematics,
  estimateEffectiveTurnRadiusPx, estimateFlightKinematics, stepAirbrakeHoverFlight,
  stepAutopilotPrecisionFlight, type EffectiveFlightKinematics,
} from './flightPrecision';
import { DEFAULT_FLIGHT_RULES, type FlightRules } from './modes/types';
import {
  HARD_WORLD_BOUNDS, SOFT_WORLD_BOUNDS, TIER_ORDER,
  altitudeSpeedMultiplier, altitudeToMeters, altitudeToTier, altitudeTurnMultiplier,
  clampAltitudeTier, findThermalZone, findWaterZone, findWindCorridor,
  getUnlockedAltitudeBounds, getUnlockedAltitudeRange, isPointInWaterZone,
  normalizeAngle, smoothstep, speedToKmh, stepAltitudeTier, stepContinuousAltitude,
} from './flightZones';
import {
  aggregateModifiers, createEmptyModifiers, createInitialSkillState,
  refundSkillCooldown, syncSkillDerivedFields, syncUpgradedSkillCaps, tryActivateSkill,
} from './skillSystem';
import { getActiveSkillSpec } from './skills/registry';
import {
  STATUS_EFFECT_IDS, addStatusEffect, aggregateStatusEffects,
  getStatusEffectRemaining, stepStatusEffects, type ActiveEffect,
} from './statusEffects';

export {
  HARD_WORLD_BOUNDS, SOFT_WORLD_BOUNDS, TIER_ORDER,
  aggregateModifiers, altitudeSpeedMultiplier, altitudeToMeters, altitudeToTier,
  altitudeTurnMultiplier, clampAltitudeTier, computeEffectiveCruiseSpeed,
  createEmptyModifiers, createInitialSkillState,
  estimateEffectiveKinematics, estimateEffectiveTurnRadiusPx, estimateFlightKinematics,
  findThermalZone, findWaterZone, findWindCorridor,
  getUnlockedAltitudeBounds, getUnlockedAltitudeRange,
  isPointInWaterZone, normalizeAngle, refundSkillCooldown, speedToKmh,
  stepAltitudeTier, syncSkillDerivedFields, tryActivateSkill,
  type EffectiveFlightKinematics,
};

export interface FlightInput {
  steer: number;
  boost: boolean;
  /** Continuous vertical hold input: -1 = dive (S/Down), 0 = level, +1 = climb (W/Up). */
  climbAxis?: number;
  climbEdge: boolean;
  diveEdge: boolean;
  powerDiveEdge?: boolean;
  skillEdge?: boolean;
  directTier?: AltitudeTier | null;
  /** Optional continuous altitude target (0.04..1.35) for smooth altimeter glide/scrub. */
  targetAltitude01?: number | null;
  pointerTargetHeading?: number | null;
  /** Deterministic precision flight for autonomous autopilot (disables hover-strafe, drift-slingshot, charge-blast, flap bursts). */
  autopilotPrecision?: boolean;
  /** Optional cruise throttle multiplier in [0.45, 1.0] when `autopilotPrecision` is true. */
  precisionSpeedScale?: number;
}

export interface ExternalWindForce {
  x: number;
  y: number;
}

export interface FlightState {
  aircraftId: AircraftId;
  flightModel: FlightModelId;
  skinId: SkinId;
  effectiveStats: AircraftStats;
  rules: FlightRules;
  x: number;
  y: number;
  vx: number;
  vy: number;
  heading: number;
  angularVelocity: number;
  speed: number;
  speedRatio: number;
  machFactor: number;
  gForce: number;
  cameraPunch: number;
  /** Signed smooth turn bank in [-1, 1] (-1 = left, +1 = right). */
  bank: number;
  /** Signed bank angle in [-1, 1] for aircraft banking renderer & camera roll. */
  bankAngle: number;
  /** Signed climb/dive pitch in [-1, 1] (+1 = climbing nose-up, -1 = diving nose-down). */
  pitchAngle: number;
  /** Visual nose slip yaw offset in radians (drift power-slide & ballistic coast). */
  visualSlipAngle: number;
  /** 0..1 contextual flight-model mechanic gauge (hover, drift charge, cadence, tension). */
  mechanicCharge01: number;
  /** Discrete mechanic tier/stage (0..3). */
  mechanicStage: number;
  /** True while bespoke flight mechanic burst/hover/lock is active. */
  mechanicActive: boolean;
  /** 0..1 wingbeat cycle phase for articulated ornithopter wings. */
  wingFlapPhase: number;
  /** Continuously spinning coaxial rotor angle in radians. */
  rotorSpinRad: number;
  /** 0..1 VTOL hover engagement factor (1 = full near-zero hover). */
  hoverFactor01: number;
  /** Short live Chinese mechanic state label, or null when idle. */
  mechanicLabelZh: string | null;
  /** Internal finite state for bespoke flight models. */
  modelRuntime: FlightModelRuntime;
  /** Smoothly integrated continuous vertical velocity (normAlt / sec). */
  altVelocity: number;
  /** Decaying 0..1 pulse reserved for explicit Power Dive / thermal bursts (never routine W/S glide). */
  altTransitionPulse: number;
  /** Dynamically derived atmospheric band for continuous `altitude01`. */
  altitudeTier: AltitudeTier;
  /** Continuous normalized altitude within unlocked bounds (`0.04`..`1.35`). */
  altitude01: number;
  /** Continuous Beijing airspace altitude in meters (35m..12000m). */
  altitudeMeters: number;
  /** Active smooth-glide altitude target (from Power Dive, thermal, or altimeter scrub), or null when free-holding. */
  targetAltitude01: number | null;
  /** Hysteresis latch preventing ultra_low re-triggers near the boundary. */
  ultraLowLatched: boolean;
  /** Hysteresis latch preventing stratosphere re-triggers near the boundary. */
  stratosphereLatched: boolean;
  /** Cooldown (sec) between breakthrough entry events. */
  breakthroughToastCooldown: number;
  unlockedAltitudeRange: UnlockedAltitudeRange;
  canPowerDive: boolean;
  powerDiveCooldown: number;
  powerDiveActive: boolean;
  powerDiveFromStratosphere: boolean;
  /** True while Free Flight airbrake hover-stop is engaged. */
  airbrakeActive: boolean;
  boost: number;
  boostMax: number;
  boosting: boolean;
  boostElapsed: number;
  activeEffects: ActiveEffect[];
  skimmingWater: boolean;
  waterZoneId: string | null;
  waterSkimSec: number;
  inThermal: boolean;
  thermalCooldown: number;
  inWindCorridor: boolean;
  corridorId: string | null;
  corridorNameZh: string | null;
  hull: number;
  maxHull: number;
  shields: number;
  maxShields: number;
  invulnTimer: number;
  /** Hull-damage / shield-break blink feedback timer (never set on skills, slingshot, or rocket blast). */
  damageBlinkTimer: number;
  feverActive: boolean;
  timeScale: number;
  skill: ActiveSkillState;
  distancePx: number;
}

export interface FlightStepEvents {
  startedBoost: boolean;
  triggeredSkill: ActiveSkillId | null;
  skillEnded: ActiveSkillId | null;
  triggeredDiveSurge: boolean;
  triggeredPowerDive: boolean;
  powerDiveFromStratosphere: boolean;
  powerDiveImpact: boolean;
  diveShockRadius: number;
  enteredUltraLow: boolean;
  enteredStratosphere: boolean;
  startedWaterSkim: boolean;
  waterSkimBonusReady: boolean;
  triggeredThermal: ThermalZone | null;
  altitudeChanged: 'climb' | 'dive' | null;
  inCbdLowBoost: boolean;
  boundaryPush: boolean;
  /** Maglev Dart slingshot release stage (1..3, or 0 if not triggered this tick). */
  driftReleaseStage?: number;
  /** Rocket Pulse charge-release blast triggered this tick. */
  triggeredRocketBlast?: boolean;
  /** 0..1 pressure ratio of the rocket blast fired this tick. */
  rocketBlastPower?: number;
  /** True when Rocket Pulse fired a full-pressure blast (>= 0.80 charge). */
  rocketBlastFull?: boolean;
  /** Legacy optional event fields kept optional until tests migrate. */
  perfectIgnition?: boolean;
  triggeredSkipBounce?: boolean;
  /** Ornithopter active wing-flap stroke triggered this tick. */
  resonantFlap?: boolean;
  /** Ornithopter 3rd consecutive flap (鲲鹏扶摇) gust shockwave triggered this tick. */
  raptorSwoop?: boolean;
  /** Bonus score awarded directly by bespoke flight model maneuvers this tick. */
  mechanicScoreBonus?: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function createFlightState(
  aircraftId: AircraftId,
  startCoord: WorldCoord = MAP_CONSTANTS.START_COORD,
  startHeading = -Math.PI * 0.5,
  rules: FlightRules = DEFAULT_FLIGHT_RULES,
  skinId?: SkinId | null,
  resolvedBuild?: ResolvedAircraftBuild | null
): FlightState {
  const craft = AIRCRAFT_BY_ID[aircraftId];
  const stats = resolvedBuild?.stats ?? craft.handling.stats;
  const passiveMods = resolvedBuild?.passiveMods ?? craft.handling.passiveMods;
  const resolvedSkin = resolveSkin(aircraftId, skinId);
  const cruise = stats.cruiseSpeed;
  const startingShields = passiveMods.shieldCharges ?? 0;
  const startAlt = ALTITUDE_TIER_VALUES.mid;
  return {
    aircraftId, flightModel: craft.flightModel, skinId: resolvedSkin.id,
    effectiveStats: { ...stats }, rules: { ...rules },
    x: startCoord.x, y: startCoord.y, vx: Math.cos(startHeading) * cruise, vy: Math.sin(startHeading) * cruise,
    heading: startHeading, angularVelocity: 0, speed: cruise, speedRatio: 1, machFactor: cruise / 115, gForce: 1,
    cameraPunch: stats.cameraPunch, bank: 0, bankAngle: 0, pitchAngle: 0,
    visualSlipAngle: 0,
    mechanicCharge01: craft.flightModel === 'ornithopter' ? 1 : 0,
    mechanicStage: craft.flightModel === 'ornithopter' ? 3 : 0,
    mechanicActive: false,
    wingFlapPhase: 0, rotorSpinRad: 0, hoverFactor01: 0, mechanicLabelZh: null,
    modelRuntime: createFlightModelRuntime(),
    altVelocity: 0, altTransitionPulse: 0, altitudeTier: 'mid', altitude01: startAlt,
    altitudeMeters: altitudeToMeters(startAlt), targetAltitude01: null,
    ultraLowLatched: false, stratosphereLatched: false, breakthroughToastCooldown: 0,
    unlockedAltitudeRange: getUnlockedAltitudeRange(aircraftId, passiveMods, rules.unlockAllAltitudes),
    canPowerDive: false, powerDiveCooldown: 0, powerDiveActive: false, powerDiveFromStratosphere: false,
    airbrakeActive: false,
    boost: stats.boostCapacity, boostMax: stats.boostCapacity, boosting: false, boostElapsed: 0,
    activeEffects: [], skimmingWater: false, waterZoneId: null, waterSkimSec: 0,
    inThermal: false, thermalCooldown: 0, inWindCorridor: false, corridorId: null, corridorNameZh: null,
    hull: stats.maxHull, maxHull: stats.maxHull, shields: startingShields, maxShields: startingShields,
    invulnTimer: 0, damageBlinkTimer: 0, feverActive: false, timeScale: 1,
    skill: createInitialSkillState(aircraftId, rules.zeroSkillCooldown, resolvedBuild), distancePx: 0,
  };
}

/** Hot-swaps the active aircraft mid-flight preserving position, velocity, heading, bank, pitch & altitude. */
export function swapFlightAircraft(
  state: FlightState,
  nextAircraftId: AircraftId,
  mods: UpgradeEffects,
  nextSkinId?: SkinId | null,
  resolvedBuild?: ResolvedAircraftBuild | null
): FlightState {
  const craft = AIRCRAFT_BY_ID[nextAircraftId];
  if (!craft) return state;
  const stats = resolvedBuild?.stats ?? craft.handling.stats;
  const passiveMods = resolvedBuild?.passiveMods ?? craft.handling.passiveMods;

  const boostRatio = state.boostMax > 0 ? state.boost / state.boostMax : 1;
  const hullRatio = state.maxHull > 0 ? state.hull / state.maxHull : 1;

  state.aircraftId = nextAircraftId;
  state.effectiveStats = { ...stats };
  resetFlightModelState(state, craft.flightModel);
  state.skinId = resolveSkin(nextAircraftId, nextSkinId).id;
  state.cameraPunch = stats.cameraPunch;
  state.boostMax = stats.boostCapacity;
  state.boost = state.rules.infiniteBoost
    ? state.boostMax
    : clamp(boostRatio * state.boostMax, 0, state.boostMax);

  const targetMaxHull = stats.maxHull + Math.max(0, Math.round(mods.maxHullBonus));
  state.maxHull = targetMaxHull;
  state.hull = state.rules.invulnerable
    ? targetMaxHull
    : clamp(Math.round(hullRatio * targetMaxHull), 1, targetMaxHull);

  const nextShields = Math.max(passiveMods.shieldCharges ?? 0, mods.shieldCharges);
  state.maxShields = nextShields;
  state.shields = Math.min(nextShields, Math.max(state.shields, passiveMods.shieldCharges ?? 0));

  state.unlockedAltitudeRange = getUnlockedAltitudeRange(nextAircraftId, mods, state.rules.unlockAllAltitudes);
  const { minAlt, maxAlt } = getUnlockedAltitudeBounds(state.unlockedAltitudeRange);
  state.altitude01 = clamp(state.altitude01, minAlt, maxAlt);
  state.altitudeTier = altitudeToTier(state.altitude01, state.unlockedAltitudeRange);
  state.altitudeMeters = altitudeToMeters(state.altitude01);
  if (state.targetAltitude01 !== null) {
    state.targetAltitude01 = clamp(state.targetAltitude01, minAlt, maxAlt);
  }
  state.skill = createInitialSkillState(nextAircraftId, state.rules.zeroSkillCooldown);
  syncUpgradedSkillCaps(state, mods, state.rules.zeroSkillCooldown);
  syncSkillDerivedFields(state.skill, state.rules.zeroSkillCooldown);
  state.speedRatio = state.speed / stats.cruiseSpeed;
  state.machFactor = state.speed / 115;
  return state;
}

export function stepFlightPhysics(
  state: FlightState,
  input: FlightInput,
  weather: WeatherState,
  mods: UpgradeEffects,
  dt: number,
  primaryTargetCoord?: WorldCoord | null,
  externalWind?: ExternalWindForce | null
): FlightStepEvents {
  const step = Math.min(0.05, Math.max(0, dt));
  const stats = state.effectiveStats;
  const { rules } = state;

  const events: FlightStepEvents = {
    startedBoost: false, triggeredSkill: null, skillEnded: null,
    triggeredDiveSurge: false, triggeredPowerDive: false,
    powerDiveFromStratosphere: false, powerDiveImpact: false, diveShockRadius: 0,
    enteredUltraLow: false, enteredStratosphere: false,
    startedWaterSkim: false, waterSkimBonusReady: false,
    triggeredThermal: null, altitudeChanged: null, inCbdLowBoost: false, boundaryPush: false,
    driftReleaseStage: 0, triggeredRocketBlast: false, rocketBlastPower: 0, rocketBlastFull: false,
    perfectIgnition: false, triggeredSkipBounce: false,
    resonantFlap: false, raptorSwoop: false, mechanicScoreBonus: 0,
  };

  // Sync unlocked altitude bounds & upgraded caps
  const unlockedRange = getUnlockedAltitudeRange(state.aircraftId, mods, rules.unlockAllAltitudes);
  const { minAlt, maxAlt } = getUnlockedAltitudeBounds(unlockedRange);
  state.unlockedAltitudeRange = unlockedRange;

  const targetMaxHull = stats.maxHull + Math.max(0, Math.round(mods.maxHullBonus));
  if (targetMaxHull > state.maxHull) {
    state.hull = Math.min(targetMaxHull, state.hull + (targetMaxHull - state.maxHull));
    state.maxHull = targetMaxHull;
  }
  if (mods.shieldCharges > state.maxShields) {
    state.shields = Math.min(mods.shieldCharges, state.shields + (mods.shieldCharges - state.maxShields));
    state.maxShields = mods.shieldCharges;
  }
  syncUpgradedSkillCaps(state, mods, rules.zeroSkillCooldown);

  // Advance Active Skill timers & trigger
  const wasSkillActive = state.skill.activeRemaining > 0;
  if (state.skill.activeRemaining > 0) {
    state.skill.activeRemaining = Math.max(0, state.skill.activeRemaining - step);
    if (state.skill.activeRemaining <= 0 && wasSkillActive) events.skillEnded = state.skill.id;
  }
  if (!rules.zeroSkillCooldown && state.skill.charges < state.skill.maxCharges) {
    state.skill.cooldownRemaining = Math.max(
      0,
      state.skill.cooldownRemaining - step * (state.feverActive ? 1.35 : 1.0)
    );
    if (state.skill.cooldownRemaining <= 0) {
      state.skill.charges = Math.min(state.skill.maxCharges, state.skill.charges + 1);
      state.skill.cooldownRemaining = state.skill.charges < state.skill.maxCharges ? state.skill.cooldownMax : 0;
    }
  }
  if (input.skillEdge) {
    const activated = tryActivateSkill(state, mods, rules.zeroSkillCooldown);
    if (activated) events.triggeredSkill = activated;
  }
  syncSkillDerivedFields(state.skill, rules.zeroSkillCooldown);

  const activeSkillSpec = getActiveSkillSpec(state);
  state.timeScale = activeSkillSpec ? activeSkillSpec.timeScale : 1.0;

  stepStatusEffects(state.activeEffects, step);
  const diveSurgeRem = getStatusEffectRemaining(state.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE);
  if (diveSurgeRem <= 0 && !state.powerDiveActive) state.powerDiveFromStratosphere = false;
  state.powerDiveCooldown = Math.max(0, state.powerDiveCooldown - step);
  state.breakthroughToastCooldown = Math.max(0, state.breakthroughToastCooldown - step);
  state.thermalCooldown = Math.max(0, state.thermalCooldown - step);
  state.invulnTimer = Math.max(0, state.invulnTimer - step);
  state.damageBlinkTimer = Math.max(0, state.damageBlinkTimer - step);
  state.altTransitionPulse = Math.max(0, state.altTransitionPulse - step * 1.65);

  const statusAgg = aggregateStatusEffects(state.activeEffects, { ignoreNegative: Boolean(activeSkillSpec) });

  // 1. Silky continuous vertical-velocity altitude + [F] Power Dive + smooth altimeter scrub
  stepContinuousAltitude(state, input, mods, unlockedRange, step, events, statusAgg.climbMult);
  if (statusAgg.altForce !== 0) {
    state.altitude01 = clamp(state.altitude01 + statusAgg.altForce * step, minAlt, maxAlt);
    state.altitudeTier = altitudeToTier(state.altitude01, unlockedRange);
    state.altitudeMeters = altitudeToMeters(state.altitude01);
  }

  // Auto-release Free Flight airbrake if player boosts, triggers a skill, or fires Power Dive
  if (state.airbrakeActive) {
    if (!rules.allowBrake || input.autopilotPrecision || input.boost || events.triggeredSkill !== null || events.triggeredPowerDive) {
      state.airbrakeActive = false;
    }
  }

  // 2. Steer command normalization & water/thermal/corridor/boost evaluation (shared across all flight models)
  const calmAir = Boolean(rules.calmAirspace) || state.airbrakeActive;
  let steerCmd = clamp(input.steer, -1, 1);
  const steerDeadzone = input.autopilotPrecision ? 1e-4 : 0.05;
  if (input.pointerTargetHeading != null && Math.abs(steerCmd) < steerDeadzone) {
    steerCmd = clamp(normalizeAngle(input.pointerTargetHeading - state.heading) * 2.4, -1, 1);
  }
  if (statusAgg.controlInvert) steerCmd = -steerCmd;

  // 3. Water-skim (smoothly supercharged toward ultra_low), Thermals & Organic Wind Corridors
  const waterZone = calmAir || state.altitude01 > 0.3 ? null : findWaterZone(state.x, state.y);
  const wasSkimming = state.skimmingWater;
  state.skimmingWater = waterZone !== null;
  state.waterZoneId = waterZone?.id ?? null;
  if (state.skimmingWater) {
    if (!wasSkimming) events.startedWaterSkim = true;
    const ultraBlend = smoothstep(0.15, 0.04, state.altitude01);
    const ultraBonus = 1.0 + 0.55 * ultraBlend;
    state.boost = Math.min(state.boostMax, state.boost + 48 * ultraBonus * (1 + mods.waterSkimBoostMult) * step);
    state.waterSkimSec += step * (1.0 + 0.35 * ultraBlend);
    if (state.waterSkimSec >= 2.2) events.waterSkimBonusReady = true;
  } else {
    if (wasSkimming && mods.waterExitSurgeSec > 0 && state.waterSkimSec >= 0.35) {
      addStatusEffect(state.activeEffects, {
        id: STATUS_EFFECT_IDS.WATER_EXIT_SURGE,
        kind: 'speed_mult',
        polarity: 'positive',
        magnitude: 0.28,
        durationSec: mods.waterExitSurgeSec,
      });
    }
    state.waterSkimSec = 0;
  }

  const thermal = calmAir ? null : findThermalZone(state.x, state.y);
  state.inThermal = thermal !== null;
  if (thermal && state.thermalCooldown <= 0 && (state.altitude01 < maxAlt - 0.04 || state.boost < state.boostMax * 0.9)) {
    const liftedAlt =
      state.altitude01 >= 0.8 && unlockedRange.canStratosphere
        ? ALTITUDE_TIER_VALUES.stratosphere
        : ALTITUDE_TIER_VALUES.high;
    if (liftedAlt > state.altitude01 + 0.05) {
      state.targetAltitude01 = clamp(liftedAlt, minAlt, maxAlt);
      state.altTransitionPulse = 1.0;
      state.pitchAngle = Math.min(1, state.pitchAngle + 0.72);
    }
    state.boost = Math.min(state.boostMax, state.boost + 36 * thermal.strength * (1 + mods.thermalLiftMult));
    state.thermalCooldown = 3.0;
    events.triggeredThermal = thermal;
  }

  const corridor = calmAir ? null : findWindCorridor(state.x, state.y, state.heading);
  state.inWindCorridor = Boolean(corridor?.aligned);
  state.corridorId = corridor?.aligned ? corridor.corridor.id : null;
  state.corridorNameZh = corridor?.aligned ? corridor.corridor.nameZh : null;

  // 4. Boost gauge & surge curve (custom boost models handle boost input directly in flightModels.ts)
  const autoSkillBurst =
    statusAgg.autoBoost || Boolean(activeSkillSpec?.autoBoost);
  const customBoostModel =
    !input.autopilotPrecision &&
    (state.flightModel === 'pulse_ballistic' || state.flightModel === 'ornithopter');
  if (!customBoostModel) {
    const prevBoosting = state.boosting;
    const hasBoostEnergy = rules.infiniteBoost || autoSkillBurst || state.boost >= (prevBoosting ? 0.5 : 6);
    state.boosting = (input.boost || autoSkillBurst) && hasBoostEnergy;
    if (state.boosting && !prevBoosting) {
      events.startedBoost = true;
      state.boostElapsed = 0;
    }
    if (rules.infiniteBoost) {
      state.boost = state.boostMax;
      state.boostElapsed = state.boosting ? state.boostElapsed + step : 0;
    } else if (state.boosting) {
      state.boostElapsed += step;
      if (!autoSkillBurst) {
        state.boost = Math.max(
          0,
          state.boost - stats.boostDrain * Math.max(0.3, 1 + mods.boostDrainMult) * statusAgg.boostDrainMult * step
        );
        if (state.boost <= 0) state.boosting = false;
      }
    } else {
      state.boostElapsed = 0;
      state.boost = Math.min(state.boostMax, state.boost + stats.boostRegen * statusAgg.boostRegenMult * step);
    }
  }

  const diveSurgeActive = getStatusEffectRemaining(state.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE) > 0;
  const modelCtx = {
    state, input, stats, weather, mods, statusAgg, activeSkillSpec, diveSurgeActive,
    corridorBonus: corridor?.aligned ? corridor.corridor.speedBonus : 0,
    step, steerCmd, primaryTargetCoord, externalWind, events,
  };

  // 5. Delegate to autopilot precision flight, airbrake hover-stop, or bespoke flight model
  if (input.autopilotPrecision) {
    stepAutopilotPrecisionFlight(modelCtx);
    return events;
  }
  if (state.airbrakeActive && rules.allowBrake) {
    stepAirbrakeHoverFlight(modelCtx);
    return events;
  }
  const cbdLowBoost =
    state.corridorId === 'cbd-wind-tunnel' && state.altitude01 <= 0.32 && (state.boosting || diveSurgeActive);
  if (stepCustomFlightModel(modelCtx)) {
    if (cbdLowBoost || (state.corridorId === 'cbd-wind-tunnel' && state.altitude01 <= 0.32 && state.boosting)) {
      events.inCbdLowBoost = true;
    }
    return events;
  }
  if (cbdLowBoost) events.inCbdLowBoost = true;

  // 5b. Fixed-wing angular velocity & signed banking inertia
  const boostTurn =
    activeSkillSpec && activeSkillSpec.turnMult !== 1.0
      ? activeSkillSpec.turnMult
      : state.boosting
        ? 0.84
        : 1.0;
  const altTurn = altitudeTurnMultiplier(state.altitude01);
  const targetYaw = steerCmd * stats.turnRate * boostTurn * altTurn * statusAgg.turnMult;
  state.angularVelocity += (targetYaw - state.angularVelocity) * (1 - Math.exp(-stats.turnAccel * step));
  state.heading = normalizeAngle(state.heading + state.angularVelocity * step);

  const yawBank = state.angularVelocity / Math.max(0.5, stats.turnRate);
  const desiredBank = clamp(yawBank * 0.78 + steerCmd * 0.34, -1, 1);
  state.bank += (desiredBank - state.bank) * (1 - Math.exp(-Math.min(18, stats.turnAccel * 1.12) * step));
  state.bankAngle = state.bank;

  // 6. Fixed-wing airspeed, boost curve, inertial grip & world bounds
  let targetSpeed = computeEffectiveCruiseSpeed(stats, state.altitude01, mods);

  if (state.boosting) {
    const surgeCurve = 1 + (stats.boostCurve - 1) * 0.62 * Math.exp(-state.boostElapsed * 2.6);
    const stratoBlend = smoothstep(0.95, 1.32, state.altitude01);
    const tierBoostFloor = targetSpeed * (1.44 - 0.12 * stratoBlend);
    targetSpeed = Math.max(tierBoostFloor, stats.boostSpeed * 1.12 * (1 + mods.boostSpeedMult) * surgeCurve);
  }
  if (activeSkillSpec?.speedFloorCruiseMult) targetSpeed = Math.max(targetSpeed, stats.cruiseSpeed * activeSkillSpec.speedFloorCruiseMult);
  if (activeSkillSpec?.speedFloorBoostMult) targetSpeed = Math.max(targetSpeed, stats.boostSpeed * activeSkillSpec.speedFloorBoostMult);
  if (diveSurgeActive) {
    targetSpeed = Math.max(targetSpeed, stats.cruiseSpeed * (state.powerDiveFromStratosphere ? stats.diveSurgeMult * 1.2 : stats.diveSurgeMult));
  }
  if (corridor?.aligned) targetSpeed *= 1 + corridor.corridor.speedBonus;
  if (state.feverActive) targetSpeed *= 1.14;
  if (mods.tailwindSpeedMult > 0 && primaryTargetCoord) {
    const toTarget = Math.atan2(primaryTargetCoord.y - state.y, primaryTargetCoord.x - state.x);
    if (Math.abs(normalizeAngle(toTarget - state.heading)) <= (28 * Math.PI) / 180) targetSpeed *= 1 + mods.tailwindSpeedMult;
  }
  targetSpeed *= (1 - Math.abs(state.bank) * (0.02 + stats.drift * 0.16)) * statusAgg.speedMult;

  const accelRate = targetSpeed > state.speed
    ? stats.accel * (state.boosting || state.powerDiveActive ? 2.55 * (0.75 + stats.boostCurve * 0.3) : 1.08)
    : stats.accel * (1.05 / Math.sqrt(stats.weight));
  state.speed += clamp(targetSpeed - state.speed, -accelRate * step, accelRate * step);

  const gripRate = activeSkillSpec?.gripRateOverride ?? Math.max(2.6, 1.45 / Math.max(0.05, stats.drift));
  const gripFactor = 1 - Math.exp(-gripRate * step);
  const { windVx, windVy, pushVx, pushVy } = computeWindAndBoundary(
    state, stats, weather, activeSkillSpec, externalWind, events, step, false
  );

  state.vx += (Math.cos(state.heading) * state.speed + windVx + pushVx - state.vx) * gripFactor;
  state.vy += (Math.sin(state.heading) * state.speed + windVy + pushVy - state.vy) * gripFactor;
  const prevX = state.x; const prevY = state.y;
  state.x = clamp(state.x + state.vx * step, HARD_WORLD_BOUNDS.minX, HARD_WORLD_BOUNDS.maxX);
  state.y = clamp(state.y + state.vy * step, HARD_WORLD_BOUNDS.minY, HARD_WORLD_BOUNDS.maxY);
  state.distancePx += Math.hypot(state.x - prevX, state.y - prevY);
  state.speedRatio = state.speed / stats.cruiseSpeed;
  state.machFactor = state.speed / 115;
  state.gForce = Math.min(9.9, 1 + Math.abs(state.angularVelocity) * (state.speed / 65));
  return events;
}
