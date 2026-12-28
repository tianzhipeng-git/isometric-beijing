import { describe, expect, it } from 'vitest';
import { EXPEDITION_SPAWN_PROFILE } from '../../data/entities';
import { EXPEDITION_EXCLUDED_UPGRADE_IDS, EXPEDITION_UPGRADE_POOL, UPGRADES } from '../../data/upgrades';
import { MAP_CONSTANTS, type RaidDifficultyId } from '../../types';
import { EXPEDITION_RULES, EXPRESS_RULES } from '../modes/registry';
import { createFlightState, type FlightStepEvents } from '../physics';
import { aggregateModifiers, resolveExpeditionSkillOrbPickup } from '../skillSystem';
import { WorldDirector } from '../worldDirector';
import { createSeededRng, rollExpeditionRandomUpgrade, spawnAmbientEntities, type WorldEntity } from '../worldSpawner';

const EMPTY_FE: FlightStepEvents = {
  startedBoost: false, triggeredSkill: null, skillEnded: null, triggeredDiveSurge: false,
  triggeredPowerDive: false, powerDiveFromStratosphere: false, powerDiveImpact: false,
  diveShockRadius: 0, enteredUltraLow: false, enteredStratosphere: false, startedWaterSkim: false,
  waterSkimBonusReady: false, triggeredThermal: null, altitudeChanged: null, inCbdLowBoost: false, boundaryPush: false,
};

function makeTestEntity(type: WorldEntity['type'], x: number, y: number, radius = 36): WorldEntity {
  return {
    id: 9000 + Math.floor(Math.random() * 1000),
    seed: 42,
    type,
    x,
    y,
    vx: 0,
    vy: 0,
    heading: 0,
    altitudeTier: 'mid',
    altitude01: 0.5,
    radius,
    age: 0,
    grazed: false,
    collected: false,
  };
}

describe('Expedition clock cap, arcade score suppression, and aerial skill orbs', () => {
  it('does not truncate clockSec to 180s on high-difficulty Expedition raids when gaining +2s or thermal time', () => {
    const cases: Array<{ diff: RaidDifficultyId; initial: number }> = [
      { diff: 'ring_expedition', initial: 210 },
      { diff: 'classified_beijing', initial: 240 },
      { diff: 'blackout_apex', initial: 270 },
    ];

    for (const { diff, initial } of cases) {
      const start = MAP_CONSTANTS.START_COORD;
      const mods = aggregateModifiers('swallow-kite', new Map());
      mods.thermalClockBonus = 4;
      const dir = new WorldDirector('expedition', null, [], [], 'swallow-kite', {
        difficultyId: diff,
        equippedGear: [],
      });
      dir.initialize(start, mods);
      expect(dir.clockSec).toBe(initial);

      const flight = createFlightState('swallow-kite', start, 0, EXPEDITION_RULES);
      dir.entities = [makeTestEntity('slalom_gate', flight.x, flight.y, 40)];
      const evs = dir.update(0.05, flight, EMPTY_FE, mods, new Map());

      expect(evs.some((e) => e.kind === 'slalom')).toBe(true);
      expect(dir.clockSec!).toBeGreaterThan(initial + 1.5);

      const beforeThermal = dir.clockSec!;
      dir.update(0.05, flight, {
        ...EMPTY_FE,
        triggeredThermal: { id: 't1', nameZh: '公园暖流', coord: start, radius: 48, strength: 1 },
      }, mods, new Map());
      expect(dir.clockSec!).toBeGreaterThan(beforeThermal + 3.5);
    }

    // Express mode still preserves its 180s cap
    const expDir = new WorldDirector('express', null);
    expDir.initialize(MAP_CONSTANTS.START_COORD, aggregateModifiers('swallow-kite', new Map()));
    expDir.addClock(500);
    expect(expDir.clockSec).toBe(180);
  });

  it('removes arcade scoring pickups from Expedition spawn profile and suppresses fake score popups without affecting Express', () => {
    const types = EXPEDITION_SPAWN_PROFILE.ambientWeights.map((w) => w.type);
    expect(types).not.toContain('wind_token');
    expect(types).not.toContain('golden_lantern');
    expect(types).not.toContain('sky_cache');
    expect(types).toContain('sky_ring');
    expect(types).toContain('slalom_gate');
    expect(types).toContain('skill_orb');
    expect(EXPEDITION_SPAWN_PROFILE.enableOuterRingChains).toBe(false);

    // Even with extraTokensPerRoute > 0 (Orbiting Jade Shield), Expedition never spawns golden_lantern
    const modsWithShield = aggregateModifiers('swallow-kite', new Map([['orbiting-jade-shield', 1]]));
    const spawned: WorldEntity[] = [];
    const rng = createSeededRng(12345);
    let seq = 1;
    const weather = { phase: 'night' as const, nextPhase: 'night' as const, blend: 1, windX: 0, windY: 0, gustStrength: 0, lightningFlash: 0, cycleLoop: 0 };
    for (let i = 0; i < 12; i++) {
      spawnAmbientEntities(spawned, () => seq++, rng, { x: 2000, y: 2000 }, weather, modsWithShield, 1.5, false, 0, EXPEDITION_SPAWN_PROFILE);
    }
    expect(spawned.some((e) => e.type === 'wind_token' || e.type === 'golden_lantern' || e.type === 'sky_cache')).toBe(false);
    expect(spawned.some((e) => e.type === 'skill_orb')).toBe(true);

    // Expedition ring & slalom gate: functional feedback, zero arcade scoreDelta
    const start = MAP_CONSTANTS.START_COORD;
    const expMods = aggregateModifiers('swallow-kite', new Map());
    const edDir = new WorldDirector('expedition', null, [], [], 'swallow-kite', { difficultyId: 'hutong_knife', equippedGear: [] });
    edDir.initialize(start, expMods);
    const edFlight = createFlightState('swallow-kite', start, 0, EXPEDITION_RULES);
    edFlight.boost = 20;
    edDir.entities = [
      makeTestEntity('sky_ring', edFlight.x, edFlight.y, 40),
      makeTestEntity('slalom_gate', edFlight.x, edFlight.y, 40),
    ];
    const edEvs = edDir.update(0.05, edFlight, EMPTY_FE, expMods, new Map());
    const ringEv = edEvs.find((e) => e.kind === 'ring')!;
    const slalomEv = edEvs.find((e) => e.kind === 'slalom')!;
    expect(ringEv.scoreDelta).toBeUndefined();
    expect(ringEv.text).toContain('回气');
    expect(slalomEv.scoreDelta).toBeUndefined();
    expect(slalomEv.text).toContain('疾速穿门 +2.0s');
    expect(edFlight.boost).toBeGreaterThan(20);
    expect(edDir.score).toBe(0);

    // Express mode still awards arcade score normally
    const exMods = aggregateModifiers('swallow-kite', new Map());
    const exDir = new WorldDirector('express', null);
    exDir.initialize(start, exMods);
    const exFlight = createFlightState('swallow-kite', start, 0, EXPRESS_RULES);
    exDir.entities = [makeTestEntity('sky_ring', exFlight.x, exFlight.y, 40)];
    const exEvs = exDir.update(0.05, exFlight, EMPTY_FE, exMods, new Map());
    const exRing = exEvs.find((e) => e.kind === 'ring')!;
    expect(exRing.scoreDelta).toBeGreaterThan(0);
    expect(exDir.score).toBeGreaterThan(0);
  });

  it('filters Expedition skill orb pool to 17 upgrades, respects maxStacks, and applies instant effects without clobbering extraHull', () => {
    expect(UPGRADES).toHaveLength(20);
    expect(EXPEDITION_UPGRADE_POOL).toHaveLength(17);
    for (const id of ['fever-overdrive', 'express-dispatch', 'imperial-seal']) {
      expect(EXPEDITION_EXCLUDED_UPGRADE_IDS.has(id)).toBe(true);
      expect(EXPEDITION_UPGRADE_POOL.some((u) => u.id === id)).toBe(false);
    }

    // Roll respects maxStacks and returns null once all 17 are maxed
    const rng = createSeededRng(777);
    const stacks = new Map<string, number>();
    const totalMaxStacks = EXPEDITION_UPGRADE_POOL.reduce((sum, u) => sum + u.maxStacks, 0);
    for (let i = 0; i < totalMaxStacks; i++) {
      const picked = rollExpeditionRandomUpgrade(rng, stacks);
      expect(picked).not.toBeNull();
      expect(EXPEDITION_EXCLUDED_UPGRADE_IDS.has(picked!.id)).toBe(false);
      const next = (stacks.get(picked!.id) ?? 0) + 1;
      expect(next).toBeLessThanOrEqual(picked!.maxStacks);
      stacks.set(picked!.id, next);
    }
    expect(rollExpeditionRandomUpgrade(rng, stacks)).toBeNull();

    // End-to-end world collision with skill_orb in Expedition
    const start = MAP_CONSTANTS.START_COORD;
    const collected = new Map<string, number>();
    const mods = aggregateModifiers('swallow-kite', collected);
    const dir = new WorldDirector('expedition', null, [], [], 'swallow-kite', {
      difficultyId: 'ring_expedition',
      equippedGear: ['heavy_armor_coat'],
    });
    dir.initialize(start, mods);
    const flight = createFlightState('swallow-kite', start, 0, EXPEDITION_RULES);
    // First tick applies heavy_armor_coat (+1 extraHull)
    dir.update(0.05, flight, EMPTY_FE, mods, collected);
    const hullWithGear = flight.maxHull;
    expect(hullWithGear).toBe(flight.effectiveStats.maxHull + 1);

    dir.entities = [makeTestEntity('skill_orb', flight.x, flight.y, 40)];
    const evs = dir.update(0.05, flight, EMPTY_FE, mods, collected);
    const skillEv = evs.find((e) => e.kind === 'skill_pickup');
    expect(skillEv).toBeDefined();
    expect(skillEv!.upgradeId).toBeDefined();
    expect(collected.get(skillEv!.upgradeId!)).toBe(1);
    expect(dir.pendingDraft).toBe(false);
    expect(dir.activeBanner?.kind).toBe('skill');

    // Immediate effects: reinforced-fuselage stacks cleanly on top of heavy_armor_coat extraHull
    flight.hull = hullWithGear - 1;
    const rfDef = EXPEDITION_UPGRADE_POOL.find((u) => u.id === 'reinforced-fuselage')!;
    const rfStacks = new Map<string, number>();
    const rfMods = aggregateModifiers('swallow-kite', rfStacks);
    resolveExpeditionSkillOrbPickup(rfDef, flight, rfMods, rfStacks);
    expect(flight.maxHull).toBe(hullWithGear + 1);
    expect(flight.hull).toBe(hullWithGear);

    // skill-overclock syncs skill caps immediately
    const ocDef = EXPEDITION_UPGRADE_POOL.find((u) => u.id === 'skill-overclock')!;
    resolveExpeditionSkillOrbPickup(ocDef, flight, rfMods, rfStacks);
    expect(flight.skill.maxCharges).toBe(2);
    expect(flight.skill.charges).toBe(2);

    // orbiting-jade-shield grants shield immediately
    const shieldDef = EXPEDITION_UPGRADE_POOL.find((u) => u.id === 'orbiting-jade-shield')!;
    resolveExpeditionSkillOrbPickup(shieldDef, flight, rfMods, rfStacks);
    expect(flight.maxShields).toBe(1);
    expect(flight.shields).toBe(1);

    // Maxed-out fallback refills boost and refunds active skill cooldown
    flight.boost = 10;
    flight.skill.charges = 0;
    flight.skill.cooldownRemaining = flight.skill.cooldownMax;
    const preCd = flight.skill.cooldownRemaining;
    const fallback = resolveExpeditionSkillOrbPickup(null, flight, rfMods, stacks);
    expect(fallback.picked).toBeNull();
    expect(flight.boost).toBe(flight.boostMax);
    expect(flight.skill.cooldownRemaining).toBeLessThan(preCd);
  });
});
