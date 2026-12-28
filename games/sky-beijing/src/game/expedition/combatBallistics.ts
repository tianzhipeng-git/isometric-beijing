/**
 * Mode 2 Expedition Combat Ballistics, Cone Targeting & Enemy Attack Resolution.
 * Extracted from `combatSystem.ts` to keep every module cleanly under 500 lines.
 */

import { COMBAT_CONSTANTS, assertFiniteCombat } from '../../data/expeditionCombat';
import type {
  AircraftCombatAffinity,
  AiRivalState,
  CombatProjectile,
  FlareDecoy,
  WorldCoord,
} from '../../types';
import { normalizeAngle, type FlightState } from '../physics';
import { STATUS_EFFECT_IDS, hasStatusEffect } from '../statusEffects';
import type { AiRivalSystem, RivalAttackEmission, RivalDamageResult } from './aiRivals';
import type { CrateSystem } from './crateSystem';

export interface PlayerCombatDamageEvent {
  sourceRivalId: string;
  damage: number;
  labelZh: string;
  coord: WorldCoord;
  isMissile: boolean;
  shieldAbsorbable: boolean;
}

export interface WorldEventCombatTarget {
  id: string;
  coord: WorldCoord;
  altNorm: number;
  radius: number;
}

export interface ProjectileHitCallback {
  (
    rival: AiRivalState,
    res: RivalDamageResult,
    isTailCrit: boolean,
    isHighGround: boolean,
    fromEmp: boolean
  ): void;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export function isTailAttackAngle(attackHeadingRad: number, targetHeadingRad: number): boolean {
  return Math.abs(normalizeAngle(attackHeadingRad - targetHeadingRad)) <= COMBAT_CONSTANTS.TAIL_CRIT_HALF_RAD;
}

export function findConeTarget(
  flight: Pick<FlightState, 'x' | 'y' | 'heading' | 'altitude01'>,
  rivals: readonly AiRivalState[],
  rangePx: number,
  coneHalfRad: number
): { alignedTarget: AiRivalState | null; misalignedTarget: AiRivalState | null } {
  let alignedTarget: AiRivalState | null = null;
  let bestAlignedScore = Infinity;
  let misalignedTarget: AiRivalState | null = null;
  let bestMisalignedDist = Infinity;

  for (const r of rivals) {
    if (r.behavior === 'downed') continue;
    const dx = r.coord.x - flight.x;
    const dy = r.coord.y - flight.y;
    const dist = Math.hypot(dx, dy);
    if (dist > rangePx || dist < 1) continue;
    const diff = Math.abs(normalizeAngle(Math.atan2(dy, dx) - flight.heading));
    if (diff > coneHalfRad) continue;

    if (Math.abs(flight.altitude01 - r.altNorm) <= COMBAT_CONSTANTS.ALT_ENGAGE_BAND) {
      const score = dist * (0.65 + diff);
      if (score < bestAlignedScore) {
        bestAlignedScore = score;
        alignedTarget = r;
      }
    } else if (dist < bestMisalignedDist) {
      bestMisalignedDist = dist;
      misalignedTarget = r;
    }
  }
  return { alignedTarget, misalignedTarget };
}

export function resolveEnemyAttackEmission(
  em: RivalAttackEmission,
  flight: FlightState,
  playerPhased: boolean,
  projectiles: CombatProjectile[],
  nextId: () => string,
  playerDamageEvents: PlayerCombatDamageEvent[]
): { jammerHit: boolean } {
  if (em.kind === 'burst') {
    for (const spread of [-0.09, 0, 0.09]) {
      const ang = normalizeAngle(em.angleRad + spread);
      projectiles.push({
        id: nextId(), kind: 'enemy_burst', fromPlayer: false, ownerId: em.rivalId,
        coord: { ...em.origin }, vx: Math.cos(ang) * 440, vy: Math.sin(ang) * 440,
        headingRad: ang, altNorm: em.altNorm, damage: 1, shieldDamageMult: 1,
        armorPierce: false, stunSec: 0, remainingSec: 1.25, radius: 14, color: em.color,
      });
    }
    return { jammerHit: false };
  }

  if (em.kind === 'missile' || em.kind === 'twin_missile') {
    const offsets = em.kind === 'twin_missile' ? [-0.22, 0.22] : [0];
    for (const off of offsets) {
      const ang = normalizeAngle(em.angleRad + off);
      projectiles.push({
        id: nextId(), kind: 'enemy_missile', fromPlayer: false, ownerId: em.rivalId,
        coord: { ...em.origin }, vx: Math.cos(ang) * 340, vy: Math.sin(ang) * 340,
        headingRad: ang, altNorm: em.altNorm, damage: 1, shieldDamageMult: 1,
        armorPierce: false, stunSec: 0, targetId: 'player', turnRateRad: 2.35,
        remainingSec: 3.2, radius: 16, color: em.color,
      });
    }
    return { jammerHit: false };
  }

  if (em.kind === 'flak_cone') {
    const half = em.coneHalfAngleRad ?? 0.44;
    for (let i = -2; i <= 2; i++) {
      const ang = normalizeAngle(em.angleRad + (half * i) / 2.2);
      projectiles.push({
        id: nextId(), kind: 'flak_burst', fromPlayer: false, ownerId: em.rivalId,
        coord: { ...em.origin }, vx: Math.cos(ang) * 520, vy: Math.sin(ang) * 520,
        headingRad: ang, altNorm: em.altNorm, damage: 0, shieldDamageMult: 0,
        armorPierce: false, stunSec: 0, remainingSec: Math.min(0.65, em.rangePx / 520),
        radius: 10, color: '#F5B82E',
      });
    }
    if (!playerPhased && Math.abs(flight.altitude01 - em.altNorm) <= COMBAT_CONSTANTS.ALT_ENGAGE_BAND) {
      const dx = flight.x - em.origin.x;
      const dy = flight.y - em.origin.y;
      if (Math.hypot(dx, dy) <= em.rangePx && Math.abs(normalizeAngle(Math.atan2(dy, dx) - em.angleRad)) <= half) {
        playerDamageEvents.push({
          sourceRivalId: em.rivalId, damage: 1, labelZh: '炮艇弹幕命中',
          coord: { x: flight.x, y: flight.y }, isMissile: false, shieldAbsorbable: true,
        });
      }
    }
    return { jammerHit: false };
  }

  if (em.kind === 'strafe_corridor') {
    if (!playerPhased && Math.abs(flight.altitude01 - em.altNorm) <= COMBAT_CONSTANTS.ALT_ENGAGE_BAND + 0.08) {
      const dx = flight.x - em.origin.x;
      const dy = flight.y - em.origin.y;
      const cos = Math.cos(em.angleRad);
      const sin = Math.sin(em.angleRad);
      const along = dx * cos + dy * sin;
      const across = Math.abs(-dx * sin + dy * cos);
      if (along >= 0 && along <= em.rangePx && across <= (em.widthPx ?? 74) * 0.5) {
        playerDamageEvents.push({
          sourceRivalId: em.rivalId, damage: 1, labelZh: '王牌扫射命中',
          coord: { x: flight.x, y: flight.y }, isMissile: false, shieldAbsorbable: true,
        });
      }
    }
    return { jammerHit: false };
  }

  if (em.kind === 'ecm_ring') {
    const shieldedLow = flight.altitudeTier === 'ultra_low' || flight.skimmingWater;
    if (!playerPhased && !shieldedLow && Math.hypot(flight.x - em.origin.x, flight.y - em.origin.y) <= em.rangePx) {
      return { jammerHit: true };
    }
  }
  return { jammerHit: false };
}

export function stepCombatProjectiles(params: {
  step: number;
  flight: FlightState;
  affinity: AircraftCombatAffinity;
  rivalSystem: AiRivalSystem;
  crateSystem: CrateSystem;
  projectiles: CombatProjectile[];
  flares: readonly FlareDecoy[];
  playerPhased: boolean;
  eventTarget: WorldEventCombatTarget | null;
  rng: () => number;
  onRivalHit: ProjectileHitCallback;
  playerDamageEvents: PlayerCombatDamageEvent[];
}): number {
  const {
    step, flight, affinity, rivalSystem, crateSystem, projectiles, flares,
    playerPhased, eventTarget, rng, onRivalHit, playerDamageEvents,
  } = params;
  let eventDamage = 0;
  const diveSurge = hasStatusEffect(flight.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE);

  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    p.remainingSec -= step;
    if (p.remainingSec <= 0) {
      projectiles.splice(i, 1);
      continue;
    }

    if (p.turnRateRad && p.targetId) {
      let steerTo: WorldCoord | null = null;
      if (!p.fromPlayer && p.kind === 'enemy_missile') {
        const lure = flares.find((f) => Math.hypot(f.coord.x - p.coord.x, f.coord.y - p.coord.y) <= f.radius);
        if (lure) {
          steerTo = lure.coord;
          if (Math.hypot(lure.coord.x - p.coord.x, lure.coord.y - p.coord.y) <= 28) {
            projectiles.splice(i, 1);
            continue;
          }
        } else {
          steerTo = { x: flight.x, y: flight.y };
          p.altNorm += (flight.altitude01 - p.altNorm) * (1 - Math.exp(-3 * step));
        }
      } else if (p.fromPlayer) {
        const target = rivalSystem.getRivalById(p.targetId);
        if (target && target.behavior !== 'downed') {
          steerTo = target.coord;
          p.altNorm += (target.altNorm - p.altNorm) * (1 - Math.exp(-4 * step));
        }
      }
      if (steerTo) {
        const desired = Math.atan2(steerTo.y - p.coord.y, steerTo.x - p.coord.x);
        const speed = Math.hypot(p.vx, p.vy);
        p.headingRad = normalizeAngle(
          p.headingRad + clamp(normalizeAngle(desired - p.headingRad), -p.turnRateRad * step, p.turnRateRad * step)
        );
        p.vx = Math.cos(p.headingRad) * speed;
        p.vy = Math.sin(p.headingRad) * speed;
      }
    }

    p.coord.x += p.vx * step;
    p.coord.y += p.vy * step;
    assertFiniteCombat(p.coord.x, `proj.${p.id}.x`);
    assertFiniteCombat(p.coord.y, `proj.${p.id}.y`);

    if (p.fromPlayer) {
      let consumed = false;
      for (const rival of rivalSystem.getRivals()) {
        if (rival.behavior === 'downed') continue;
        const hitR = p.radius + 26;
        if (
          (p.coord.x - rival.coord.x) ** 2 + (p.coord.y - rival.coord.y) ** 2 <= hitR * hitR &&
          Math.abs(p.altNorm - rival.altNorm) <= COMBAT_CONSTANTS.ALT_ENGAGE_BAND + 0.06
        ) {
          const isTail = isTailAttackAngle(p.headingRad, rival.headingRad);
          const isHigh = diveSurge || p.altNorm - rival.altNorm >= COMBAT_CONSTANTS.HIGH_GROUND_DELTA;
          const tailMult = isTail ? COMBAT_CONSTANTS.TAIL_CRIT_BASE_MULT + affinity.tailCritBonus : 1.0;
          const highMult = isHigh ? COMBAT_CONSTANTS.HIGH_GROUND_DAMAGE_MULT : 1.0;
          const res = rivalSystem.applyDamageToRival(rival.id, {
            damage: p.damage * tailMult * highMult,
            shieldDamageMult: p.shieldDamageMult,
            armorPierce: p.armorPierce || isHigh,
            isTailHit: isTail,
            isHighGround: isHigh,
            stunSec: p.stunSec,
            interruptTelegraph: p.kind === 'emp_beam' || p.kind === 'homing_missile',
            incomingHeadingRad: p.headingRad,
            crateSystem,
            rng,
          });
          onRivalHit(rival, res, isTail, isHigh, p.kind === 'emp_beam');
          consumed = true;
          break;
        }
      }
      if (!consumed && eventTarget) {
        const hitR = p.radius + eventTarget.radius;
        if ((p.coord.x - eventTarget.coord.x) ** 2 + (p.coord.y - eventTarget.coord.y) ** 2 <= hitR * hitR) {
          eventDamage += p.damage;
          consumed = true;
        }
      }
      if (consumed) projectiles.splice(i, 1);
    } else if (p.damage > 0 && !playerPhased) {
      const hitR = p.radius + 18;
      if (
        (p.coord.x - flight.x) ** 2 + (p.coord.y - flight.y) ** 2 <= hitR * hitR &&
        Math.abs(p.altNorm - flight.altitude01) <= COMBAT_CONSTANTS.ALT_ENGAGE_BAND
      ) {
        playerDamageEvents.push({
          sourceRivalId: p.ownerId,
          damage: p.damage,
          labelZh: p.kind === 'enemy_missile' ? '导引弹命中' : '敌机炮火命中',
          coord: { ...p.coord },
          isMissile: p.kind === 'enemy_missile',
          shieldAbsorbable: true,
        });
        projectiles.splice(i, 1);
      }
    }
  }
  return eventDamage;
}
