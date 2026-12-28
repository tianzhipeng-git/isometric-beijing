/**
 * Mode 2 Tactical AI Archetype Behaviors & Telegraph Stepping.
 * Pure modular routines for the 5 non-ramming archetypes:
 * scavenger, interceptor, gunship, jammer, and ace_hunter.
 */

import { COMBAT_CONSTANTS } from '../../data/expeditionCombat';
import { CRATE_BY_TIER } from '../../data/expeditionZones';
import { LANDMARKS } from '../../data/landmarks';
import { MAP_CONSTANTS, type WorldCoord } from '../../types/core';
import type {
  ActiveCrate,
  ActiveExtractionPoint,
  AiRivalArchetype,
  AiRivalProfile,
  AiRivalState,
  CombatTelegraph,
  CombatTelegraphKind,
  HeatTier,
  LootItemDef,
} from '../../types/expedition';
import { normalizeAngle, type FlightState } from '../physics';
import type { CrateSystem } from './crateSystem';

export const RIVAL_BASE_SPEED = 112;
const TURN_RATE = 2.6;
const LOOT_SEC = 1.45;

export interface AiStolenLootEvent {
  rivalId: string;
  callsignZh: string;
  crateId: string;
  item: LootItemDef;
}

export interface RivalAttackEmission {
  rivalId: string;
  archetype: AiRivalArchetype;
  kind: 'burst' | 'missile' | 'twin_missile' | 'flak_cone' | 'strafe_corridor' | 'ecm_ring';
  origin: WorldCoord;
  angleRad: number;
  altNorm: number;
  rangePx: number;
  coneHalfAngleRad?: number;
  widthPx?: number;
  color: string;
}

export interface RivalRuntime {
  lootSec: number;
  orbitSign: number;
  orbitRad: number;
  patrolCoord: WorldCoord | null;
  extractId: string | null;
  timeSinceDamagedSec: number;
  telegraphAngleRad: number;
  telegraphOrigin: WorldCoord;
  telegraphRangePx: number;
  telegraphConeHalfRad?: number;
  telegraphWidthPx?: number;
  telegraphColor: string;
  attackPatternToggle: number;
  strafeRemainingSec: number;
  strafeAngleRad: number;
  recoveryTimerSec: number;
  temporary: boolean;
}

export interface ArchetypeStepContext {
  flight: Pick<
    FlightState,
    'x' | 'y' | 'vx' | 'vy' | 'heading' | 'altitude01'
  >;
  crateSystem: CrateSystem;
  extractionPoints: readonly ActiveExtractionPoint[];
  bountyActive: boolean;
  threatMult: number;
  lockMult: number;
  heatTier?: HeatTier;
  lastNoiseCoord?: WorldCoord | null;
  lastNoiseAgeSec?: number;
  step: number;
  rng: () => number;
  stolenByAi: AiStolenLootEvent[];
  telegraphs: CombatTelegraph[];
  emittedAttacks: RivalAttackEmission[];
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));
const distSq = (ax: number, ay: number, bx: number, by: number) => (ax - bx) ** 2 + (ay - by) ** 2;

export function clampRivalWorld(c: WorldCoord): WorldCoord {
  const b = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  return {
    x: Number.isFinite(c.x) ? clamp(c.x, b.minX, b.maxX) : MAP_CONSTANTS.START_COORD.x,
    y: Number.isFinite(c.y) ? clamp(c.y, b.minY, b.maxY) : MAP_CONSTANTS.START_COORD.y,
  };
}

export function steerRival(
  rival: AiRivalState,
  profile: AiRivalProfile,
  target: WorldCoord,
  desiredAlt: number,
  speedFactor: number,
  threatMult: number,
  step: number,
  turnRate = TURN_RATE
): void {
  const dx = target.x - rival.coord.x;
  const dy = target.y - rival.coord.y;
  if (dx * dx + dy * dy > 1e-4) {
    rival.headingRad = normalizeAngle(
      rival.headingRad + clamp(normalizeAngle(Math.atan2(dy, dx) - rival.headingRad), -turnRate * step, turnRate * step)
    );
  }
  const goalSpeed = RIVAL_BASE_SPEED * profile.speedMult * (0.9 + 0.1 * threatMult) * speedFactor;
  rival.speed = clamp(
    Number.isFinite(rival.speed) ? rival.speed + (goalSpeed - rival.speed) * (1 - Math.exp(-5 * step)) : RIVAL_BASE_SPEED,
    20,
    340
  );
  rival.coord = clampRivalWorld({
    x: rival.coord.x + Math.cos(rival.headingRad) * rival.speed * step,
    y: rival.coord.y + Math.sin(rival.headingRad) * rival.speed * step,
  });
  const goalAlt = clamp(Number.isFinite(desiredAlt) ? desiredAlt : 0.3, 0.12, 0.95);
  rival.altNorm = clamp(rival.altNorm + (goalAlt - rival.altNorm) * (1 - Math.exp(-3.5 * step)), 0.12, 0.95);
}

export function stepActiveRivalTelegraph(
  rival: AiRivalState,
  profile: AiRivalProfile,
  rt: RivalRuntime,
  ctx: ArchetypeStepContext
): void {
  const kind = rival.telegraphKind!;
  const duration =
    kind === 'flak_cone' ? 1.4 : kind === 'strafe_corridor' ? 1.35 : kind === 'ecm_ring' ? 1.3 : kind === 'missile_lock' ? 1.25 : 1.1;

  if ((kind === 'laser_sight' || kind === 'missile_lock') && rival.telegraphRemainingSec > COMBAT_CONSTANTS.PERFECT_COUNTER_WINDOW_SEC) {
    rt.telegraphAngleRad = Math.atan2(ctx.flight.y - rival.coord.y, ctx.flight.x - rival.coord.x);
  }
  if (kind !== 'strafe_corridor') rt.telegraphOrigin = { ...rival.coord };

  const aimPt = clampRivalWorld({
    x: rival.coord.x + Math.cos(rt.telegraphAngleRad) * 200,
    y: rival.coord.y + Math.sin(rt.telegraphAngleRad) * 200,
  });
  steerRival(
    rival, profile, aimPt,
    kind === 'ecm_ring' ? 0.62 : clamp(ctx.flight.altitude01, 0.18, 0.88),
    kind === 'flak_cone' ? 0.45 : 0.78, ctx.threatMult, ctx.step
  );

  rival.telegraphRemainingSec = Math.max(0, rival.telegraphRemainingSec - ctx.step);
  rival.telegraphProgress01 = clamp(1 - rival.telegraphRemainingSec / duration, 0, 1);

  if (rival.telegraphRemainingSec > 0) {
    ctx.telegraphs.push(buildTelegraphSnapshot(rival, rt, duration));
    return;
  }

  const emitKind: RivalAttackEmission['kind'] =
    kind === 'flak_cone' ? 'flak_cone'
      : kind === 'strafe_corridor' ? 'strafe_corridor'
        : kind === 'ecm_ring' ? 'ecm_ring'
          : kind === 'missile_lock' ? (rival.archetype === 'ace_hunter' ? 'twin_missile' : 'missile')
            : 'burst';

  ctx.emittedAttacks.push({
    rivalId: rival.id, archetype: rival.archetype, kind: emitKind,
    origin: { ...rt.telegraphOrigin }, angleRad: rt.telegraphAngleRad, altNorm: rival.altNorm,
    rangePx: rt.telegraphRangePx, coneHalfAngleRad: rt.telegraphConeHalfRad,
    widthPx: rt.telegraphWidthPx, color: rt.telegraphColor,
  });

  rival.telegraphKind = null;
  rival.telegraphProgress01 = 0;
  rival.telegraphRemainingSec = 0;
  if (kind === 'strafe_corridor') {
    rt.strafeRemainingSec = 0.85;
    rt.strafeAngleRad = rt.telegraphAngleRad;
    rival.behavior = 'attacking';
  } else {
    rival.behavior = 'flanking';
    rival.attackCooldownSec =
      kind === 'flak_cone' ? 2.5 : kind === 'ecm_ring' ? 4.2 : rival.archetype === 'ace_hunter' ? 2.4 : 2.9;
  }
}

export function stepRivalArchetype(
  rival: AiRivalState,
  profile: AiRivalProfile,
  rt: RivalRuntime,
  ctx: ArchetypeStepContext
): void {
  const dist = Math.hypot(ctx.flight.x - rival.coord.x, ctx.flight.y - rival.coord.y);
  if (rival.archetype === 'scavenger') {
    stepScavenger(rival, profile, rt, ctx, dist);
    return;
  }

  const aggro =
    profile.aggroRange *
    ctx.lockMult *
    (ctx.bountyActive && profile.bountyHunter ? 2.1 : ctx.heatTier === 'lockdown' ? 1.25 : 1.0);

  if (dist > aggro) {
    const hearsNoise =
      ctx.lastNoiseCoord &&
      (ctx.lastNoiseAgeSec ?? 99) < 8 &&
      Math.hypot(ctx.lastNoiseCoord.x - rival.coord.x, ctx.lastNoiseCoord.y - rival.coord.y) <= aggro * 1.3;
    if (hearsNoise && ctx.lastNoiseCoord) {
      rival.behavior = 'patrolling';
      rival.targetCoord = ctx.lastNoiseCoord;
      steerRival(rival, profile, ctx.lastNoiseCoord, 0.35, 1.05, ctx.threatMult, ctx.step);
    } else {
      stepPatrol(rival, profile, rt, ctx);
    }
    return;
  }

  if (rival.archetype === 'interceptor') stepInterceptor(rival, profile, rt, ctx, dist);
  else if (rival.archetype === 'gunship') stepGunship(rival, profile, rt, ctx, dist);
  else if (rival.archetype === 'jammer') stepJammer(rival, profile, rt, ctx, dist);
  else stepAceHunter(rival, profile, rt, ctx, dist);
}

function stepScavenger(
  rival: AiRivalState, profile: AiRivalProfile, rt: RivalRuntime, ctx: ArchetypeStepContext, playerDist: number
): void {
  const threatClose = (rival.carriedItemIds.length > 0 && playerDist < 260) || rival.hull < rival.maxHull;
  if (threatClose && playerDist < 420) {
    rival.behavior = 'fleeing';
    const away = Math.atan2(rival.coord.y - ctx.flight.y, rival.coord.x - ctx.flight.x);
    rt.orbitRad += ctx.step;
    const flee = clampRivalWorld({
      x: rival.coord.x + Math.cos(away + Math.sin(rt.orbitRad * 2.5) * 0.45) * 380,
      y: rival.coord.y + Math.sin(away + Math.sin(rt.orbitRad * 2.5) * 0.45) * 380,
    });
    rival.targetCoord = flee;
    steerRival(rival, profile, flee, 0.22, 1.24, ctx.threatMult, ctx.step);
    return;
  }

  if (rival.carriedItemIds.length >= 3 && ctx.extractionPoints.length > 0) {
    rival.behavior = 'extracting';
    rival.targetCrateId = null;
    const pad = ctx.extractionPoints.reduce((a, b) =>
      distSq(rival.coord.x, rival.coord.y, b.coord.x, b.coord.y) < distSq(rival.coord.x, rival.coord.y, a.coord.x, a.coord.y) ? b : a
    );
    rival.targetCoord = { ...pad.coord };
    steerRival(rival, profile, pad.coord, 0.2, 1.1, ctx.threatMult, ctx.step);
    if (distSq(rival.coord.x, rival.coord.y, pad.coord.x, pad.coord.y) <= pad.radius ** 2) {
      rival.carriedItemIds = [];
      rival.carryingRed = false;
      rival.behavior = 'looting';
    }
    return;
  }

  const crates = ctx.crateSystem.getCrates();
  let target: ActiveCrate | null =
    (rival.targetCrateId ? crates.find((c) => c.id === rival.targetCrateId && !c.depleted) : null) ?? null;
  if (!target) {
    let best = Infinity;
    for (const c of crates) {
      if (c.depleted) continue;
      const score = Math.hypot(rival.coord.x - c.coord.x, rival.coord.y - c.coord.y) * (c.tier === 'secret' ? 0.72 : c.tier === 'royal' ? 0.86 : 1);
      if (score < best) { best = score; target = c; }
    }
    rival.targetCrateId = target?.id ?? null;
    rt.lootSec = 0;
  }
  if (!target) { stepPatrol(rival, profile, rt, ctx); return; }

  rival.behavior = 'looting';
  rival.targetCoord = { ...target.coord };
  const lootR = Math.max(68, CRATE_BY_TIER[target.tier].searchRadius * 0.9);
  if (distSq(rival.coord.x, rival.coord.y, target.coord.x, target.coord.y) <= lootR * lootR) {
    steerRival(rival, profile, target.coord, 0.18, 0.55, ctx.threatMult, ctx.step);
    rt.lootSec += ctx.step;
    if (rt.lootSec >= LOOT_SEC) {
      rt.lootSec = 0;
      const stolen = ctx.crateSystem.stealNextItemForAi(target.id, rival.id);
      if (stolen) {
        rival.carriedItemIds.push(stolen.id);
        if (stolen.rarity === 'red') rival.carryingRed = true;
        ctx.stolenByAi.push({ rivalId: rival.id, callsignZh: rival.callsignZh, crateId: target.id, item: stolen });
      }
      if (target.depleted) rival.targetCrateId = null;
    }
  } else {
    steerRival(rival, profile, target.coord, 0.22, 1.06, ctx.threatMult, ctx.step);
  }
}

function stepInterceptor(
  rival: AiRivalState, profile: AiRivalProfile, rt: RivalRuntime, ctx: ArchetypeStepContext, dist: number
): void {
  rival.behavior = 'flanking';
  const rearAngle = normalizeAngle(ctx.flight.heading + Math.PI + rt.orbitSign * 0.42);
  const desired = dist < 175
    ? evadePoint(rival.coord, ctx.flight, 260, rt.orbitSign)
    : clampRivalWorld({ x: ctx.flight.x + Math.cos(rearAngle) * 265, y: ctx.flight.y + Math.sin(rearAngle) * 265 });
  rival.targetCoord = desired;
  steerRival(rival, profile, desired, clamp(ctx.flight.altitude01 + 0.06, 0.18, 0.85), 1.14, ctx.threatMult, ctx.step);

  const toPlayer = Math.atan2(ctx.flight.y - rival.coord.y, ctx.flight.x - rival.coord.x);
  if (rival.attackCooldownSec <= 0 && dist >= 165 && dist <= 510 && Math.abs(normalizeAngle(toPlayer - rival.headingRad)) <= 0.52) {
    const useMissile = dist >= 310;
    beginTelegraph(rival, rt, useMissile ? 'missile_lock' : 'laser_sight', useMissile ? 1.25 : 1.1, toPlayer, useMissile ? 540 : 440, useMissile ? '#FF4655' : '#FF8A54', ctx.telegraphs);
  }
}

function stepGunship(
  rival: AiRivalState, profile: AiRivalProfile, rt: RivalRuntime, ctx: ArchetypeStepContext, dist: number
): void {
  rival.behavior = 'flanking';
  const fromPlayer = Math.atan2(rival.coord.y - ctx.flight.y, rival.coord.x - ctx.flight.x);
  const standoff = dist < 190
    ? clampRivalWorld({ x: ctx.flight.x + Math.cos(fromPlayer) * 260, y: ctx.flight.y + Math.sin(fromPlayer) * 260 })
    : { x: ctx.flight.x, y: ctx.flight.y };
  rival.targetCoord = standoff;
  steerRival(rival, profile, standoff, clamp(ctx.flight.altitude01, 0.2, 0.72), dist < 210 ? 0.65 : 0.92, ctx.threatMult, ctx.step, 1.75);

  const toPlayer = Math.atan2(ctx.flight.y - rival.coord.y, ctx.flight.x - rival.coord.x);
  if (rival.attackCooldownSec <= 0 && dist <= 340 && Math.abs(normalizeAngle(toPlayer - rival.headingRad)) <= 0.55) {
    beginTelegraph(rival, rt, 'flak_cone', 1.4, toPlayer, 330, '#F5B82E', ctx.telegraphs, (25 * Math.PI) / 180);
  }
}

function stepJammer(
  rival: AiRivalState, profile: AiRivalProfile, rt: RivalRuntime, ctx: ArchetypeStepContext, dist: number
): void {
  rival.behavior = 'jamming';
  rt.orbitRad = normalizeAngle(rt.orbitRad + rt.orbitSign * 0.75 * ctx.step);
  const orbitPt = clampRivalWorld({ x: ctx.flight.x + Math.cos(rt.orbitRad) * 320, y: ctx.flight.y + Math.sin(rt.orbitRad) * 320 });
  rival.targetCoord = orbitPt;
  steerRival(rival, profile, orbitPt, 0.62, 1.05, ctx.threatMult, ctx.step);
  if (rival.attackCooldownSec <= 0 && dist <= 400) {
    beginTelegraph(rival, rt, 'ecm_ring', 1.3, rival.headingRad, 380, '#38E8F5', ctx.telegraphs);
  }
}

function stepAceHunter(
  rival: AiRivalState, profile: AiRivalProfile, rt: RivalRuntime, ctx: ArchetypeStepContext, dist: number
): void {
  if (rt.recoveryTimerSec > 0) {
    rival.behavior = 'patrolling';
    const wide = clampRivalWorld({
      x: rival.coord.x + Math.cos(rival.headingRad + rt.orbitSign * 0.6) * 280,
      y: rival.coord.y + Math.sin(rival.headingRad + rt.orbitSign * 0.6) * 280,
    });
    steerRival(rival, profile, wide, clamp(ctx.flight.altitude01, 0.22, 0.85), 0.9, ctx.threatMult, ctx.step, 1.6);
    return;
  }

  rival.behavior = 'flanking';
  const target = dist > 380 ? { x: ctx.flight.x, y: ctx.flight.y } : evadePoint(rival.coord, ctx.flight, 310, rt.orbitSign);
  rival.targetCoord = target;
  steerRival(rival, profile, target, clamp(ctx.flight.altitude01 + 0.08, 0.22, 0.9), 1.18, ctx.threatMult, ctx.step);

  const toPlayer = Math.atan2(ctx.flight.y - rival.coord.y, ctx.flight.x - rival.coord.x);
  if (rival.attackCooldownSec <= 0 && dist <= 560) {
    rt.attackPatternToggle = (rt.attackPatternToggle + 1) % 2;
    if (rt.attackPatternToggle === 0) {
      beginTelegraph(rival, rt, 'missile_lock', 1.25, toPlayer, 580, '#FF4655', ctx.telegraphs);
    } else {
      const leadAngle = Math.atan2(ctx.flight.y + ctx.flight.vy * 0.45 - rival.coord.y, ctx.flight.x + ctx.flight.vx * 0.45 - rival.coord.x);
      beginTelegraph(rival, rt, 'strafe_corridor', 1.35, leadAngle, 620, '#FF2E63', ctx.telegraphs, undefined, 74);
    }
  }
}

function stepPatrol(
  rival: AiRivalState, profile: AiRivalProfile, rt: RivalRuntime, ctx: ArchetypeStepContext
): void {
  rival.behavior = 'patrolling';
  if (rt.extractId) {
    const pad = ctx.extractionPoints.find((p) => p.id === rt.extractId);
    if (pad) {
      rt.orbitRad = normalizeAngle(rt.orbitRad + 0.48 * ctx.step);
      const pt = clampRivalWorld({ x: pad.coord.x + Math.cos(rt.orbitRad) * (pad.radius + 145), y: pad.coord.y + Math.sin(rt.orbitRad) * (pad.radius + 145) });
      rival.targetCoord = pt;
      steerRival(rival, profile, pt, 0.3, 0.9, ctx.threatMult, ctx.step);
      return;
    }
  }
  if (!rt.patrolCoord || distSq(rival.coord.x, rival.coord.y, rt.patrolCoord.x, rt.patrolCoord.y) <= 135 * 135) {
    const zone = profile.preferredZone === 'enclave' ? 'mid_ring' : profile.preferredZone;
    const pool = LANDMARKS.filter((lm) => lm.regionTier === zone);
    const list = pool.length > 0 ? pool : LANDMARKS;
    rt.patrolCoord = clampRivalWorld(list[Math.floor(ctx.rng() * list.length) % list.length].coord);
  }
  rival.targetCoord = rt.patrolCoord;
  steerRival(rival, profile, rt.patrolCoord, rival.archetype === 'jammer' ? 0.62 : 0.34, 0.95, ctx.threatMult, ctx.step);
}

function beginTelegraph(
  rival: AiRivalState, rt: RivalRuntime, kind: CombatTelegraphKind, durationSec: number,
  angleRad: number, rangePx: number, color: string, telegraphs: CombatTelegraph[],
  coneHalfAngleRad?: number, widthPx?: number
): void {
  rival.behavior = 'telegraphing';
  rival.telegraphKind = kind;
  rival.telegraphRemainingSec = durationSec;
  rival.telegraphProgress01 = 0;
  rt.telegraphAngleRad = angleRad;
  rt.telegraphOrigin = { ...rival.coord };
  rt.telegraphRangePx = rangePx;
  rt.telegraphConeHalfRad = coneHalfAngleRad;
  rt.telegraphWidthPx = widthPx;
  rt.telegraphColor = color;
  telegraphs.push(buildTelegraphSnapshot(rival, rt, durationSec));
}

function buildTelegraphSnapshot(rival: AiRivalState, rt: RivalRuntime, durationSec: number): CombatTelegraph {
  return {
    id: `tg-${rival.id}`, kind: rival.telegraphKind!, ownerId: rival.id,
    origin: { ...rt.telegraphOrigin }, angleRad: rt.telegraphAngleRad,
    coneHalfAngleRad: rt.telegraphConeHalfRad, rangePx: rt.telegraphRangePx, widthPx: rt.telegraphWidthPx,
    altNorm: rival.altNorm, progress01: rival.telegraphProgress01, remainingSec: rival.telegraphRemainingSec,
    durationSec, inCounterWindow: rival.telegraphRemainingSec <= COMBAT_CONSTANTS.PERFECT_COUNTER_WINDOW_SEC,
    color: rt.telegraphColor,
  };
}

function evadePoint(from: WorldCoord, player: WorldCoord, radius: number, sign: number): WorldCoord {
  const base = Math.atan2(from.y - player.y, from.x - player.x) + sign * 0.95;
  return clampRivalWorld({ x: player.x + Math.cos(base) * radius, y: player.y + Math.sin(base) * radius });
}
