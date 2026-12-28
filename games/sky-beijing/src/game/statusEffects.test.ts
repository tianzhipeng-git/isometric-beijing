import { describe, expect, it } from 'vitest';
import {
  ENTITY_CATALOG,
  EXPRESS_SPAWN_PROFILE,
  FREE_FLIGHT_SPAWN_PROFILE,
  getEntityDef,
  pickWeightedSpawnType,
  type SpawnWeightEntry,
} from '../data/entities';
import { getModeDef } from './modes/registry';
import { aggregateModifiers, createFlightState, stepFlightPhysics } from './physics';
import {
  STATUS_EFFECT_IDS,
  addStatusEffect,
  aggregateStatusEffects,
  clearNegativeStatusEffects,
  getStatusEffectRemaining,
  stepStatusEffects,
  type ActiveEffect,
} from './statusEffects';
import { getTelegraphDef } from './telegraphs';
import { applyEffectPayload, type EntityStepContext } from './worldCollisions';
import { clampToSpawnBounds, createSeededRng, type WorldEvent } from './worldSpawner';

describe('StatusEffects pipeline', () => {
  it('adds, refreshes, aggregates, clamps, and expires timed buffs & debuffs', () => {
    const effects: ActiveEffect[] = [];
    addStatusEffect(effects, {
      id: STATUS_EFFECT_IDS.HAZARD_SLOW,
      kind: 'speed_mult',
      polarity: 'negative',
      magnitude: -0.38,
      durationSec: 1.0,
    });
    addStatusEffect(effects, {
      id: 'tailwind_orb',
      kind: 'speed_mult',
      polarity: 'positive',
      magnitude: 0.25,
      durationSec: 2.0,
    });
    addStatusEffect(effects, {
      id: 'magnet_surge',
      kind: 'magnet_bonus',
      polarity: 'positive',
      magnitude: 90,
      durationSec: 1.5,
    });
    addStatusEffect(effects, {
      id: 'downdraft_curse',
      kind: 'alt_force',
      polarity: 'negative',
      magnitude: -0.4,
      durationSec: 1.0,
    });

    const agg = aggregateStatusEffects(effects);
    expect(agg.speedMult).toBeCloseTo(0.87, 3);
    expect(agg.magnetBonus).toBe(90);
    expect(agg.altForce).toBeCloseTo(-0.4, 3);

    // ignoreNegative skips negative debuffs while preserving positive buffs
    const skillAgg = aggregateStatusEffects(effects, { ignoreNegative: true });
    expect(skillAgg.speedMult).toBeCloseTo(1.25, 3);
    expect(skillAgg.altForce).toBe(0);

    // Refreshing extends remaining duration without duplicating entries
    addStatusEffect(effects, {
      id: STATUS_EFFECT_IDS.HAZARD_SLOW,
      kind: 'speed_mult',
      polarity: 'negative',
      magnitude: -0.38,
      durationSec: 1.5,
    });
    expect(effects.filter((e) => e.id === STATUS_EFFECT_IDS.HAZARD_SLOW)).toHaveLength(1);
    expect(getStatusEffectRemaining(effects, STATUS_EFFECT_IDS.HAZARD_SLOW)).toBeCloseTo(1.5, 3);

    // Stepping expires finished effects cleanly
    stepStatusEffects(effects, 1.6);
    expect(getStatusEffectRemaining(effects, STATUS_EFFECT_IDS.HAZARD_SLOW)).toBe(0);
    expect(getStatusEffectRemaining(effects, 'tailwind_orb')).toBeCloseTo(0.4, 3);

    // Extreme negative slow clamps safely at 0.25x (never zero or negative)
    addStatusEffect(effects, {
      id: 'heavy_drag',
      kind: 'speed_mult',
      polarity: 'negative',
      magnitude: -2.0,
      durationSec: 1.0,
    });
    expect(aggregateStatusEffects(effects).speedMult).toBe(0.25);

    clearNegativeStatusEffects(effects);
    expect(effects.every((e) => e.polarity === 'positive')).toBe(true);
  });

  it('applies control_invert and alt_force cleanly in stepFlightPhysics without NaN', () => {
    const flight = createFlightState('swallow-kite');
    const mods = aggregateModifiers('swallow-kite', new Map());
    const weather = {
      phase: 'noon' as const, nextPhase: 'noon' as const, blend: 1,
      windX: 0, windY: 0, gustStrength: 0, lightningFlash: 0, cycleLoop: 0,
    };
    const startAlt = flight.altitude01;
    const startHeading = flight.heading;

    addStatusEffect(flight.activeEffects, {
      id: 'test_invert',
      kind: 'control_invert',
      polarity: 'negative',
      magnitude: 1,
      durationSec: 1.0,
    });
    addStatusEffect(flight.activeEffects, {
      id: 'test_downdraft',
      kind: 'alt_force',
      polarity: 'negative',
      magnitude: -0.5,
      durationSec: 1.0,
    });

    stepFlightPhysics(
      flight,
      { steer: 1, boost: false, climbEdge: false, diveEdge: false },
      weather,
      mods,
      0.05
    );
    expect(flight.heading).toBeLessThan(startHeading); // inverted right steer turns left
    expect(flight.altitude01).toBeLessThan(startAlt);
    expect(Number.isFinite(flight.speed)).toBe(true);
    expect(Number.isFinite(flight.altitude01)).toBe(true);
  });
});

describe('ENTITY_CATALOG, SpawnProfile & TELEGRAPH_REGISTRY', () => {
  it('guarantees negative-polarity entities are never magnetizable and sky_cache resolves first-class', () => {
    for (const def of Object.values(ENTITY_CATALOG)) {
      if (def.polarity === 'negative') {
        expect(def.capabilities.magnetizable).toBe(false);
      }
    }
    expect(getEntityDef('sky_cache').type).toBe('sky_cache');
    expect(getEntityDef('golden_lantern', true).type).toBe('sky_cache');
    expect(FREE_FLIGHT_SPAWN_PROFILE.telegraphs).toHaveLength(0);
    expect(EXPRESS_SPAWN_PROFILE.ambientWeights.length).toBeGreaterThanOrEqual(8);
  });

  it('pickWeightedSpawnType honors minThreat, outerWeightMult, and weatherPhases', () => {
    const entries: SpawnWeightEntry[] = [
      { type: 'wind_token', weight: 10 },
      { type: 'sky_cache', weight: 0, outerWeightMult: 10 },
      { type: 'slalom_gate', weight: 100, minThreat: 2.0 },
      { type: 'storm_cell', weight: 10, weatherPhases: ['storm'], weatherWeightMult: 50 },
    ];
    const rng = createSeededRng(42);
    // Low threat + noon: slalom_gate filtered out, storm_cell not boosted
    const calmCounts: Record<string, number> = {};
    for (let i = 0; i < 200; i++) {
      const t = pickWeightedSpawnType(entries, rng, { outer: false, weatherPhase: 'noon', threatLevel: 1.0 });
      if (t) calmCounts[t] = (calmCounts[t] ?? 0) + 1;
    }
    expect(calmCounts.slalom_gate ?? 0).toBe(0);

    // Storm weather massively boosts storm_cell
    let stormHits = 0;
    for (let i = 0; i < 200; i++) {
      const t = pickWeightedSpawnType(entries, rng, { outer: false, weatherPhase: 'storm', threatLevel: 1.0 });
      if (t === 'storm_cell') stormHits += 1;
    }
    expect(stormHits).toBeGreaterThan(170);
  });

  it('applyEffectPayload protects Free Flight from negative payloads and respects Jade Shields', () => {
    const flight = createFlightState('swallow-kite');
    flight.shields = 1;
    let score = 0;
    let combo = 4;
    let clock = 50;
    let hits = 0;
    const events: WorldEvent[] = [];

    const makeCtx = (mode: 'express' | 'free-flight'): EntityStepContext => ({
      rules: getModeDef(mode).rules,
      entities: [],
      telegraphs: [],
      weather: { phase: 'noon', nextPhase: 'noon', blend: 1, windX: 0, windY: 0, gustStrength: 0, lightningFlash: 0, cycleLoop: 0 },
      flight,
      mods: aggregateModifiers('swallow-kite', new Map()),
      threatLevel: 1,
      combo,
      comboTimer: 10,
      comboTimerMax: 14,
      clockSec: clock,
      durationSec: 10,
      feverActive: false,
      ringDriftTimes: [],
      chainZapCooldown: 0,
      tetherVfxCooldown: 0,
      afterimageCooldown: 0,
      setChainZapCooldown: () => undefined,
      setTetherVfxCooldown: () => undefined,
      setAfterimageCooldown: () => undefined,
      addScore: (p) => { score += p; },
      setCombo: (c) => { combo = c; },
      setComboTimer: () => undefined,
      addClock: (d) => { clock += d; },
      recordHullHit: () => { hits += 1; },
      triggerStunt: () => undefined,
      pushShieldBanner: () => undefined,
    });

    // Free Flight ignores negative hull/clock/debuff
    const ffRes = applyEffectPayload(
      ENTITY_CATALOG.kite.effect!,
      makeCtx('free-flight'),
      { x: flight.x, y: flight.y },
      events
    );
    expect(ffRes.damagedHull).toBe(false);
    expect(flight.shields).toBe(1);
    expect(flight.activeEffects).toHaveLength(0);

    // Express with shield blocks hit without hull damage
    const shieldRes = applyEffectPayload(
      ENTITY_CATALOG.kite.effect!,
      makeCtx('express'),
      { x: flight.x, y: flight.y },
      events
    );
    expect(shieldRes.blockedByShield).toBe(true);
    expect(flight.shields).toBe(0);
    expect(hits).toBe(0);

    // Express without shield deals hull damage and applies hazard_slow status effect
    const hitRes = applyEffectPayload(
      ENTITY_CATALOG.kite.effect!,
      makeCtx('express'),
      { x: flight.x, y: flight.y },
      events
    );
    expect(hitRes.damagedHull).toBe(true);
    expect(hits).toBe(1);
    expect(combo).toBe(2);
    expect(getStatusEffectRemaining(flight.activeEffects, STATUS_EFFECT_IDS.HAZARD_SLOW)).toBeGreaterThan(0);

    // Positive pickup grants score & boost
    applyEffectPayload(ENTITY_CATALOG.sky_ring.effect!, makeCtx('express'), { x: flight.x, y: flight.y }, events);
    expect(score).toBeGreaterThan(0);
  });

  it('TELEGRAPH_REGISTRY creates, triggers lightning, and samples crosswind forces', () => {
    const rng = createSeededRng(7);
    const lightningDef = getTelegraphDef('lightning_strike');
    const strike = lightningDef.create({
      nextId: () => 1, rng, x: 7280, y: 10420, vx: 0, vy: 0, heading: 0, clampBounds: clampToSpawnBounds,
    });
    const trig = lightningDef.onTrigger!(strike, {
      playerX: strike.x, playerY: strike.y, playerInvuln: false, playerPhasedOrRam: false,
    });
    expect(trig.hitPlayer).toBe(true);

    const gustDef = getTelegraphDef('crosswind_gust');
    const gust = gustDef.create({
      nextId: () => 2, rng, x: 7280, y: 10420, vx: 0, vy: 0, heading: 0, clampBounds: clampToSpawnBounds,
    });
    const force = gustDef.sampleForce!(gust, {
      playerX: gust.x, playerY: gust.y, playerAltTier: 'mid', threatLevel: 1.5,
    });
    expect(Math.hypot(force.x, force.y)).toBeGreaterThan(50);

    const stratoForce = gustDef.sampleForce!(gust, {
      playerX: gust.x, playerY: gust.y, playerAltTier: 'stratosphere', threatLevel: 1.5,
    });
    expect(stratoForce).toEqual({ x: 0, y: 0 });
  });
});
