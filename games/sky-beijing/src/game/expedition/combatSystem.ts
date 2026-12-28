/**
 * Mode 2 Expedition Tactical Aerial Combat System.
 * Owns 4 Expedition weapons (heat, lock-on, altitude alignment, tail crit, high-ground armor pierce),
 * countermeasure flares & Perfect Counter (Expose), anti-skill-spam structured impact,
 * and delegates projectile/telegraph ballistics to `combatBallistics.ts`.
 */

import {
  COMBAT_CONSTANTS,
  DEFAULT_COMBAT_MODIFIERS,
  assertFiniteCombat,
  getAircraftCombatAffinity,
  getExpeditionWeaponSpec,
  getSkillCombatProfile,
} from '../../data/expeditionCombat';
import type {
  AircraftCombatAffinity,
  AircraftId,
  AiRivalState,
  CombatProjectile,
  CombatTelegraph,
  DistrictCombatMods,
  ExpeditionCombatHudState,
  ExpeditionCombatModifiers,
  ExpeditionCombatStats,
  ExpeditionWeaponDef,
  ExpeditionWeaponId,
  FlareDecoy,
  NoiseEventKind,
  WorldCoord,
} from '../../types';
import { getActiveSkillSpec } from '../skills/registry';
import { normalizeAngle, type FlightState, type FlightStepEvents } from '../physics';
import type { AiRivalSystem, RivalAttackEmission, RivalDamageResult, SmashedRivalEvent } from './aiRivals';
import {
  findConeTarget,
  isTailAttackAngle,
  resolveEnemyAttackEmission,
  stepCombatProjectiles,
  type PlayerCombatDamageEvent,
  type WorldEventCombatTarget,
} from './combatBallistics';
import type { CrateSystem } from './crateSystem';

export type { PlayerCombatDamageEvent, WorldEventCombatTarget };

export interface CombatNoiseEmission {
  kind: NoiseEventKind;
  coord: WorldCoord;
  amount: number;
}

export interface CombatHitFeedback {
  rivalId: string;
  coord: WorldCoord;
  damage: number;
  isTailCrit: boolean;
  isHighGround: boolean;
  armorDeflected: boolean;
  shieldBroken: boolean;
  interrupted: boolean;
  exposedBonus: boolean;
  fromEmp: boolean;
}

export interface CombatStepInput {
  flight: FlightState;
  flightEvents?: Partial<FlightStepEvents>;
  rivalSystem: AiRivalSystem;
  crateSystem: CrateSystem;
  emittedAttacks: readonly RivalAttackEmission[];
  activeTelegraphs: readonly CombatTelegraph[];
  districtMods?: Partial<DistrictCombatMods>;
  worldEventTarget?: WorldEventCombatTarget | null;
  playerInvulnerable?: boolean;
  rng?: () => number;
}

export interface CombatStepResult {
  hud: ExpeditionCombatHudState;
  smashedRivals: SmashedRivalEvent[];
  hitFeedbacks: CombatHitFeedback[];
  playerDamageEvents: PlayerCombatDamageEvent[];
  jammerHitPlayer: boolean;
  noiseEmissions: CombatNoiseEmission[];
  worldEventDamageDealt: number;
  firedThisTick: boolean;
}

export interface FlareTriggerResult {
  triggered: boolean;
  perfect: boolean;
  exposedRivalIds: string[];
  deflectedMissiles: number;
}

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

export class ExpeditionCombatSystem {
  readonly weapon: ExpeditionWeaponDef;
  readonly affinity: AircraftCombatAffinity;
  private readonly mods: ExpeditionCombatModifiers;

  private firing = false;
  private heat = 0;
  private readonly maxHeat: number;
  private overheated = false;
  private overheatRemainingSec = 0;
  private fireCooldownSec = 0;

  private lockTargetId: string | null = null;
  private lockProgress01 = 0;
  private altMisaligned = false;
  private altHint: 'climb' | 'dive' | null = null;

  private flareCharges: number;
  private readonly maxFlareCharges: number;
  private flareCooldownSec = 0;
  private flareActiveRemainingSec = 0;
  private incomingLockWarning = false;
  private counterWindowActive = false;
  private perfectCounterFeedbackSec = 0;
  private combatNoise01 = 0;

  private projectiles: CombatProjectile[] = [];
  private telegraphs: CombatTelegraph[] = [];
  private flares: FlareDecoy[] = [];
  private seq = 1;

  private wasSkillActive = false;
  private hitRivalsThisSkillCast = new Set<string>();
  private stats: ExpeditionCombatStats = {
    killsByArchetype: { scavenger: 0, interceptor: 0, gunship: 0, jammer: 0, ace_hunter: 0 },
    totalKills: 0, perfectCounters: 0, tailCrits: 0, highGroundHits: 0, empStuns: 0, aceDowned: 0,
  };

  constructor(
    aircraftId: AircraftId,
    weaponId: ExpeditionWeaponId = 'pulse_cannon',
    modifiers?: Partial<ExpeditionCombatModifiers>
  ) {
    this.weapon = getExpeditionWeaponSpec(weaponId);
    this.affinity = getAircraftCombatAffinity(aircraftId);
    this.mods = { ...DEFAULT_COMBAT_MODIFIERS, ...modifiers };
    this.maxHeat = 100 * this.affinity.heatCapMult;
    this.maxFlareCharges = Math.max(
      1,
      COMBAT_CONSTANTS.BASE_FLARE_CHARGES + this.affinity.extraFlares + this.mods.extraFlares
    );
    this.flareCharges = this.maxFlareCharges;
  }

  setFiring(active: boolean): void { this.firing = active; }

  addBonusFlareCharge(count = 1): void {
    this.flareCharges = Math.min(this.maxFlareCharges + 1, this.flareCharges + Math.max(0, count));
  }

  ventHeat(amount: number): void {
    this.heat = Math.max(0, this.heat - Math.max(0, amount));
    if (this.overheated && this.heat < this.maxHeat * 0.25) {
      this.overheated = false;
      this.overheatRemainingSec = 0;
    }
  }

  getProjectiles(): readonly CombatProjectile[] { return this.projectiles; }
  getTelegraphs(): readonly CombatTelegraph[] { return this.telegraphs; }
  getFlares(): readonly FlareDecoy[] { return this.flares; }
  getStats(): ExpeditionCombatStats {
    return { ...this.stats, killsByArchetype: { ...this.stats.killsByArchetype } };
  }

  getHudState(): ExpeditionCombatHudState {
    return {
      weaponId: this.weapon.id,
      weaponNameZh: this.weapon.nameZh,
      heat01: clamp(this.heat / Math.max(1, this.maxHeat), 0, 1),
      overheated: this.overheated,
      overheatRemainingSec: Math.round(this.overheatRemainingSec * 10) / 10,
      lockTargetId: this.lockTargetId,
      lockProgress01: clamp(this.lockProgress01, 0, 1),
      altMisaligned: this.altMisaligned,
      altHint: this.altHint,
      flareCharges: this.flareCharges,
      maxFlareCharges: this.maxFlareCharges,
      flareCooldown01:
        this.flareCharges >= this.maxFlareCharges
          ? 1
          : clamp(1 - this.flareCooldownSec / COMBAT_CONSTANTS.FLARE_COOLDOWN_SEC, 0, 1),
      flareActiveRemainingSec: Math.round(this.flareActiveRemainingSec * 10) / 10,
      incomingLockWarning: this.incomingLockWarning,
      counterWindowActive: this.counterWindowActive,
      perfectCounterFeedbackSec: this.perfectCounterFeedbackSec,
      combatNoise01: clamp(this.combatNoise01, 0, 1),
    };
  }

  triggerFlare(flight: FlightState, rivalSystem: AiRivalSystem): FlareTriggerResult {
    if (this.flareCharges <= 0) {
      return { triggered: false, perfect: false, exposedRivalIds: [], deflectedMissiles: 0 };
    }
    this.flareCharges -= 1;
    if (this.flareCooldownSec <= 0) this.flareCooldownSec = COMBAT_CONSTANTS.FLARE_COOLDOWN_SEC;
    this.flareActiveRemainingSec = COMBAT_CONSTANTS.FLARE_ACTIVE_SEC;

    const exposedRivalIds: string[] = [];
    let perfect = false;
    for (const tg of this.telegraphs) {
      if (tg.inCounterWindow) {
        perfect = true;
        if (rivalSystem.exposeRival(tg.ownerId)) exposedRivalIds.push(tg.ownerId);
      }
    }

    let deflectedMissiles = 0;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (p.fromPlayer || p.kind !== 'enemy_missile') continue;
      const d = Math.hypot(p.coord.x - flight.x, p.coord.y - flight.y);
      if (d <= COMBAT_CONSTANTS.FLARE_DEFLECT_RADIUS_PX * 1.45) {
        if (d <= COMBAT_CONSTANTS.PERFECT_COUNTER_MISSILE_DIST_PX) {
          perfect = true;
          if (rivalSystem.exposeRival(p.ownerId) && !exposedRivalIds.includes(p.ownerId)) exposedRivalIds.push(p.ownerId);
        }
        this.projectiles.splice(i, 1);
        deflectedMissiles += 1;
      }
    }

    const salvoPairs: readonly [number, number][] = [
      [0.42, 125],
      [0.78, 165],
      [1.18, 205],
    ];
    for (const [spread, speed] of salvoPairs) {
      for (const side of [-1, 1]) {
        const ang = normalizeAngle(flight.heading + Math.PI + side * spread);
        this.flares.push({
          id: `fl-${this.seq++}`, coord: { x: flight.x, y: flight.y },
          vx: Math.cos(ang) * speed, vy: Math.sin(ang) * speed,
          remainingSec: COMBAT_CONSTANTS.FLARE_ACTIVE_SEC, radius: COMBAT_CONSTANTS.FLARE_DEFLECT_RADIUS_PX, perfect,
        });
      }
    }

    if (perfect) {
      this.stats.perfectCounters += 1;
      this.perfectCounterFeedbackSec = 1.4;
      this.flareCooldownSec = Math.max(0, this.flareCooldownSec - COMBAT_CONSTANTS.FLARE_COOLDOWN_SEC * COMBAT_CONSTANTS.PERFECT_COUNTER_CD_REFUND);
      this.ventHeat(COMBAT_CONSTANTS.PERFECT_COUNTER_HEAT_VENT);
      flight.boost = Math.min(flight.boostMax, flight.boost + COMBAT_CONSTANTS.PERFECT_COUNTER_BOOST_BONUS);
      flight.invulnTimer = Math.max(flight.invulnTimer, 0.55);
    }
    return { triggered: true, perfect, exposedRivalIds, deflectedMissiles };
  }

  update(input: CombatStepInput, dt: number, playerDt = dt): CombatStepResult {
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.25) : 0;
    const pStep = Number.isFinite(playerDt) ? clamp(playerDt, 0, 0.25) : step;
    const rng = input.rng ?? Math.random;
    const { flight, rivalSystem, crateSystem } = input;
    const smashedRivals: SmashedRivalEvent[] = [];
    const hitFeedbacks: CombatHitFeedback[] = [];
    const playerDamageEvents: PlayerCombatDamageEvent[] = [];
    const noiseEmissions: CombatNoiseEmission[] = [];
    let jammerHitPlayer = false;
    let firedThisTick = false;

    this.telegraphs = input.activeTelegraphs.map((t) => ({ ...t, origin: { ...t.origin } }));
    this.fireCooldownSec = Math.max(0, this.fireCooldownSec - pStep);
    this.flareActiveRemainingSec = Math.max(0, this.flareActiveRemainingSec - step);
    this.perfectCounterFeedbackSec = Math.max(0, this.perfectCounterFeedbackSec - pStep);
    this.combatNoise01 = Math.max(0, this.combatNoise01 - step * 0.28);

    if (this.flareCharges < this.maxFlareCharges) {
      this.flareCooldownSec = Math.max(0, this.flareCooldownSec - pStep);
      if (this.flareCooldownSec <= 0) {
        this.flareCharges += 1;
        this.flareCooldownSec = this.flareCharges < this.maxFlareCharges ? COMBAT_CONSTANTS.FLARE_COOLDOWN_SEC : 0;
      }
    }

    const coolEnvMult = flight.skimmingWater || flight.altitude01 >= 0.82 ? COMBAT_CONSTANTS.WATER_OR_HIGH_ALT_COOL_MULT : 1.0;
    const coolRate =
      COMBAT_CONSTANTS.BASE_HEAT_COOL_PER_SEC * this.affinity.coolRateMult * this.mods.weaponCoolMult *
      (input.districtMods?.coolRateMult ?? 1.0) * coolEnvMult;
    if ((input.flightEvents?.driftReleaseStage ?? 0) > 0 && this.affinity.driftHeatVent > 0) {
      this.ventHeat(this.affinity.driftHeatVent);
    }
    if (this.overheated) {
      this.overheatRemainingSec = Math.max(0, this.overheatRemainingSec - pStep);
      this.heat = Math.max(0, this.heat - (this.maxHeat / COMBAT_CONSTANTS.OVERHEAT_LOCK_SEC) * pStep);
      if (this.overheatRemainingSec <= 0) { this.overheated = false; this.heat = 0; }
    } else if (!this.firing || this.fireCooldownSec > 0.05) {
      this.heat = Math.max(0, this.heat - coolRate * pStep);
    }

    const rangePx = this.weapon.rangePx * this.affinity.rangeMult;
    const coneHalf = (((this.weapon.coneDeg + this.affinity.coneBonusDeg) * Math.PI) / 180) * 0.5;
    const scan = findConeTarget(flight, rivalSystem.getRivals(), rangePx, coneHalf);
    this.altMisaligned = Boolean(!scan.alignedTarget && scan.misalignedTarget);
    this.altHint = scan.misalignedTarget ? (scan.misalignedTarget.altNorm > flight.altitude01 ? 'climb' : 'dive') : null;

    if (this.weapon.lockDurationSec > 0) {
      if (scan.alignedTarget) {
        if (this.lockTargetId !== scan.alignedTarget.id) {
          this.lockTargetId = scan.alignedTarget.id;
          this.lockProgress01 = 0;
        }
        const lockTime = Math.max(0.25, this.weapon.lockDurationSec * this.affinity.lockTimeMult);
        this.lockProgress01 = clamp(this.lockProgress01 + pStep / lockTime, 0, 1);
      } else {
        this.lockProgress01 = Math.max(0, this.lockProgress01 - pStep * 1.4);
        if (this.lockProgress01 <= 0) this.lockTargetId = null;
      }
    } else {
      this.lockTargetId = scan.alignedTarget?.id ?? null;
      this.lockProgress01 = scan.alignedTarget ? 1 : 0;
    }

    const canFire = this.weapon.lockDurationSec <= 0 || this.lockProgress01 >= 0.99 || (!scan.alignedTarget && !this.lockTargetId);
    if (this.firing && !this.overheated && this.fireCooldownSec <= 0 && canFire) {
      this.firePlayerWeapon(flight, scan.alignedTarget, noiseEmissions);
      firedThisTick = true;
    }

    this.stepActiveSkillAndDiveCombat(flight, input.flightEvents, rivalSystem, crateSystem, rng, smashedRivals, hitFeedbacks, noiseEmissions);

    const activeSkillSpec = getActiveSkillSpec(flight);
    const playerPhased = Boolean(input.playerInvulnerable || flight.invulnTimer > 0 || flight.rules.invulnerable || activeSkillSpec?.hazardImmune);
    for (const em of input.emittedAttacks) {
      const res = resolveEnemyAttackEmission(em, flight, playerPhased, this.projectiles, () => `ep-${this.seq++}`, playerDamageEvents);
      if (res.jammerHit) {
        jammerHitPlayer = true;
        noiseEmissions.push({ kind: 'jammer_ping', coord: { x: flight.x, y: flight.y }, amount: 14 });
      }
    }

    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i];
      f.remainingSec -= step;
      f.coord.x += f.vx * step;
      f.coord.y += f.vy * step;
      f.vx *= Math.exp(-2.8 * step);
      f.vy *= Math.exp(-2.8 * step);
      if (f.remainingSec <= 0) this.flares.splice(i, 1);
    }

    const worldEventDamageDealt = stepCombatProjectiles({
      step, flight, affinity: this.affinity, rivalSystem, crateSystem,
      projectiles: this.projectiles, flares: this.flares, playerPhased,
      eventTarget: input.worldEventTarget ?? null, rng,
      onRivalHit: (rival, res, isTail, isHigh, fromEmp) =>
        this.recordDamageOutcome(rival, res, isTail, isHigh, fromEmp, smashedRivals, hitFeedbacks, noiseEmissions),
      playerDamageEvents,
    });

    this.incomingLockWarning = this.telegraphs.length > 0 || this.projectiles.some((p) => !p.fromPlayer && p.kind === 'enemy_missile');
    this.counterWindowActive =
      this.telegraphs.some((t) => t.inCounterWindow) ||
      this.projectiles.some((p) => !p.fromPlayer && p.kind === 'enemy_missile' && Math.hypot(p.coord.x - flight.x, p.coord.y - flight.y) <= COMBAT_CONSTANTS.PERFECT_COUNTER_MISSILE_DIST_PX);

    assertFiniteCombat(this.heat, 'combat.heat');
    assertFiniteCombat(this.lockProgress01, 'combat.lockProgress01');

    return {
      hud: this.getHudState(), smashedRivals, hitFeedbacks, playerDamageEvents,
      jammerHitPlayer, noiseEmissions, worldEventDamageDealt, firedThisTick,
    };
  }

  private firePlayerWeapon(flight: FlightState, target: AiRivalState | null, noiseEmissions: CombatNoiseEmission[]): void {
    const w = this.weapon;
    this.fireCooldownSec = w.fireIntervalSec;
    this.heat = Math.min(this.maxHeat, this.heat + w.heatPerShot * this.mods.heatGainMult);
    if (this.heat >= this.maxHeat) {
      this.overheated = true;
      this.overheatRemainingSec = COMBAT_CONSTANTS.OVERHEAT_LOCK_SEC;
    }

    let fireHeading = flight.heading;
    if (target) {
      const toTarget = Math.atan2(target.coord.y - flight.y, target.coord.x - flight.x);
      const maxAssist = w.id === 'rail_lance' ? 0.12 : w.id === 'emp_disruptor' ? 0.35 : 0.22;
      fireHeading = normalizeAngle(flight.heading + clamp(normalizeAngle(toTarget - flight.heading), -maxAssist, maxAssist));
    }

    const kind = w.id === 'homing_missile' ? 'homing_missile' : w.id === 'emp_disruptor' ? 'emp_beam' : w.id === 'rail_lance' ? 'rail_slug' : 'pulse_bolt';
    const ttl = Math.max(0.35, (w.rangePx * this.affinity.rangeMult) / Math.max(100, w.projectileSpeed));
    this.projectiles.push({
      id: `p-${this.seq++}`, kind, fromPlayer: true, ownerId: 'player',
      coord: { x: flight.x + Math.cos(fireHeading) * 18, y: flight.y + Math.sin(fireHeading) * 18 },
      vx: Math.cos(fireHeading) * w.projectileSpeed, vy: Math.sin(fireHeading) * w.projectileSpeed,
      headingRad: fireHeading, altNorm: flight.altitude01,
      damage: w.damage * this.mods.damageMult,
      shieldDamageMult: w.shieldDamageMult * (w.id === 'emp_disruptor' ? this.mods.empPowerMult : 1),
      armorPierce: w.armorPierce,
      stunSec: w.stunDurationSec * (w.id === 'emp_disruptor' ? this.mods.empPowerMult : 1),
      targetId: w.id === 'homing_missile' && this.lockProgress01 >= 0.99 ? (this.lockTargetId ?? undefined) : undefined,
      turnRateRad: w.id === 'homing_missile' ? 4.4 : undefined,
      remainingSec: ttl, radius: w.id === 'emp_disruptor' ? 28 : w.id === 'homing_missile' ? 18 : 14, color: w.accentColor,
    });
    if (w.id === 'homing_missile') this.lockProgress01 = 0;

    const noiseAmt = w.noisePerShot * this.affinity.stealthMult * this.mods.stealthMult;
    this.combatNoise01 = clamp(this.combatNoise01 + noiseAmt / 30, 0, 1);
    noiseEmissions.push({
      kind: w.id === 'homing_missile' ? 'missile_launch' : w.id === 'emp_disruptor' ? 'emp_pulse' : 'weapon_fire',
      coord: { x: flight.x, y: flight.y }, amount: noiseAmt,
    });
  }

  private stepActiveSkillAndDiveCombat(
    flight: FlightState, flightEvents: Partial<FlightStepEvents> | undefined, rivalSystem: AiRivalSystem,
    crateSystem: CrateSystem, rng: () => number, smashedRivals: SmashedRivalEvent[],
    hitFeedbacks: CombatHitFeedback[], noiseEmissions: CombatNoiseEmission[]
  ): void {
    const skillActive = flight.skill.activeRemaining > 0;
    if (skillActive && !this.wasSkillActive) {
      this.hitRivalsThisSkillCast.clear();
      const spec = getSkillCombatProfile(flight.skill.id);
      const noise = spec.noiseBurst * this.affinity.stealthMult * this.mods.stealthMult;
      this.combatNoise01 = clamp(this.combatNoise01 + noise / 28, 0, 1);
      noiseEmissions.push({ kind: 'active_skill', coord: { x: flight.x, y: flight.y }, amount: noise });
    } else if (!skillActive && this.wasSkillActive) {
      this.hitRivalsThisSkillCast.clear();
    }
    this.wasSkillActive = skillActive;

    if (skillActive) {
      const spec = getSkillCombatProfile(flight.skill.id);
      for (const rival of rivalSystem.getRivals()) {
        if (rival.behavior === 'downed' || this.hitRivalsThisSkillCast.has(rival.id)) continue;
        if (Math.hypot(rival.coord.x - flight.x, rival.coord.y - flight.y) > spec.radiusPx || Math.abs(flight.altitude01 - rival.altNorm) > 0.45) continue;
        this.hitRivalsThisSkillCast.add(rival.id);
        const hitAngle = Math.atan2(rival.coord.y - flight.y, rival.coord.x - flight.x);
        const isTail = isTailAttackAngle(hitAngle, rival.headingRad);
        const res = rivalSystem.applyDamageToRival(rival.id, {
          damage: spec.damage, shieldDamageMult: spec.shieldDamageMult, armorPierce: spec.armorPierce,
          isTailHit: isTail, stunSec: spec.stunSec, interruptTelegraph: spec.interruptsTelegraph,
          incomingHeadingRad: hitAngle, crateSystem, rng,
        });
        this.recordDamageOutcome(rival, res, isTail, false, false, smashedRivals, hitFeedbacks, noiseEmissions);
      }
    }

    if (flightEvents?.powerDiveImpact) {
      const diveR = Math.max(125, flightEvents.diveShockRadius ?? 135);
      for (const rival of rivalSystem.getRivals()) {
        if (rival.behavior === 'downed' || Math.hypot(rival.coord.x - flight.x, rival.coord.y - flight.y) > diveR) continue;
        const res = rivalSystem.applyDamageToRival(rival.id, {
          damage: 2.5, shieldDamageMult: 1.5, armorPierce: true, isHighGround: true,
          stunSec: 1.4, interruptTelegraph: true, crateSystem, rng,
        });
        this.recordDamageOutcome(rival, res, false, true, false, smashedRivals, hitFeedbacks, noiseEmissions);
      }
    }
  }

  private recordDamageOutcome(
    rival: AiRivalState, res: RivalDamageResult, isTailCrit: boolean, isHighGround: boolean,
    fromEmp: boolean, smashedRivals: SmashedRivalEvent[], hitFeedbacks: CombatHitFeedback[], noiseEmissions: CombatNoiseEmission[]
  ): void {
    if (!res.hit) return;
    if (isTailCrit) this.stats.tailCrits += 1;
    if (isHighGround) this.stats.highGroundHits += 1;
    if (fromEmp && (res.interruptedTelegraph || res.shieldBroken || rival.stunTimerSec > 0)) this.stats.empStuns += 1;
    hitFeedbacks.push({
      rivalId: rival.id, coord: { ...rival.coord }, damage: res.hullDamage + res.shieldAbsorbed,
      isTailCrit, isHighGround, armorDeflected: res.armorDeflected, shieldBroken: res.shieldBroken,
      interrupted: res.interruptedTelegraph, exposedBonus: res.exposedBonus, fromEmp,
    });
    if (res.downed) {
      smashedRivals.push(res.downed);
      this.stats.totalKills += 1;
      this.stats.killsByArchetype[res.downed.archetype] += 1;
      if (res.downed.archetype === 'ace_hunter') this.stats.aceDowned += 1;
      noiseEmissions.push({ kind: 'rival_takedown', coord: { ...res.downed.coord }, amount: 12 });
    }
  }
}
