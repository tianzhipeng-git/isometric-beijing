/**
 * 4 Bespoke Arcade Flight Models for Sky Beijing (京城飞翼):
 *  - `vtol` (`dragonfly-heli`): near-zero hover, 360° zero-radius pivot, lateral strafe, auto-hover, vector dash + downwash
 *  - `drift_slingshot` (`maglev-dart`): 3-stage drift-charge slingshot (cyan/gold/violet) + magnetic rail-lock
 *  - `pulse_ballistic` (`rocket-pulse`): hold-to-pressurize aiming & release-to-detonate Rocket Blast + smooth inertial coast
 *  - `ornithopter` (`mech-ornithopter`): 3-charge active wing-flap strokes + 3-chain 鲲鹏扶摇 gust + effortless wide-wing glide
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import type { AircraftStats, FlightModelId, UpgradeEffects, WeatherState, WorldCoord } from '../types';
import {
  HARD_WORLD_BOUNDS, altitudeSpeedMultiplier,
  altitudeTurnMultiplier, normalizeAngle, smoothstep,
} from './flightZones';
import { computeWindAndBoundary as resolveWindAndBoundary } from './flightPrecision';
import type { ExternalWindForce, FlightInput, FlightState, FlightStepEvents } from './physics';
import type { SkillSpec } from './skills/registry';
import type { AggregatedStatusEffects } from './statusEffects';
import type { FlightMechanicHud } from './types';

export interface RailWarpSegment {
  fromX: number; fromY: number; toX: number; toY: number;
}

export interface FlightModelRuntime {
  driftSign: number; driftHoldSec: number; driftChargeSec: number;
  slingshotTimer: number; slingshotStage: number; railLockTimer: number;
  hoverThrottle: number; downwashPulseTimer: number;
  prevBoostInput: boolean;
  /** Rocket Pulse (`rocket-pulse`): charge-pressurize & release-blast state. */
  rocketCharge01: number; rocketHoldSec: number; rocketCharging: boolean;
  rocketBlastTimer: number; rocketBlastDuration: number; rocketBlastPower: number;
  /** Ornithopter (`mech-ornithopter`): 3-charge wing-flap strokes & glide state. */
  flapCharges: number; flapStrokeTimer: number; flapSurgeTimer: number;
  flapAutoCooldown: number; flapChainCount: number; flapChainWindow: number;
  kunpengBurstTimer: number;
  railWarpSegment: RailWarpSegment | null;
  /** Temporary optional field kept for pre-update test compilation; unused in runtime. */
  lastHighAlt01?: number;
}

export interface FlightModelStepContext {
  state: FlightState; input: FlightInput; stats: AircraftStats;
  weather: WeatherState; mods: UpgradeEffects; statusAgg: AggregatedStatusEffects;
  activeSkillSpec: SkillSpec | null; diveSurgeActive: boolean; corridorBonus: number;
  step: number; steerCmd: number;
  primaryTargetCoord?: WorldCoord | null; externalWind?: ExternalWindForce | null;
  events: FlightStepEvents;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function createFlightModelRuntime(): FlightModelRuntime {
  return {
    driftSign: 0, driftHoldSec: 0, driftChargeSec: 0,
    slingshotTimer: 0, slingshotStage: 0, railLockTimer: 0,
    hoverThrottle: 1, downwashPulseTimer: 0,
    prevBoostInput: false,
    rocketCharge01: 0, rocketHoldSec: 0, rocketCharging: false,
    rocketBlastTimer: 0, rocketBlastDuration: 0, rocketBlastPower: 0,
    flapCharges: 3, flapStrokeTimer: 0, flapSurgeTimer: 0,
    flapAutoCooldown: 0, flapChainCount: 0, flapChainWindow: 0,
    kunpengBurstTimer: 0,
    railWarpSegment: null,
  };
}

export function resetFlightModelState(state: FlightState, flightModel: FlightModelId): void {
  state.flightModel = flightModel;
  state.visualSlipAngle = 0;
  state.mechanicCharge01 = flightModel === 'ornithopter' ? 1 : 0;
  state.mechanicStage = flightModel === 'ornithopter' ? 3 : 0;
  state.mechanicActive = false;
  state.wingFlapPhase = 0;
  state.rotorSpinRad = 0;
  state.hoverFactor01 = 0;
  state.mechanicLabelZh = null;
  state.modelRuntime = createFlightModelRuntime();
}

function computeWindAndBoundary(ctx: FlightModelStepContext) {
  return resolveWindAndBoundary(
    ctx.state, ctx.stats, ctx.weather, ctx.activeSkillSpec, ctx.externalWind, ctx.events, ctx.step, false
  );
}

function computeBaseCruiseSpeed(ctx: FlightModelStepContext): number {
  const { state, stats, mods, diveSurgeActive, corridorBonus, primaryTargetCoord, activeSkillSpec } = ctx;
  let targetSpeed = stats.cruiseSpeed * (1 + mods.cruiseSpeedMult) * altitudeSpeedMultiplier(state.altitude01);
  const ultraW = smoothstep(0.14, 0.05, state.altitude01);
  const lowW = smoothstep(0.38, 0.16, state.altitude01);
  const highW = smoothstep(0.62, 0.92, state.altitude01);
  targetSpeed *= 1 + mods.ultraLowSpeedMult * ultraW + mods.lowAltSpeedMult * lowW + mods.highAltSpeedMult * highW;
  if (activeSkillSpec?.speedFloorCruiseMult) targetSpeed = Math.max(targetSpeed, stats.cruiseSpeed * activeSkillSpec.speedFloorCruiseMult);
  if (activeSkillSpec?.speedFloorBoostMult) targetSpeed = Math.max(targetSpeed, stats.boostSpeed * activeSkillSpec.speedFloorBoostMult);
  if (diveSurgeActive) targetSpeed = Math.max(targetSpeed, stats.cruiseSpeed * (state.powerDiveFromStratosphere ? stats.diveSurgeMult * 1.2 : stats.diveSurgeMult));
  if (corridorBonus > 0) targetSpeed *= 1 + corridorBonus;
  if (state.feverActive) targetSpeed *= 1.14;
  if (mods.tailwindSpeedMult > 0 && primaryTargetCoord) {
    const toTarget = Math.atan2(primaryTargetCoord.y - state.y, primaryTargetCoord.x - state.x);
    if (Math.abs(normalizeAngle(toTarget - state.heading)) <= (28 * Math.PI) / 180) targetSpeed *= 1 + mods.tailwindSpeedMult;
  }
  return targetSpeed * ctx.statusAgg.speedMult;
}

function integratePosition(
  state: FlightState,
  stats: AircraftStats,
  step: number,
  syncSpeedFromVelocity = true
): void {
  const prevX = state.x; const prevY = state.y;
  state.x = clamp(state.x + state.vx * step, HARD_WORLD_BOUNDS.minX, HARD_WORLD_BOUNDS.maxX);
  state.y = clamp(state.y + state.vy * step, HARD_WORLD_BOUNDS.minY, HARD_WORLD_BOUNDS.maxY);
  state.distancePx += Math.hypot(state.x - prevX, state.y - prevY);
  if (syncSpeedFromVelocity) state.speed = Math.hypot(state.vx, state.vy);
  state.speedRatio = state.speed / stats.cruiseSpeed;
  state.machFactor = state.speed / 115;
  state.gForce = Math.min(9.9, 1 + Math.abs(state.angularVelocity) * (state.speed / 65));
}

/** 1. VTOL (`dragonfly-heli`): Hover, Zero-Radius 360° Pivot, Lateral Strafe, Auto-Hover & Downwash Dash. */
function stepVtolModel(ctx: FlightModelStepContext): void {
  const { state, input, stats, statusAgg, activeSkillSpec, step, steerCmd, primaryTargetCoord, events } = ctx;
  const rt = state.modelRuntime;
  rt.downwashPulseTimer = Math.max(0, rt.downwashPulseTimer - step);
  if (events.startedBoost) rt.downwashPulseTimer = 0.55;

  const distToObj = primaryTargetCoord ? Math.hypot(primaryTargetCoord.x - state.x, primaryTargetCoord.y - state.y) : Infinity;
  const climbAxis = clamp(input.climbAxis ?? 0, -1, 1);
  const isLowAlt = state.altitude01 <= 0.36;
  const nearObjective = isLowAlt && climbAxis <= 0.15 && distToObj <= 155;
  const deliberateBrake = !state.boosting && climbAxis < -0.15;
  const wantsHover = !state.boosting && !state.powerDiveActive && (nearObjective || deliberateBrake);

  const targetHover = wantsHover ? 1.0 : 0;
  state.hoverFactor01 += (targetHover - state.hoverFactor01) * (1 - Math.exp(-(wantsHover ? 5.6 : 8.5) * step));

  const pivotBoost = 1 + state.hoverFactor01 * 0.45;
  const skillTurn = activeSkillSpec && activeSkillSpec.turnMult !== 1 ? activeSkillSpec.turnMult : 1;
  const targetYaw = steerCmd * stats.turnRate * pivotBoost * skillTurn * statusAgg.turnMult;
  state.angularVelocity += (targetYaw - state.angularVelocity) * (1 - Math.exp(-stats.turnAccel * step));
  state.heading = normalizeAngle(state.heading + state.angularVelocity * step);

  const desiredBank = clamp(steerCmd * (0.48 - state.hoverFactor01 * 0.16), -1, 1);
  state.bank += (desiredBank - state.bank) * (1 - Math.exp(-14 * step));
  state.bankAngle = state.bank;

  const baseCruise = computeBaseCruiseSpeed(ctx);
  const turnCruise = baseCruise * (1 - Math.abs(steerCmd) * 0.15);
  const hoverFloor = nearObjective ? 7 : 8.5;
  let desiredForward = turnCruise * (1 - state.hoverFactor01) + hoverFloor * state.hoverFactor01;
  if (state.boosting) {
    const surgeCurve = 1 + (stats.boostCurve - 1) * 0.65 * Math.exp(-state.boostElapsed * 2.5);
    desiredForward = Math.max(baseCruise * 1.48, stats.boostSpeed * 1.15 * (1 + ctx.mods.boostSpeedMult) * surgeCurve);
  }
  const strafeSpeed = steerCmd * stats.cruiseSpeed * (state.boosting ? 0.16 : wantsHover ? 0.18 : 0.3);
  const fx = Math.cos(state.heading); const fy = Math.sin(state.heading);
  const { windVx, windVy, pushVx, pushVy } = computeWindAndBoundary(ctx);
  const goalVx = fx * desiredForward - fy * strafeSpeed + windVx * 0.45 + pushVx;
  const goalVy = fy * desiredForward + fx * strafeSpeed + windVy * 0.45 + pushVy;
  const blend = 1 - Math.exp(-(state.boosting ? 10.5 : wantsHover ? 7.2 : 7.5) * step);
  state.vx += (goalVx - state.vx) * blend;
  state.vy += (goalVy - state.vy) * blend;

  state.rotorSpinRad = (state.rotorSpinRad + step * (22 + (state.boosting ? 18 : 0) + state.hoverFactor01 * 6)) % (Math.PI * 2);
  state.visualSlipAngle = clamp(steerCmd * 0.14 * state.hoverFactor01, -0.25, 0.25);
  state.mechanicCharge01 = state.boosting ? 1 : state.hoverFactor01;
  state.mechanicStage = state.boosting ? 2 : state.hoverFactor01 > 0.55 ? 1 : 0;
  state.mechanicActive = state.boosting || state.hoverFactor01 > 0.55 || rt.downwashPulseTimer > 0;
  state.mechanicLabelZh = state.boosting ? '倾转矢量冲刺' : state.hoverFactor01 > 0.55 ? (nearObjective ? '目标自动悬停' : '共轴稳悬') : null;
  integratePosition(state, stats, step);
}

/** 2. Drift-Slingshot (`maglev-dart`): 3-Stage Power Slide Charge + Slingshot Launch + Magnetic Rail-Lock. */
function stepDriftSlingshotModel(ctx: FlightModelStepContext): void {
  const { state, stats, statusAgg, activeSkillSpec, step, steerCmd, events } = ctx;
  const rt = state.modelRuntime;

  rt.slingshotTimer = Math.max(0, rt.slingshotTimer - step);
  if (rt.slingshotTimer <= 0) rt.slingshotStage = 0;
  const railLock = state.boosting && !activeSkillSpec;
  rt.railLockTimer = railLock ? rt.railLockTimer + step : 0;

  const turnAbs = Math.abs(steerCmd);
  const turnSign = turnAbs >= 0.36 ? Math.sign(steerCmd) : 0;
  const prevStage = rt.driftChargeSec >= 1.95 ? 3 : rt.driftChargeSec >= 1.15 ? 2 : rt.driftChargeSec >= 0.45 ? 1 : 0;

  if (prevStage > 0 && (turnSign === 0 || turnSign !== rt.driftSign || railLock)) {
    const mults = [1, 1.35, 1.65, 2.0];
    const durs = [0, 0.95, 1.35, 1.75];
    const refills = [0, 16, 28, 45];
    const scores = [0, 150, 350, 700];
    rt.slingshotStage = prevStage;
    rt.slingshotTimer = durs[prevStage];
    const launchSpeed = Math.max(state.speed * 1.18, stats.cruiseSpeed * mults[prevStage] * (1 + ctx.mods.cruiseSpeedMult));
    state.speed = launchSpeed;
    state.vx = Math.cos(state.heading) * launchSpeed;
    state.vy = Math.sin(state.heading) * launchSpeed;
    state.boost = Math.min(state.boostMax, state.boost + refills[prevStage]);
    if (prevStage >= 2) state.invulnTimer = Math.max(state.invulnTimer, prevStage === 3 ? 1.4 : 0.9);
    events.driftReleaseStage = prevStage;
    events.mechanicScoreBonus = (events.mechanicScoreBonus ?? 0) + scores[prevStage];
    rt.driftHoldSec = 0; rt.driftChargeSec = 0; rt.driftSign = 0;
  } else if (!railLock && turnSign !== 0) {
    if (rt.driftSign !== turnSign) { rt.driftSign = turnSign; rt.driftHoldSec = 0; rt.driftChargeSec = 0; }
    rt.driftHoldSec += step;
    if (rt.driftHoldSec > 0.22) {
      rt.driftChargeSec = Math.min(2.2, rt.driftChargeSec + step * (0.85 + 0.45 * turnAbs + Math.min(0.45, state.speedRatio * 0.25)));
    }
  } else {
    rt.driftHoldSec = Math.max(0, rt.driftHoldSec - step * 3.5);
    rt.driftChargeSec = Math.max(0, rt.driftChargeSec - step * 2.5);
    if (rt.driftHoldSec <= 0.01) rt.driftSign = 0;
  }

  const drifting = !railLock && rt.driftHoldSec > 0.22 && rt.driftSign !== 0;
  const stage = rt.driftChargeSec >= 1.95 ? 3 : rt.driftChargeSec >= 1.15 ? 2 : rt.driftChargeSec >= 0.45 ? 1 : 0;
  const modeTurn = railLock ? 0.52 : drifting ? 1.12 : 1.0;
  const skillTurn = activeSkillSpec && activeSkillSpec.turnMult !== 1 ? activeSkillSpec.turnMult : 1;
  const targetYaw = steerCmd * stats.turnRate * modeTurn * altitudeTurnMultiplier(state.altitude01) * skillTurn * statusAgg.turnMult;
  state.angularVelocity += (targetYaw - state.angularVelocity) * (1 - Math.exp(-stats.turnAccel * step));
  state.heading = normalizeAngle(state.heading + state.angularVelocity * step);

  const desiredBank = clamp((state.angularVelocity / Math.max(0.5, stats.turnRate)) * 0.78 + steerCmd * 0.32, -1, 1);
  state.bank += (desiredBank - state.bank) * (1 - Math.exp(-15 * step));
  state.bankAngle = state.bank;

  const charge01 = clamp(rt.driftChargeSec / 1.95, 0, 1);
  const desiredSlip = drifting ? rt.driftSign * (0.44 + charge01 * 0.22) : 0;
  state.visualSlipAngle += (desiredSlip - state.visualSlipAngle) * (1 - Math.exp(-(drifting ? 11 : 14) * step));

  let targetSpeed = computeBaseCruiseSpeed(ctx);
  if (railLock) targetSpeed = Math.max(targetSpeed * 1.48, stats.boostSpeed * 1.18 * (1 + ctx.mods.boostSpeedMult));
  if (rt.slingshotTimer > 0) {
    const stageMult = rt.slingshotStage === 3 ? 2.0 : rt.slingshotStage === 2 ? 1.65 : 1.35;
    targetSpeed = Math.max(targetSpeed, stats.cruiseSpeed * stageMult * (1 + ctx.mods.cruiseSpeedMult));
  }
  if (drifting) targetSpeed *= 0.96;

  const accelRate = targetSpeed > state.speed ? stats.accel * (railLock || rt.slingshotTimer > 0 ? 2.7 : 1.2) : stats.accel * 0.92;
  state.speed += clamp(targetSpeed - state.speed, -accelRate * step, accelRate * step);

  const gripFactor = 1 - Math.exp(-(activeSkillSpec?.gripRateOverride ?? (railLock ? 24 : drifting ? 2.35 : 6.2)) * step);
  const { windVx, windVy, pushVx, pushVy } = computeWindAndBoundary(ctx);
  state.vx += (Math.cos(state.heading) * state.speed + windVx + pushVx - state.vx) * gripFactor;
  state.vy += (Math.sin(state.heading) * state.speed + windVy + pushVy - state.vy) * gripFactor;

  state.mechanicCharge01 = rt.slingshotTimer > 0 ? clamp(rt.slingshotTimer / 1.6, 0, 1) : charge01;
  state.mechanicStage = rt.slingshotTimer > 0 ? rt.slingshotStage : stage;
  state.mechanicActive = drifting || rt.slingshotTimer > 0 || railLock;
  state.mechanicLabelZh = rt.slingshotTimer > 0
    ? (rt.slingshotStage === 3 ? '紫电弹射' : rt.slingshotStage === 2 ? '鎏金弹射' : '青蓝弹射')
    : railLock ? '磁轨锁直' : stage === 3 ? '紫电满蓄' : stage === 2 ? '鎏金漂移' : drifting ? '青蓝侧滑' : null;
  integratePosition(state, stats, step, false);
}

/** 3. Charge-Blast (`rocket-pulse`): Hold Boost to Pressurize & Aim -> Release (or auto-fire at 1.45s) for Rocket Blast. */
function stepPulseBallisticModel(ctx: FlightModelStepContext): void {
  const { state, input, stats, statusAgg, activeSkillSpec, step, steerCmd, events } = ctx;
  const rt = state.modelRuntime;
  const autoSkillBurst = statusAgg.autoBoost || Boolean(activeSkillSpec?.autoBoost);

  rt.rocketBlastTimer = Math.max(0, rt.rocketBlastTimer - step);
  if (rt.rocketBlastTimer <= 0) {
    rt.rocketBlastDuration = 0;
    rt.rocketBlastPower = 0;
  }

  const baseCruise = computeBaseCruiseSpeed(ctx);
  const triggerRocketBlast = (rawCharge: number) => {
    const p = clamp(rawCharge, 0, 1);
    const isFull = p >= 0.80;
    const isMed = p >= 0.35;
    let blastMult: number;
    let dur: number;
    let boostCost: number;
    let score: number;
    if (isFull) {
      const t = (p - 0.80) / 0.20;
      blastMult = 2.15 + t * 0.10;
      dur = 1.50 + t * 0.15;
      boostCost = 24;
      score = Math.round(350 + t * 50);
      state.invulnTimer = Math.max(state.invulnTimer, 0.65);
      events.diveShockRadius = Math.max(events.diveShockRadius, 82);
      events.rocketBlastFull = true;
    } else if (isMed) {
      const t = (p - 0.35) / 0.45;
      blastMult = 1.85 + t * 0.22;
      dur = 1.10 + t * 0.30;
      boostCost = 18;
      score = Math.round(200 + t * 120);
      state.invulnTimer = Math.max(state.invulnTimer, 0.45);
    } else {
      blastMult = 1.45;
      dur = 0.65;
      boostCost = 10;
      score = 100;
    }

    if (!state.rules.infiniteBoost && !autoSkillBurst) {
      state.boost = Math.max(0, state.boost - boostCost * Math.max(0.35, 1 + ctx.mods.boostDrainMult) * statusAgg.boostDrainMult);
    }
    rt.rocketCharging = false;
    rt.rocketCharge01 = 0;
    rt.rocketHoldSec = 0;
    rt.rocketBlastTimer = dur;
    rt.rocketBlastDuration = dur;
    rt.rocketBlastPower = p;

    const launchSpeed = Math.max(
      state.speed * 1.16,
      baseCruise * blastMult * (1 + ctx.mods.boostSpeedMult * 0.5)
    );
    state.speed = launchSpeed;
    state.vx = Math.cos(state.heading) * launchSpeed;
    state.vy = Math.sin(state.heading) * launchSpeed;
    state.boostElapsed = 0;
    events.startedBoost = true;
    events.triggeredRocketBlast = true;
    events.rocketBlastPower = p;
    events.mechanicScoreBonus = (events.mechanicScoreBonus ?? 0) + score;
  };

  const canCharge = state.rules.infiniteBoost || autoSkillBurst || state.boost >= 6;
  if (autoSkillBurst) {
    rt.rocketCharging = false;
    rt.rocketCharge01 = 0;
    rt.rocketHoldSec = 0;
  } else if (input.boost && (rt.rocketCharging || (canCharge && rt.rocketBlastTimer <= 0.12))) {
    rt.rocketCharging = true;
    rt.rocketHoldSec += step;
    rt.rocketCharge01 = clamp(rt.rocketCharge01 + step / 0.62, 0, 1);
    if (rt.rocketHoldSec >= 1.20) {
      triggerRocketBlast(1.0);
    }
  } else if (!input.boost && rt.rocketCharging) {
    triggerRocketBlast(rt.rocketCharge01);
  }
  rt.prevBoostInput = input.boost;

  const blasting = rt.rocketBlastTimer > 0 || autoSkillBurst;
  state.boosting = blasting;
  if (state.rules.infiniteBoost) {
    state.boost = state.boostMax;
    state.boostElapsed = blasting ? state.boostElapsed + step : 0;
  } else if (blasting) {
    state.boostElapsed += step;
  } else {
    state.boostElapsed = 0;
    if (!rt.rocketCharging) {
      state.boost = Math.min(state.boostMax, state.boost + stats.boostRegen * 2.1 * statusAgg.boostRegenMult * step);
    }
  }

  const skillTurn = activeSkillSpec && activeSkillSpec.turnMult !== 1 ? activeSkillSpec.turnMult : 1;
  const modeTurn = rt.rocketCharging ? 1.24 : blasting ? 0.82 : 1.08;
  const targetYaw = steerCmd * stats.turnRate * modeTurn * altitudeTurnMultiplier(state.altitude01) * skillTurn * statusAgg.turnMult;
  state.angularVelocity += (targetYaw - state.angularVelocity) * (1 - Math.exp(-stats.turnAccel * step));
  state.heading = normalizeAngle(state.heading + state.angularVelocity * step);

  const desiredBank = clamp((state.angularVelocity / Math.max(0.5, stats.turnRate)) * 0.72 + steerCmd * 0.28, -1, 1);
  state.bank += (desiredBank - state.bank) * (1 - Math.exp(-12 * step));
  state.bankAngle = state.bank;

  const { windVx, windVy, pushVx, pushVy } = computeWindAndBoundary(ctx);
  if (blasting) {
    const p = autoSkillBurst ? 1.0 : rt.rocketBlastPower;
    const peakMult = p >= 0.80 ? 2.15 + ((p - 0.80) / 0.20) * 0.10 : p >= 0.35 ? 1.85 + ((p - 0.35) / 0.45) * 0.22 : 1.45;
    const rem01 = rt.rocketBlastDuration > 0 ? clamp(rt.rocketBlastTimer / rt.rocketBlastDuration, 0, 1) : 1;
    const blastSpeed = Math.max(
      baseCruise * (1 + (peakMult - 1) * (0.58 + 0.42 * rem01)),
      autoSkillBurst ? stats.boostSpeed * 1.35 : 0
    );
    const grip = 1 - Math.exp(-(activeSkillSpec?.gripRateOverride ?? 7.8) * step);
    state.vx += (Math.cos(state.heading) * blastSpeed + windVx * 0.35 + pushVx - state.vx) * grip;
    state.vy += (Math.sin(state.heading) * blastSpeed + windVy * 0.35 + pushVy - state.vy) * grip;
  } else if (rt.rocketCharging) {
    const aimFloor = baseCruise * (1 - 0.05 * rt.rocketCharge01);
    const curSpeed = Math.hypot(state.vx, state.vy);
    const targetSpeed = curSpeed > aimFloor
      ? curSpeed + (aimFloor - curSpeed) * (1 - Math.exp(-1.1 * step))
      : aimFloor;
    const grip = 1 - Math.exp(-2.4 * step);
    state.vx += (Math.cos(state.heading) * targetSpeed + windVx * 0.55 + pushVx - state.vx) * grip;
    state.vy += (Math.sin(state.heading) * targetSpeed + windVy * 0.55 + pushVy - state.vy) * grip;
  } else {
    const curSpeed = Math.max(baseCruise * 0.98, Math.hypot(state.vx, state.vy));
    const coastSpeed = curSpeed + (baseCruise * 1.02 - curSpeed) * (1 - Math.exp(-0.85 * step));
    const coastGrip = 1 - Math.exp(-5.2 * step);
    state.vx += (Math.cos(state.heading) * coastSpeed + windVx * 0.7 + pushVx - state.vx) * coastGrip;
    state.vy += (Math.sin(state.heading) * coastSpeed + windVy * 0.7 + pushVy - state.vy) * coastGrip;
  }

  const velHeading = Math.hypot(state.vx, state.vy) > 5 ? Math.atan2(state.vy, state.vx) : state.heading;
  const slipRaw = clamp(normalizeAngle(state.heading - velHeading), -0.32, 0.32);
  state.visualSlipAngle += (slipRaw - state.visualSlipAngle) * (1 - Math.exp(-12 * step));

  const blastRem01 = rt.rocketBlastDuration > 0 ? clamp(rt.rocketBlastTimer / rt.rocketBlastDuration, 0, 1) : 0;
  state.mechanicCharge01 = blasting ? (autoSkillBurst ? 1 : blastRem01) : rt.rocketCharging ? rt.rocketCharge01 : 0;
  state.mechanicStage = blasting || (rt.rocketCharging && rt.rocketCharge01 >= 0.80) ? 2 : rt.rocketCharging ? 1 : 0;
  state.mechanicActive = blasting || (rt.rocketCharging && rt.rocketCharge01 >= 0.80);
  state.mechanicLabelZh = blasting
    ? '火龙爆射'
    : rt.rocketCharging
      ? (rt.rocketCharge01 >= 0.80 ? '满压就绪' : '蓄压中')
      : '蓄压待发';
  integratePosition(state, stats, step);
}

/** 4. Ornithopter (`mech-ornithopter`): 3-Charge Active Wing-Flap Strokes + 3-Chain 鲲鹏扶摇 + Wide-Wing Glide. */
function stepOrnithopterModel(ctx: FlightModelStepContext): void {
  const { state, input, stats, statusAgg, activeSkillSpec, step, steerCmd, primaryTargetCoord, events } = ctx;
  const rt = state.modelRuntime;
  const autoSkillBurst = statusAgg.autoBoost || Boolean(activeSkillSpec?.autoBoost);

  rt.flapAutoCooldown = Math.max(0, rt.flapAutoCooldown - step);
  rt.flapStrokeTimer = Math.max(0, rt.flapStrokeTimer - step);
  rt.flapSurgeTimer = Math.max(0, rt.flapSurgeTimer - step);
  rt.kunpengBurstTimer = Math.max(0, rt.kunpengBurstTimer - step);
  rt.flapChainWindow = Math.max(0, rt.flapChainWindow - step);
  if (rt.flapChainWindow <= 0) rt.flapChainCount = 0;

  const boostPressEdge = input.boost && !rt.prevBoostInput;
  rt.prevBoostInput = input.boost;

  const hasBoostEnergy = state.rules.infiniteBoost || autoSkillBurst || state.boost >= 6;
  const wantsFlap = (boostPressEdge && rt.flapAutoCooldown <= 0.24) || (input.boost && rt.flapAutoCooldown <= 0);
  if (wantsFlap && rt.flapCharges >= 1.0 && hasBoostEnergy) {
    rt.flapCharges = Math.max(0, rt.flapCharges - 1.0);
    rt.flapAutoCooldown = 0.42;
    rt.flapStrokeTimer = 0.38;
    rt.flapChainCount = rt.flapChainWindow > 0 ? rt.flapChainCount + 1 : 1;
    rt.flapChainWindow = 1.25;

    if (!state.rules.infiniteBoost && !autoSkillBurst) {
      state.boost = Math.max(0, state.boost - 12 * Math.max(0.35, 1 + ctx.mods.boostDrainMult) * statusAgg.boostDrainMult);
    }

    const isKunpeng = rt.flapChainCount >= 3;
    const baseCruise = computeBaseCruiseSpeed(ctx);
    const boostPeak = Math.max(stats.boostSpeed, baseCruise * 1.85);
    let nextSpeed: number;
    if (isKunpeng) {
      rt.flapChainCount = 0;
      rt.flapChainWindow = 0;
      rt.kunpengBurstTimer = 1.05;
      rt.flapSurgeTimer = 1.05;
      nextSpeed = Math.max(state.speed + 60, boostPeak * 1.18);
      events.resonantFlap = true;
      events.raptorSwoop = true;
      events.diveShockRadius = Math.max(events.diveShockRadius, 76);
      events.mechanicScoreBonus = (events.mechanicScoreBonus ?? 0) + 260;
    } else {
      rt.flapSurgeTimer = rt.flapChainCount === 2 ? 0.66 : 0.62;
      const mult = rt.flapChainCount === 2 ? 1.05 : 0.96;
      nextSpeed = Math.max(state.speed + (rt.flapChainCount === 2 ? 50 : 44), boostPeak * mult);
      events.resonantFlap = true;
      events.mechanicScoreBonus = (events.mechanicScoreBonus ?? 0) + 90;
    }

    state.speed = nextSpeed;
    state.vx = state.vx * 0.22 + Math.cos(state.heading) * nextSpeed * 0.78;
    state.vy = state.vy * 0.22 + Math.sin(state.heading) * nextSpeed * 0.78;
    state.boostElapsed = 0;
    events.startedBoost = true;
  }

  // Recharge wingbeat charges & boost generously while gliding (and smoothly between held flaps)
  const rechargeRate = !input.boost ? 1.32 : (rt.flapStrokeTimer <= 0 ? 0.95 : 0.45);
  rt.flapCharges = Math.min(3, rt.flapCharges + rechargeRate * step);

  const surging = rt.flapSurgeTimer > 0 || rt.kunpengBurstTimer > 0 || autoSkillBurst;
  state.boosting = surging;
  if (state.rules.infiniteBoost) {
    state.boost = state.boostMax;
    state.boostElapsed = surging ? state.boostElapsed + step : 0;
  } else if (surging) {
    state.boostElapsed += step;
  } else {
    state.boostElapsed = 0;
    state.boost = Math.min(state.boostMax, state.boost + stats.boostRegen * 1.9 * statusAgg.boostRegenMult * step);
  }

  // Dramatic single-stroke 0->1 flap animation on each stroke, smooth settle to 0 glide posture
  if (rt.flapStrokeTimer > 0) {
    state.wingFlapPhase = clamp(1 - rt.flapStrokeTimer / 0.38, 0, 1);
  } else {
    state.wingFlapPhase = 0;
  }

  // Gentle nose pull toward nearest primary objective within 260px ahead (±45°) during flap surge
  let homingSteer = 0;
  if ((rt.flapSurgeTimer > 0 || rt.kunpengBurstTimer > 0) && primaryTargetCoord && Math.abs(steerCmd) < 0.75) {
    const d = Math.hypot(primaryTargetCoord.x - state.x, primaryTargetCoord.y - state.y);
    if (d > 20 && d <= 260) {
      const diff = normalizeAngle(Math.atan2(primaryTargetCoord.y - state.y, primaryTargetCoord.x - state.x) - state.heading);
      if (Math.abs(diff) <= Math.PI / 4) homingSteer = clamp(diff * 1.25, -0.42, 0.42);
    }
  }

  const skillTurn = activeSkillSpec && activeSkillSpec.turnMult !== 1 ? activeSkillSpec.turnMult : 1;
  const targetYaw = clamp(steerCmd + homingSteer, -1, 1) * stats.turnRate * altitudeTurnMultiplier(state.altitude01) * skillTurn * statusAgg.turnMult;
  state.angularVelocity += (targetYaw - state.angularVelocity) * (1 - Math.exp(-stats.turnAccel * step));
  state.heading = normalizeAngle(state.heading + state.angularVelocity * step);

  const desiredBank = clamp((state.angularVelocity / Math.max(0.5, stats.turnRate)) * 0.8 + steerCmd * 0.25, -1, 1);
  state.bank += (desiredBank - state.bank) * (1 - Math.exp(-14 * step));
  state.bankAngle = state.bank;

  const baseCruise = computeBaseCruiseSpeed(ctx);
  const boostPeak = Math.max(stats.boostSpeed, baseCruise * 1.85);
  let targetSpeed = baseCruise * 1.08;
  if (rt.flapSurgeTimer > 0) targetSpeed = Math.max(targetSpeed, boostPeak * 0.98);
  if (rt.kunpengBurstTimer > 0) targetSpeed = Math.max(targetSpeed, boostPeak * 1.15);
  if (autoSkillBurst) targetSpeed = Math.max(targetSpeed, stats.boostSpeed * 1.15);

  const accelRate = targetSpeed > state.speed ? stats.accel * 2.4 : stats.accel * 0.42;
  state.speed += clamp(targetSpeed - state.speed, -accelRate * step, accelRate * step);

  const gripFactor = 1 - Math.exp(-(activeSkillSpec?.gripRateOverride ?? (surging ? 12.5 : 8.5)) * step);
  const { windVx, windVy, pushVx, pushVy } = computeWindAndBoundary(ctx);
  state.vx += (Math.cos(state.heading) * state.speed + windVx * 0.72 + pushVx - state.vx) * gripFactor;
  state.vy += (Math.sin(state.heading) * state.speed + windVy * 0.72 + pushVy - state.vy) * gripFactor;

  state.visualSlipAngle = clamp(state.bank * 0.08, -0.15, 0.15);
  state.mechanicCharge01 = clamp(rt.flapCharges / 3, 0, 1);
  state.mechanicStage = Math.min(3, Math.floor(rt.flapCharges + 1e-6));
  state.mechanicActive = rt.flapStrokeTimer > 0 || rt.flapSurgeTimer > 0 || rt.kunpengBurstTimer > 0;
  state.mechanicLabelZh = rt.kunpengBurstTimer > 0
    ? '鲲鹏扶摇'
    : (rt.flapStrokeTimer > 0 || rt.flapSurgeTimer > 0)
      ? '强力振翼'
      : '展翼滑翔';
  integratePosition(state, stats, step, false);
}

/** Dispatches bespoke flight model physics; returns `false` for standard `fixed_wing`. */
export function stepCustomFlightModel(ctx: FlightModelStepContext): boolean {
  if (ctx.state.flightModel === 'vtol') { stepVtolModel(ctx); return true; }
  if (ctx.state.flightModel === 'drift_slingshot') { stepDriftSlingshotModel(ctx); return true; }
  if (ctx.state.flightModel === 'pulse_ballistic') { stepPulseBallisticModel(ctx); return true; }
  if (ctx.state.flightModel === 'ornithopter') { stepOrnithopterModel(ctx); return true; }
  return false;
}

/** Builds contextual HUD mechanic gauge strictly for the 4 special flight models (`undefined` for fixed_wing). */
export function buildFlightMechanicHud(flight: FlightState): FlightMechanicHud | undefined {
  const model = AIRCRAFT_BY_ID[flight.aircraftId]?.flightModel ?? flight.flightModel;
  if (model === 'fixed_wing') return undefined;
  if (model === 'vtol') {
    return {
      labelZh: flight.mechanicLabelZh ?? (flight.hoverFactor01 >= 0.25 ? '旋翼减速' : '共轴巡航'),
      value01: clamp(flight.mechanicCharge01, 0, 1), stage: flight.mechanicStage, maxStages: 2,
      color: flight.boosting ? '#F5C451' : '#18E0C0', hintZh: '降速/低空近目标悬停 · 加速矢量冲刺', active: flight.mechanicActive,
    };
  }
  if (model === 'drift_slingshot') {
    const color = flight.mechanicStage >= 3 ? '#C05CFF' : flight.mechanicStage === 2 ? '#F5B82E' : '#38E8F5';
    return {
      labelZh: flight.mechanicLabelZh ?? '三段漂移',
      value01: clamp(flight.mechanicCharge01, 0, 1), stage: flight.mechanicStage, maxStages: 3,
      color, hintZh: '长按转向蓄能松手弹射 · 加速锁直', active: flight.mechanicActive,
    };
  }
  if (model === 'pulse_ballistic') {
    const color = flight.mechanicStage >= 2 ? '#FFE066' : flight.mechanicStage === 1 ? '#FF8A3D' : '#FF5A26';
    return {
      labelZh: flight.mechanicLabelZh ?? '蓄压待发',
      value01: clamp(flight.mechanicCharge01, 0, 1), stage: flight.mechanicStage, maxStages: 2,
      color, hintZh: '按住空格蓄压瞄准 · 松手火箭爆射', active: flight.mechanicActive,
    };
  }
  const kunpengActive = flight.modelRuntime.kunpengBurstTimer > 0;
  return {
    labelZh: flight.mechanicLabelZh ?? '展翼滑翔',
    value01: clamp(flight.mechanicCharge01, 0, 1), stage: flight.mechanicStage, maxStages: 3,
    color: kunpengActive ? '#FFE066' : flight.mechanicActive ? '#24D8B8' : '#F5B82E',
    hintZh: '空格拍翅(3充能) · 松手展翼滑翔', active: flight.mechanicActive,
  };
}
