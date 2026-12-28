/**
 * Data-driven entity movement, collision, pickup/negative-item resolution,
 * pixel-accurate Water-Skimming, Active Skill combat/vacuum fields, Magnet Tethers,
 * Chain-Lightning Aura, and Telegraph Registry execution for Cloud Wings.
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { getEntityDef, type EntityDef } from '../data/entities';
import { resolveSkin } from '../data/skins';
import { findWaterZoneAt, pointInWaterZone } from '../data/waterZones';
import type {
  HazardTelegraph, StuntId, UpgradeEffects, WaterZone, WeatherState, WorldCoord,
} from '../types';
import type { ModeRules } from './modes/types';
import { pointToSegmentDistSq } from './flightZones';
import { refundSkillCooldown, type ExternalWindForce, type FlightState } from './physics';
import { getActiveSkillSpec, getSkillSpec } from './skills/registry';
import {
  STATUS_EFFECT_IDS, addStatusEffect, aggregateStatusEffects, hasStatusEffect, type EffectPayload,
} from './statusEffects';
import { getTelegraphDef } from './telegraphs';
import { getOuterExplorationMultiplier, type WorldEntity, type WorldEvent } from './worldSpawner';

export { findWaterZoneAt, pointInWaterZone };

export interface EntityStepContext {
  rules: ModeRules;
  entities: WorldEntity[];
  telegraphs: HazardTelegraph[];
  weather: WeatherState;
  flight: FlightState;
  mods: UpgradeEffects;
  threatLevel: number;
  combo: number;
  comboTimer: number;
  comboTimerMax: number;
  clockSec: number | null;
  durationSec: number;
  feverActive: boolean;
  ringDriftTimes: number[];
  chainZapCooldown: number;
  tetherVfxCooldown: number;
  afterimageCooldown: number;
  setChainZapCooldown: (sec: number) => void;
  setTetherVfxCooldown: (sec: number) => void;
  setAfterimageCooldown: (sec: number) => void;
  addScore: (pts: number) => void;
  setCombo: (combo: number) => void;
  setComboTimer: (sec: number) => void;
  addClock: (delta: number) => void;
  recordHullHit: () => void;
  triggerStunt: (id: StuntId, events: WorldEvent[]) => void;
  pushShieldBanner: () => void;
  onSkyCacheCollected?: (x: number, y: number, events: WorldEvent[]) => void;
  onSkillOrbCollected?: (x: number, y: number, events: WorldEvent[]) => void;
}

export interface AppliedEffectResult {
  scoreAwarded: number;
  clockAwarded: number;
  outerMul: number;
  blockedByShield: boolean;
  damagedHull: boolean;
}

/**
 * Unified declarative resolver for positive pickups, negative items, and hazard hits.
 * Respects Free-Flight invincibility, Jade Shields, and outer-Beijing / Fever multipliers.
 */
export function applyEffectPayload(
  payload: EffectPayload,
  ctx: EntityStepContext,
  pos: WorldCoord,
  events: WorldEvent[],
  damageLabel?: string
): AppliedEffectResult {
  const { flight } = ctx;
  const craft = AIRCRAFT_BY_ID[flight.aircraftId];
  const skillRefund = getSkillSpec(craft.skillId).comboRefundSec;
  const outerMul = getOuterExplorationMultiplier(pos);
  const feverMul = ctx.feverActive ? 1.25 : 1.0;

  let scoreAwarded = 0;
  let clockAwarded = 0;
  let blockedByShield = false;
  let damagedHull = false;

  // 1. Hull damage path (negative hullDelta) with invulnerability & Jade Shield guards
  if (payload.hullDelta !== undefined && payload.hullDelta < 0) {
    if (ctx.rules.invulnerable) {
      return { scoreAwarded: 0, clockAwarded: 0, outerMul, blockedByShield: false, damagedHull: false };
    }
    flight.invulnTimer = 1.65;
    flight.damageBlinkTimer = flight.shields > 0 ? 0.75 : 1.65;
    if (flight.shields > 0) {
      flight.shields -= 1;
      ctx.pushShieldBanner();
      events.push({
        kind: 'shield_block', x: flight.x, y: flight.y, text: '玉盾抵挡!', color: '#68E4CD',
        soundEvent: 'shield_break', trauma: 0.28,
        vfxEvent: { kind: 'shield_shatter', x: flight.x, y: flight.y, color: '#68E4CD', intensity: 1.0 },
      });
      return { scoreAwarded: 0, clockAwarded: 0, outerMul, blockedByShield: true, damagedHull: false };
    }
    ctx.recordHullHit();
    flight.hull = Math.max(0, flight.hull + payload.hullDelta);
    damagedHull = true;
  } else if (payload.hullDelta !== undefined && payload.hullDelta > 0) {
    flight.hull = Math.min(flight.maxHull, flight.hull + payload.hullDelta);
  }

  // 2. Score
  if (!ctx.rules.suppressArcadeScore && payload.scoreBase !== undefined && payload.scoreBase !== 0) {
    const comboMul = payload.scaleByCombo === false ? 1 : Math.max(1, ctx.combo);
    const regionMul = payload.scaleByOuter === false ? 1 : outerMul;
    scoreAwarded = Math.round(payload.scoreBase * comboMul * feverMul * regionMul);
    ctx.addScore(scoreAwarded);
  }

  // 3. Boost & skill cooldown refund
  if (payload.boostDelta) {
    flight.boost = Math.max(0, Math.min(flight.boostMax, flight.boost + payload.boostDelta));
  }
  if (payload.skillRefundMult) {
    refundSkillCooldown(flight, skillRefund * payload.skillRefundMult);
  }

  // 4. Clock delta (skip negative clock penalties when invulnerable)
  if (payload.clockDelta && ctx.clockSec !== null) {
    if (payload.clockDelta > 0 || !ctx.rules.invulnerable) {
      clockAwarded = payload.clockDelta;
      ctx.addClock(clockAwarded);
    }
  }

  // 5. Combo delta / multiplier / timer
  if (payload.comboMult !== undefined) {
    ctx.setCombo(Math.floor(ctx.combo * payload.comboMult));
  }
  if (payload.comboDelta) {
    ctx.setCombo(ctx.combo + payload.comboDelta);
  }
  if (payload.resetComboTimer) {
    ctx.setComboTimer(ctx.comboTimerMax);
  } else if (payload.comboTimerDelta && ctx.combo > 0) {
    ctx.setComboTimer(Math.min(ctx.comboTimerMax, ctx.comboTimer + payload.comboTimerDelta));
  }

  // 6. Timed status effects (skip negative debuffs in Free Flight)
  if (payload.statusEffects) {
    for (const se of payload.statusEffects) {
      if (se.polarity === 'negative' && ctx.rules.invulnerable) continue;
      addStatusEffect(flight.activeEffects, se);
    }
  }

  if (damagedHull) {
    const label = damageLabel ?? '气流碰撞!';
    events.push({
      kind: 'damage', x: flight.x, y: flight.y, text: `${label} 耐久 -1`, color: '#E05B3E',
      soundEvent: 'damage', hitstopSec: 0.055, trauma: 0.62,
      vfxEvent: { kind: 'hull_hit', x: flight.x, y: flight.y, color: '#FF5A36', intensity: 1.1 },
    });
  }

  return { scoreAwarded, clockAwarded, outerMul, blockedByShield, damagedHull };
}

/** Pixel-accurate Water-Skimming scoring & ultra_low supercharged refill across all 34 water zones. */
export function resolveWaterSkimmingRewards(
  rawStep: number,
  ctx: EntityStepContext,
  waterSkimBonusReady: boolean,
  events: WorldEvent[]
): WaterZone | null {
  const { flight, mods } = ctx;
  if (flight.altitude01 > 0.3) return null;
  const zone = findWaterZoneAt(flight.x, flight.y);
  if (!zone) return null;

  const isUltraLow = flight.altitudeTier === 'ultra_low';
  if (!ctx.rules.suppressArcadeScore) {
    const outerMul = getOuterExplorationMultiplier({ x: flight.x, y: flight.y });
    const rate = isUltraLow ? 130 : 75;
    ctx.addScore(Math.round(rate * rawStep * Math.max(1, ctx.combo) * (ctx.feverActive ? 1.25 : 1) * outerMul));
  }

  if (isUltraLow) {
    flight.boost = Math.min(flight.boostMax, flight.boost + 34 * (1 + mods.waterSkimBoostMult) * rawStep);
  }
  if (ctx.combo > 0) {
    ctx.setComboTimer(Math.min(ctx.comboTimerMax, ctx.comboTimer + rawStep * (isUltraLow ? 1.7 : 1.15)));
  }
  if (waterSkimBonusReady) {
    ctx.triggerStunt(isUltraLow ? 'hutong_skimmer' : 'kunming_skim', events);
  }
  return zone;
}

export function applyDiveShockwaveToEntities(
  entities: WorldEntity[],
  flight: FlightState,
  radius: number,
  addScore: (pts: number) => void,
  events: WorldEvent[],
  fromStratosphere = false,
  suppressScore = false
): void {
  const rSq = radius * radius;
  const color = fromStratosphere ? '#B86BFF' : '#38E8D8';
  events.push({
    kind: 'vfx', x: flight.x, y: flight.y,
    vfxEvent: { kind: fromStratosphere ? 'power_dive_impact' : 'dive_shockwave', x: flight.x, y: flight.y, radius, color, intensity: fromStratosphere ? 1.5 : 1.0 },
  });
  for (const ent of entities) {
    if (ent.collected) continue;
    const def = getEntityDef(ent.type, ent.isSkyCache);
    const clearable = def.capabilities.diveClearable || (fromStratosphere && Boolean(def.capabilities.stratosphereDiveClearable));
    if (!clearable) continue;
    if ((ent.x - flight.x) ** 2 + (ent.y - flight.y) ** 2 <= rSq) {
      ent.collected = true;
      const pts = fromStratosphere ? 520 : 320;
      if (!suppressScore) addScore(pts);
      events.push({
        kind: 'shatter', x: ent.x, y: ent.y, scoreDelta: suppressScore ? undefined : pts,
        text: suppressScore ? (fromStratosphere ? '陨星破云!' : '音爆破风') : (fromStratosphere ? `+${pts} 陨星破云!` : `+${pts} 音爆破风`),
        color: fromStratosphere ? '#B86BFF' : '#3CE8F5',
        vfxEvent: { kind: 'hazard_smash', x: ent.x, y: ent.y, color: fromStratosphere ? '#B86BFF' : '#3CE8F5', intensity: fromStratosphere ? 1.25 : 0.9 },
      });
    }
  }
}

/** Updates active telegraphs via `TELEGRAPH_REGISTRY`, returning net external wind force. */
export function stepTelegraphs(
  step: number,
  ctx: EntityStepContext,
  events: WorldEvent[]
): ExternalWindForce {
  const { telegraphs, flight, weather, threatLevel } = ctx;
  const windForce: ExternalWindForce = { x: 0, y: 0 };
  const activeSkillSpec = getActiveSkillSpec(flight);
  const statusAgg = aggregateStatusEffects(flight.activeEffects);
  const playerInvuln = flight.invulnTimer > 0 || statusAgg.invuln;
  const phasedOrRam = Boolean(activeSkillSpec?.hazardImmune) || flight.altitudeTier === 'stratosphere';

  for (let i = telegraphs.length - 1; i >= 0; i--) {
    const t = telegraphs[i];
    const def = getTelegraphDef(t.kind);
    if (!t.triggered) {
      t.warnRemaining = Math.max(0, t.warnRemaining - step);
      t.charge01 = t.warnDuration > 0 ? Math.min(1, 1 - t.warnRemaining / t.warnDuration) : 1;
      if (t.warnRemaining <= 0) {
        t.triggered = true;
        const res = def.onTrigger?.(t, {
          playerX: flight.x, playerY: flight.y, playerInvuln, playerPhasedOrRam: phasedOrRam,
        });
        if (res) {
          if (res.lightningFlash) weather.lightningFlash = Math.max(weather.lightningFlash, res.lightningFlash);
          events.push({
            kind: t.kind === 'lightning_strike' ? 'lightning_strike' : 'vfx',
            x: t.x, y: t.y, soundEvent: res.soundEvent, trauma: res.trauma, vfxEvent: res.vfxEvent,
          });
          if (res.hitPlayer) {
            applyHazardDamage(ctx, res.damageLabel ?? '雷霆直击!', events);
          } else if (res.nearMissPlayer && res.nearMissStuntId) {
            const craft = AIRCRAFT_BY_ID[flight.aircraftId];
            refundSkillCooldown(flight, getSkillSpec(craft.skillId).comboRefundSec);
            ctx.triggerStunt(res.nearMissStuntId, events);
          }
        }
      }
      continue;
    }

    t.activeRemaining -= step;
    if (def.sampleForce) {
      const f = def.sampleForce(t, {
        playerX: flight.x, playerY: flight.y, playerAltTier: flight.altitudeTier, threatLevel,
      });
      windForce.x += f.x;
      windForce.y += f.y;
    }
    if (t.activeRemaining <= 0) telegraphs.splice(i, 1);
  }
  return windForce;
}

export function stepWorldEntities(
  step: number,
  ctx: EntityStepContext,
  events: WorldEvent[]
): void {
  const { entities, flight, mods } = ctx;
  const suppressScore = Boolean(ctx.rules.suppressArcadeScore);
  const craft = AIRCRAFT_BY_ID[flight.aircraftId];
  const skin = resolveSkin(flight.aircraftId, flight.skinId);
  const activeSkillSpec = getActiveSkillSpec(flight);
  const statusAgg = aggregateStatusEffects(flight.activeEffects);
  const diveSurgeActive = hasStatusEffect(flight.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE);
  const skillPower = 1 + mods.skillPowerMult;

  const craftPickupRatio = craft.handling.stats.pickupRadius > 0
    ? flight.effectiveStats.pickupRadius / craft.handling.stats.pickupRadius
    : 1;
  const pickupMult = (1 + mods.pickupRadiusMult) * craftPickupRatio;
  const baseMagnet = Math.max(76 * pickupMult, mods.magnetTetherRadius * (1 + mods.pickupRadiusMult * 0.4)) + statusAgg.magnetBonus;
  const skillMagnetRadius = activeSkillSpec?.magnetRadius ? activeSkillSpec.magnetRadius * skillPower : 0;
  const effectiveMagnet = Math.max(baseMagnet, skillMagnetRadius);
  const cullDistSq = 1550 * 1550;

  let afterCd = Math.max(0, ctx.afterimageCooldown - step);
  if ((mods.sonicAfterimage && (flight.boosting || flight.skill.isActive)) || activeSkillSpec?.sonicAfterimage) {
    if (afterCd <= 0) {
      afterCd = 0.22;
      events.push({
        kind: 'vfx', x: flight.x, y: flight.y,
        vfxEvent: { kind: 'sonic_afterimage', x: flight.x, y: flight.y, color: skin.afterimageColor, skillId: activeSkillSpec?.id, intensity: 0.9 },
      });
    }
  }
  ctx.setAfterimageCooldown(afterCd);

  let zapCd = Math.max(0, ctx.chainZapCooldown - step);
  const skillZap = activeSkillSpec?.chainZap;
  const zapRadius = Math.max(mods.chainLightningRadius, skillZap ? skillZap.radius * skillPower : 0);
  if (zapRadius > 0 && zapCd <= 0) {
    let closest: WorldEntity | null = null;
    let closestSq = zapRadius * zapRadius;
    for (const ent of entities) {
      if (ent.collected) continue;
      const def = getEntityDef(ent.type, ent.isSkyCache);
      const zappable = def.capabilities.zappable || (Boolean(skillZap?.includeStormCell) && Boolean(def.capabilities.celestialZappable));
      if (!zappable) continue;
      const dSq = (ent.x - flight.x) ** 2 + (ent.y - flight.y) ** 2;
      if (dSq < closestSq) { closestSq = dSq; closest = ent; }
    }
    if (closest) {
      zapCd = skillZap ? skillZap.cooldownSec : 0.65;
      closest.collected = true;
      const pts = skillZap ? skillZap.points : 260;
      const zapColor = skillZap ? skillZap.color : '#38E8D8';
      if (!suppressScore) ctx.addScore(pts);
      events.push({
        kind: 'shatter', x: closest.x, y: closest.y, scoreDelta: suppressScore ? undefined : pts,
        text: suppressScore ? '雷链清障' : `+${pts} 雷链清障`, color: zapColor,
        vfxEvent: { kind: 'chain_zap', x: flight.x, y: flight.y, targetX: closest.x, targetY: closest.y, color: zapColor, intensity: 1.0 },
      });
    }
  }
  ctx.setChainZapCooldown(zapCd);

  // Rail Warp instant corridor sweep: shatter hazards/storms & harvest rings/tokens along blink path
  const warpSeg = flight.modelRuntime.railWarpSegment;
  if (warpSeg) {
    flight.modelRuntime.railWarpSegment = null;
    events.push({
      kind: 'vfx', x: warpSeg.fromX, y: warpSeg.fromY,
      vfxEvent: { kind: 'chain_zap', x: warpSeg.fromX, y: warpSeg.fromY, targetX: warpSeg.toX, targetY: warpSeg.toY, color: '#38E8F5', intensity: 1.5 },
    });
    for (const ent of entities) {
      if (ent.collected) continue;
      const def = getEntityDef(ent.type, ent.isSkyCache);
      const hitR = def.role === 'pickup' ? ent.radius + 54 : ent.radius + 48;
      if (pointToSegmentDistSq(ent.x, ent.y, warpSeg.fromX, warpSeg.fromY, warpSeg.toX, warpSeg.toY) > hitR * hitR) continue;
      ent.collected = true;
      if (def.role === 'pickup') {
        resolvePickup(ent, def, ctx, events);
      } else {
        if (!suppressScore) ctx.addScore(360);
        ctx.setCombo(ctx.combo + 1);
        ctx.setComboTimer(ctx.comboTimerMax);
        events.push({
          kind: 'shatter', x: ent.x, y: ent.y, scoreDelta: suppressScore ? undefined : 360,
          text: suppressScore ? '磁轨折跃破障' : '+360 磁轨折跃', color: '#38E8F5', trauma: 0.22,
          vfxEvent: { kind: 'hazard_smash', x: ent.x, y: ent.y, color: '#38E8F5', intensity: 1.15 },
        });
      }
    }
  }

  let tetherCd = Math.max(0, ctx.tetherVfxCooldown - step);
  const vtolDownwash = flight.flightModel === 'vtol' && flight.modelRuntime.downwashPulseTimer > 0;
  const slingshotPierce = flight.flightModel === 'drift_slingshot' && flight.modelRuntime.slingshotTimer > 0 && flight.modelRuntime.slingshotStage >= 2;
  const rocketBlastPierce = flight.flightModel === 'pulse_ballistic' && flight.modelRuntime.rocketBlastTimer > 0 && flight.modelRuntime.rocketBlastPower >= 0.8;

  for (let i = entities.length - 1; i >= 0; i--) {
    const e = entities[i];
    e.age += step;
    e.x += e.vx * step;
    e.y += e.vy * step;
    if (e.collected) { entities.splice(i, 1); continue; }

    const dx = flight.x - e.x;
    const dy = flight.y - e.y;
    const distSq = dx * dx + dy * dy;
    if (distSq > cullDistSq || e.age > (e.maxAge ?? 64)) { entities.splice(i, 1); continue; }

    const dist = Math.sqrt(distSq);
    const def = getEntityDef(e.type, e.isSkyCache);

    if (def.role === 'pickup') {
      const canPull =
        def.capabilities.magnetizable &&
        def.polarity !== 'negative' &&
        (!def.capabilities.magnetNeedsTetherOrSkill || skillMagnetRadius > 0 || mods.magnetTetherRadius > 0);
      if (canPull && dist < effectiveMagnet && dist > 1) {
        const pull = (1 - dist / effectiveMagnet) * (skillMagnetRadius > 0 ? 360 : 230 * pickupMult);
        e.x += (dx / dist) * pull * step;
        e.y += (dy / dist) * pull * step;
        if (tetherCd <= 0 && (mods.magnetTetherRadius > 0 || skillMagnetRadius > 0)) {
          tetherCd = 0.14;
          events.push({
            kind: 'vfx', x: flight.x, y: flight.y,
            vfxEvent: { kind: 'magnet_tether', x: flight.x, y: flight.y, targetX: e.x, targetY: e.y, color: activeSkillSpec?.magnetTetherColor ?? '#F5B82E', intensity: 0.85 },
          });
        }
      }
      const altOk = !def.capabilities.altStrict || Math.abs(flight.altitude01 - e.altitude01) <= (def.capabilities.altTolerance ?? 0.5) || skillMagnetRadius > 0;
      const captureR = e.radius * (def.polarity === 'negative' ? 1 : skillMagnetRadius > 0 ? Math.max(1.35, pickupMult) : pickupMult);
      if (dist <= captureR && altOk) {
        e.collected = true;
        resolvePickup(e, def, ctx, events);
      }
      continue;
    }

    // VTOL rotor downwash pushes kites & pigeon flocks away during vector dash
    if (vtolDownwash && (e.type === 'kite' || e.type === 'pigeon_flock') && dist < 145 && dist > 1) {
      const push = (1 - dist / 145) * 340 * step;
      e.x -= (dx / dist) * push;
      e.y -= (dy / dist) * push;
    }

    // Active Skill hazard smashing (driven declaratively by SkillSpec.hazardShatter)
    const shatter = activeSkillSpec?.hazardShatter;
    if (shatter) {
      let hit = false;
      if (shatter.mode === 'radial_types') {
        hit = dist <= shatter.radius * skillPower && (def.capabilities.galeClearable || Boolean(shatter.types?.includes(e.type)));
      } else if (shatter.mode === 'forward_cone' && dist <= shatter.radius * skillPower) {
        const forwardDot = (-dx * Math.cos(flight.heading) - dy * Math.sin(flight.heading)) / Math.max(1, dist);
        hit = forwardDot >= 0.35 || dist <= e.radius + 28;
      } else if (shatter.mode === 'ram') {
        hit = dist <= e.radius + shatter.radius * skillPower;
      }
      if (hit) {
        e.collected = true;
        if (!suppressScore) ctx.addScore(shatter.points);
        if (shatter.clockDelta) ctx.addClock(shatter.clockDelta);
        if (shatter.addsCombo) { ctx.setCombo(ctx.combo + 1); ctx.setComboTimer(ctx.comboTimerMax); }
        const label = suppressScore ? shatter.labelZh.replace(/^\+\d+\s*/, '') : shatter.labelZh;
        events.push({
          kind: 'shatter', x: e.x, y: e.y, scoreDelta: suppressScore ? undefined : shatter.points, clockDelta: shatter.clockDelta,
          text: label, color: shatter.color, hitstopSec: shatter.hitstopSec, trauma: shatter.trauma,
          vfxEvent: { kind: 'hazard_smash', x: e.x, y: e.y, color: shatter.color, intensity: shatter.intensity ?? 1.0 },
        });
        if (shatter.triggerStunt) ctx.triggerStunt('hazard_smash', events);
        continue;
      }
    }

    // Skip collision while forming or dissipating (e.g. storm cells)
    if (e.maxAge !== undefined) {
      if ((def.spawn.fadeInSec && e.age < def.spawn.fadeInSec) || (def.spawn.fadeOutSec && e.maxAge - e.age < def.spawn.fadeOutSec)) {
        continue;
      }
    }

    // Stratosphere clears low/mid/high hazards; 3D altitude band check otherwise
    const altTol = def.capabilities.altTolerance ?? 0.28;
    if (flight.altitudeTier === 'stratosphere' || (def.capabilities.altStrict && Math.abs(flight.altitude01 - e.altitude01) > altTol)) {
      continue;
    }

    if (dist <= e.radius) {
      const canShatter = def.capabilities.shatterable && (diveSurgeActive || slingshotPierce || rocketBlastPierce || (flight.boosting && mods.boostShattersHazards));
      if (canShatter) {
        e.collected = true;
        if (!suppressScore) ctx.addScore(320);
        events.push({
          kind: 'shatter', x: e.x, y: e.y, scoreDelta: suppressScore ? undefined : 320,
          text: suppressScore ? '疾速破障' : '+320 破障', color: '#3CE8F5', trauma: 0.2,
          vfxEvent: { kind: 'hazard_smash', x: e.x, y: e.y, color: '#3CE8F5', intensity: 1.0 },
        });
      } else if (activeSkillSpec?.hazardImmune || ctx.rules.invulnerable) {
        continue;
      } else if (flight.invulnTimer <= 0 && !statusAgg.invuln) {
        e.collected = !def.capabilities.persistent;
        applyEffectPayload(def.effect ?? DEFAULT_DAMAGE_PAYLOAD, ctx, { x: e.x, y: e.y }, events, def.fx.damageLabel);
      }
    } else if (!e.grazed && dist <= e.radius + 26) {
      e.grazed = true;
      const outerMul = getOuterExplorationMultiplier({ x: e.x, y: e.y });
      const grazePts = Math.round((240 + mods.nearMissScoreBonus) * outerMul);
      const grazeBoost = 16 + mods.nearMissBoostBonus;
      if (!suppressScore) ctx.addScore(grazePts);
      flight.boost = Math.min(flight.boostMax, flight.boost + grazeBoost);
      refundSkillCooldown(flight, getSkillSpec(craft.skillId).comboRefundSec);
      if (ctx.combo > 0) ctx.setComboTimer(Math.min(ctx.comboTimerMax, ctx.comboTimer + 2.2));
      events.push({
        kind: 'near_miss', x: flight.x, y: flight.y, scoreDelta: suppressScore ? undefined : grazePts,
        text: suppressScore ? `擦肩回气 +${grazeBoost}` : `擦肩惊鸿 +${grazePts}`, color: '#3CE8F5', hitstopSec: 0.022, trauma: 0.14,
      });
      if (def.fx.grazeStuntId && flight.speed >= (def.fx.grazeMinSpeed ?? 0)) {
        ctx.triggerStunt(def.fx.grazeStuntId, events);
      }
    }
  }
  ctx.setTetherVfxCooldown(tetherCd);
}

const DEFAULT_DAMAGE_PAYLOAD: EffectPayload = {
  hullDelta: -1,
  comboMult: 0.5,
  clockDelta: -2.0,
  statusEffects: [
    { id: STATUS_EFFECT_IDS.HAZARD_SLOW, kind: 'speed_mult', polarity: 'negative', magnitude: -0.38, durationSec: 0.95 },
  ],
};

export function applyHazardDamage(
  ctx: EntityStepContext,
  label: string,
  events: WorldEvent[]
): void {
  applyEffectPayload(DEFAULT_DAMAGE_PAYLOAD, ctx, { x: ctx.flight.x, y: ctx.flight.y }, events, label);
}

function resolvePickup(e: WorldEntity, def: EntityDef, ctx: EntityStepContext, events: WorldEvent[]): void {
  if (def.type === 'skill_orb') { ctx.onSkillOrbCollected?.(e.x, e.y, events); return; }
  const { flight, mods } = ctx;
  const baseEffect = def.effect ?? {};
  const isRingLike = def.type === 'sky_ring' || def.type === 'slalom_gate';
  const boostGain = (baseEffect.boostDelta ?? 0) + (isRingLike ? mods.ringBoostBonus : 0);
  const payload: EffectPayload = {
    ...baseEffect, boostDelta: boostGain, clockDelta: (baseEffect.clockDelta ?? 0) + (isRingLike ? mods.clockOnRing : 0),
  };

  if (def.type === 'sky_cache' && payload.scoreBase !== undefined) {
    payload.scaleByCombo = false;
    payload.scoreBase = payload.scoreBase * Math.max(1, ctx.combo * 0.45 + 0.55);
  }
  const res = applyEffectPayload(payload, ctx, { x: e.x, y: e.y }, events, def.fx.damageLabel);
  if (res.damagedHull || res.blockedByShield) return;

  const suppressScore = Boolean(ctx.rules.suppressArcadeScore);
  let text: string | undefined;
  let subtext: string | undefined;
  if (suppressScore) {
    const clk = ctx.clockSec !== null && res.clockAwarded > 0 ? `+${res.clockAwarded.toFixed(1)}s` : '';
    if (def.type === 'slalom_gate') {
      text = clk ? `疾速穿门 ${clk}` : '疾速穿门';
      subtext = `回气 +${boostGain} · 技能减CD`;
    } else if (def.type === 'sky_ring') {
      text = `风环回气 +${boostGain}`;
      subtext = clk ? `${clk} · 技能减CD` : '技能减CD';
    } else {
      text = def.fx.text ?? (boostGain > 0 ? `回气 +${boostGain}` : undefined);
    }
  } else {
    const outerTag = res.outerMul > 1.0 ? `远郊 ${res.outerMul.toFixed(1)}×` : undefined;
    const prefix = def.fx.text ? `${def.fx.text} ` : '';
    text = res.scoreAwarded !== 0 ? `${prefix}${res.scoreAwarded > 0 ? '+' : ''}${res.scoreAwarded}` : def.fx.text;
    subtext =
      def.type === 'sky_cache'
        ? `${outerTag ?? '远郊秘藏'}${ctx.clockSec !== null && res.clockAwarded > 0 ? ` · +${res.clockAwarded}s` : ''}`
        : outerTag ?? (def.type === 'slalom_gate' && ctx.clockSec !== null && res.clockAwarded > 0 ? `+${res.clockAwarded.toFixed(1)}s` : undefined);
  }

  events.push({
    kind: def.fx.eventKind ?? 'token', x: e.x, y: e.y,
    scoreDelta: !suppressScore && res.scoreAwarded ? res.scoreAwarded : undefined,
    clockDelta: res.clockAwarded || undefined,
    comboStep: isRingLike || def.type === 'sky_cache' ? Math.max(1, ctx.combo) : undefined,
    text, subtext, color: def.fx.color, soundEvent: def.fx.soundEvent, trauma: def.fx.trauma, hitstopSec: def.fx.hitstopSec,
    vfxEvent: def.fx.vfxKind
      ? { kind: def.fx.vfxKind, x: e.x, y: e.y, color: def.fx.color, radius: def.type === 'sky_cache' ? 46 : undefined, intensity: def.type === 'sky_cache' ? 0.95 : 1.0 }
      : undefined,
  });

  if (def.type === 'sky_ring' && flight.boosting) {
    ctx.ringDriftTimes.push(ctx.durationSec);
    while (ctx.ringDriftTimes.length > 0 && ctx.durationSec - ctx.ringDriftTimes[0] > 6.0) ctx.ringDriftTimes.shift();
    if (ctx.ringDriftTimes.length >= 3) { ctx.ringDriftTimes.length = 0; ctx.triggerStunt('ring_drift', events); }
  } else if (def.type === 'sky_cache') {
    ctx.onSkyCacheCollected?.(e.x, e.y, events);
  }
}
