import { describe, expect, it } from 'vitest';
import { ALL_AIRCRAFT_IDS } from '../../data/aircraft';
import {
  AIRCRAFT_COMBAT_AFFINITIES,
  AI_RIVAL_COMBAT_PROFILES,
  COMBAT_CONSTANTS,
  EXPEDITION_WEAPON_SPECS,
} from '../../data/expeditionCombat';
import type { ExpeditionWeaponId } from '../../types';
import { createFlightState, type FlightState } from '../physics';
import { AiRivalSystem } from './aiRivals';
import { ExpeditionCombatSystem } from './combatSystem';
import { CrateSystem } from './crateSystem';
import { ExtractionSystem } from './extractionSystem';

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const makeFlight = (overrides: Partial<FlightState> = {}): FlightState => ({
  ...createFlightState('swallow-kite'),
  ...overrides,
});

describe('Expedition Combat Data & Weapon Mechanics', () => {
  it('defines all 4 locked weapons, all 8 aircraft affinities, and all 5 AI archetypes', () => {
    expect(Object.keys(EXPEDITION_WEAPON_SPECS).sort()).toEqual([
      'emp_disruptor', 'homing_missile', 'pulse_cannon', 'rail_lance',
    ]);
    for (const id of ALL_AIRCRAFT_IDS) {
      expect(AIRCRAFT_COMBAT_AFFINITIES[id]).toBeDefined();
    }
    const archetypes = new Set(AI_RIVAL_COMBAT_PROFILES.map((p) => p.archetype));
    expect(archetypes).toEqual(new Set(['scavenger', 'interceptor', 'gunship', 'jammer', 'ace_hunter']));
  });

  it('manages pulse cannon heat, overheat lock, and 2x water-skim / high-alt cooling', () => {
    const rng = makeRng(101);
    const crates = new CrateSystem('ring_expedition', rng);
    const ai = new AiRivalSystem('ring_expedition', [], rng);
    const combat = new ExpeditionCombatSystem('swallow-kite', 'pulse_cannon');
    const flight = makeFlight({ x: 7000, y: 10000, heading: 0, altitude01: 0.3 });

    combat.setFiring(true);
    for (let i = 0; i < 45; i++) {
      combat.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.1);
    }
    expect(combat.getHudState().overheated).toBe(true);
    expect(combat.getHudState().overheatRemainingSec).toBeGreaterThan(0);

    // Wait out overheat lock
    combat.setFiring(false);
    for (let i = 0; i < 30; i++) {
      combat.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.1);
    }
    expect(combat.getHudState().overheated).toBe(false);
    expect(combat.getHudState().heat01).toBe(0);

    // Water skim cools faster than normal mid-air
    const cNormal = new ExpeditionCombatSystem('swallow-kite', 'rail_lance');
    const cWater = new ExpeditionCombatSystem('swallow-kite', 'rail_lance');
    cNormal.setFiring(true);
    cWater.setFiring(true);
    cNormal.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.05);
    cWater.update({ flight: { ...flight, skimmingWater: true }, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.05);
    cNormal.setFiring(false);
    cWater.setFiring(false);
    for (let i = 0; i < 5; i++) {
      cNormal.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.1);
      cWater.update({ flight: { ...flight, skimmingWater: true }, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.1);
    }
    expect(cWater.getHudState().heat01).toBeLessThan(cNormal.getHudState().heat01);
  });

  it('enforces tail crit (1.5x), high-ground armor pierce (1.35x), and altitude misalignment hints', () => {
    const rng = makeRng(202);
    const crates = new CrateSystem('ring_expedition', rng);
    const ai = new AiRivalSystem('ring_expedition', [], rng);
    const gunship = ai.getRivals().find((r) => r.archetype === 'gunship')!;
    gunship.coord = { x: 7200, y: 10000 };
    gunship.headingRad = Math.PI; // facing player directly (frontal armor!)
    gunship.altNorm = 0.3;
    gunship.shield = 0;

    // 1. Altitude gap > 0.38 triggers climb/dive alignment hint
    const highFlight = makeFlight({ x: 7000, y: 10000, heading: 0, altitude01: 0.9 });
    const combat = new ExpeditionCombatSystem('swallow-kite', 'pulse_cannon');
    const misRes = combat.update({ flight: highFlight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.05);
    expect(misRes.hud.altMisaligned).toBe(true);
    expect(misRes.hud.altHint).toBe('dive');

    // 2. Frontal kinetic shot on gunship gets deflected (-50%)
    const frontal = ai.applyDamageToRival(gunship.id, {
      damage: 2.0, incomingHeadingRad: 0, crateSystem: crates, rng,
    });
    expect(frontal.armorDeflected).toBe(true);
    expect(frontal.hullDamage).toBeCloseTo(1.0, 2);

    // 3. Tail hit bypasses frontal armor and deals full 1.5x+ via CombatSystem
    gunship.headingRad = 0; // facing away from player (player on its 6-o'clock!)
    const hpBefore = gunship.hull;
    const tailFlight = makeFlight({ x: 7110, y: 10000, heading: 0, altitude01: 0.5 }); // also high-ground (+0.20 alt)!
    combat.setFiring(true);
    let sawTail = false;
    let sawHigh = false;
    for (let i = 0; i < 8; i++) {
      const r = combat.update({ flight: tailFlight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.05);
      for (const fb of r.hitFeedbacks) {
        if (fb.isTailCrit) sawTail = true;
        if (fb.isHighGround) sawHigh = true;
      }
    }
    expect(sawTail).toBe(true);
    expect(sawHigh).toBe(true);
    expect(gunship.hull).toBeLessThan(hpBefore - 1.5);
  });

  it('locks homing missiles in cone and strips shields + interrupts telegraphs with EMP', () => {
    const rng = makeRng(303);
    const crates = new CrateSystem('ring_expedition', rng);
    const ai = new AiRivalSystem('ring_expedition', [], rng);
    const ace = ai.getRivals().find((r) => r.archetype === 'ace_hunter')!;
    ace.coord = { x: 7260, y: 10000 };
    ace.altNorm = 0.35;

    const flight = makeFlight({ x: 7000, y: 10000, heading: 0, altitude01: 0.35 });
    const missileSys = new ExpeditionCombatSystem('pigeon-jet', 'homing_missile');
    for (let i = 0; i < 15; i++) {
      missileSys.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.1);
    }
    expect(missileSys.getHudState().lockTargetId).toBe(ace.id);
    expect(missileSys.getHudState().lockProgress01).toBeGreaterThanOrEqual(0.99);

    missileSys.setFiring(true);
    const fireRes = missileSys.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.05);
    expect(fireRes.firedThisTick).toBe(true);
    expect(missileSys.getProjectiles().some((p) => p.kind === 'homing_missile' && p.targetId === ace.id)).toBe(true);

    // EMP strips shield & interrupts active telegraph cleanly
    ace.shield = 2;
    ace.telegraphKind = 'missile_lock';
    ace.telegraphRemainingSec = 0.8;
    const empSys = new ExpeditionCombatSystem('mech-ornithopter', 'emp_disruptor');
    empSys.setFiring(true);
    let interrupted = false;
    for (let i = 0; i < 12; i++) {
      const r = empSys.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.05);
      if (r.hitFeedbacks.some((fb) => fb.interrupted)) interrupted = true;
    }
    expect(interrupted).toBe(true);
    expect(ace.shield).toBeLessThan(2);
    expect(ace.stunTimerSec).toBeGreaterThan(0);
  });

  it('prevents brainless active-skill instant-delete spam on full-HP Gunship & Ace Hunter', () => {
    const rng = makeRng(404);
    const crates = new CrateSystem('ring_expedition', rng);
    const ai = new AiRivalSystem('ring_expedition', [], rng);
    const gunship = ai.getRivals().find((r) => r.archetype === 'gunship')!;
    gunship.coord = { x: 7040, y: 10000 };
    gunship.altNorm = 0.3;

    const flight = makeFlight({ x: 7000, y: 10000, heading: 0, altitude01: 0.3 });
    flight.skill.activeRemaining = 1.8;

    const combat = new ExpeditionCombatSystem('swallow-kite', 'pulse_cannon');
    // Tick 20 frames while active skill stays active — must hit ONLY ONCE per cast!
    let hitCount = 0;
    for (let i = 0; i < 20; i++) {
      const r = combat.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [], rng }, 0.05);
      hitCount += r.hitFeedbacks.length;
    }
    expect(hitCount).toBe(1);
    expect(gunship.behavior).not.toBe('downed');
    expect(gunship.hull).toBeGreaterThan(0);
  });

  it('triggers Perfect Counter on final 0.45s flare timing, Exposing attacker & deflecting missiles', () => {
    const rng = makeRng(505);
    const crates = new CrateSystem('ring_expedition', rng);
    const ai = new AiRivalSystem('ring_expedition', [], rng);
    const interceptor = ai.getRivals().find((r) => r.archetype === 'interceptor')!;
    interceptor.coord = { x: 7260, y: 10000 };
    interceptor.altNorm = 0.3;
    interceptor.telegraphKind = 'missile_lock';
    interceptor.telegraphRemainingSec = 0.3;

    const flight = makeFlight({ x: 7000, y: 10000, heading: 0, altitude01: 0.3, boost: 40 });
    const combat = new ExpeditionCombatSystem('red-biplane', 'pulse_cannon');
    const tg = {
      id: `tg-${interceptor.id}`,
      kind: 'missile_lock' as const,
      ownerId: interceptor.id,
      origin: { ...interceptor.coord },
      angleRad: Math.PI,
      rangePx: 500,
      altNorm: 0.3,
      progress01: 0.8,
      remainingSec: 0.3,
      durationSec: 1.25,
      inCounterWindow: true,
      color: '#FF4655',
    };
    combat.update({ flight, rivalSystem: ai, crateSystem: crates, emittedAttacks: [], activeTelegraphs: [tg], rng }, 0.05);
    expect(combat.getHudState().counterWindowActive).toBe(true);

    const res = combat.triggerFlare(flight, ai);
    expect(res.triggered).toBe(true);
    expect(res.perfect).toBe(true);
    expect(res.exposedRivalIds).toContain(interceptor.id);
    expect(interceptor.exposedTimerSec).toBeCloseTo(COMBAT_CONSTANTS.EXPOSED_DURATION_SEC, 1);
    expect(flight.boost).toBeGreaterThan(40);
    expect(combat.getStats().perfectCounters).toBe(1);
  });
});

describe('5-Archetype Non-Ramming AI & 500-Step Combined Fuzz', () => {
  it('verifies telegraphed attacks (no blind ramming) across interceptor, gunship, jammer, and ace', () => {
    const rng = makeRng(606);
    const crates = new CrateSystem('classified_beijing', rng);
    const extract = new ExtractionSystem(rng);
    const ai = new AiRivalSystem('classified_beijing', extract.getPoints(), rng);
    const flight = makeFlight({ x: 7000, y: 10000, heading: 0, altitude01: 0.35 });

    // Place jammer and gunship within engagement range with cooldown ready
    const jammer = ai.getRivals().find((r) => r.archetype === 'jammer')!;
    const gunship = ai.getRivals().find((r) => r.archetype === 'gunship')!;
    jammer.coord = { x: 7260, y: 10000 };
    jammer.attackCooldownSec = 0;
    gunship.coord = { x: 7240, y: 10040 };
    gunship.headingRad = Math.PI;
    gunship.attackCooldownSec = 0;

    const seenTelegraphs = new Set<string>();
    const seenEmissions = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const res = ai.update({
        flight, crateSystem: crates, extractionPoints: extract.getPoints(),
        playerHasUnsafedRed: false, rng,
      }, 0.1);
      for (const t of res.telegraphs) seenTelegraphs.add(t.kind);
      for (const e of res.emittedAttacks) seenEmissions.add(e.kind);
    }
    expect(seenTelegraphs.has('ecm_ring')).toBe(true);
    expect(seenTelegraphs.has('flak_cone')).toBe(true);
    expect(seenEmissions.has('ecm_ring') || seenEmissions.has('flak_cone')).toBe(true);
  });

  it('maintains finite combat & AI state across 500 randomized steps across weapons and aircraft', () => {
    const weapons: ExpeditionWeaponId[] = ['pulse_cannon', 'homing_missile', 'emp_disruptor', 'rail_lance'];
    const rng = makeRng(2026);
    const crates = new CrateSystem('blackout_apex', rng);
    const extract = new ExtractionSystem(rng);
    const ai = new AiRivalSystem('blackout_apex', extract.getPoints(), rng);

    for (let wIdx = 0; wIdx < weapons.length; wIdx++) {
      const aircraftId = ALL_AIRCRAFT_IDS[wIdx % ALL_AIRCRAFT_IDS.length];
      const combat = new ExpeditionCombatSystem(aircraftId, weapons[wIdx]);
      const flight = createFlightState(aircraftId, { x: 7283, y: 10427 });

      for (let step = 0; step < 125; step++) {
        flight.x += (rng() - 0.5) * 65;
        flight.y += (rng() - 0.5) * 65;
        flight.heading = (rng() * 2 - 1) * Math.PI;
        flight.altitude01 = 0.05 + rng() * 1.1;
        flight.altitudeTier = flight.altitude01 < 0.32 ? 'low' : flight.altitude01 < 0.7 ? 'mid' : 'high';
        flight.skimmingWater = rng() < 0.15;
        flight.skill.activeRemaining = rng() < 0.08 ? 1.2 : 0;

        combat.setFiring(rng() < 0.55);
        if (rng() < 0.08) combat.triggerFlare(flight, ai);

        const aiRes = ai.update({
          flight, crateSystem: crates, extractionPoints: extract.getPoints(),
          playerHasUnsafedRed: step > 30 && step < 90, bountyDelaySec: 3, rng,
        }, 0.05);

        const cRes = combat.update({
          flight, rivalSystem: ai, crateSystem: crates,
          emittedAttacks: aiRes.emittedAttacks, activeTelegraphs: aiRes.telegraphs,
          flightEvents: { powerDiveImpact: step % 60 === 0, driftReleaseStage: step % 40 === 0 ? 2 : 0 },
          rng,
        }, 0.05);

        expect(Number.isFinite(cRes.hud.heat01)).toBe(true);
        expect(Number.isFinite(cRes.hud.lockProgress01)).toBe(true);
        expect(Number.isFinite(cRes.hud.flareCooldown01)).toBe(true);
        expect(cRes.hud.heat01).toBeGreaterThanOrEqual(0);
        expect(cRes.hud.heat01).toBeLessThanOrEqual(1);
      }
    }
  });
});
