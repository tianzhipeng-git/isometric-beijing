import { describe, expect, it } from 'vitest';
import { VfxSystem } from '../art/vfx';
import { AIRCRAFT_BY_ID, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { FlightCamera } from '../engine/camera';
import { MAP_CONSTANTS, type RaidDifficultyId, type TacticalGearId } from '../types';
import { findNonFiniteCameraFields, findNonFiniteFlightFields } from './devDiagnostics';
import { buildHudSnapshot } from './hudBuilder';
import { ExpeditionSession } from './modes/expeditionSession';
import { getModeDef } from './modes/registry';
import type { ModeActionContext } from './modes/types';
import {
  aggregateModifiers,
  createFlightState,
  stepFlightPhysics,
  swapFlightAircraft,
} from './physics';
import { createDefaultProgress } from './storage';
import type { ExpeditionHudState, HudSnapshot } from './types';
import { WorldDirector, createSeededRng } from './worldDirector';

const DIFFICULTIES: readonly RaidDifficultyId[] = [
  'hutong_knife', 'ring_expedition', 'classified_beijing',
];
const GEAR_LOADOUTS: readonly (readonly TacticalGearId[])[] = [
  [],
  ['red_radar', 'ecm_chaff'],
  ['titanium_safebox', 'heavy_armor_coat'],
  ['red_radar', 'titanium_safebox', 'ecm_chaff', 'heavy_armor_coat'],
];
const FILLER_LOOT_IDS = [
  'sugar-hulu-charm', 'brick-tile-rubbing', 'vintage-bus-ticket',
  'swallow-silk-kite', 'peking-opera-crown',
] as const;
const HIGH_VALUE_LOOT_IDS = [
  'temple-cobalt-finial', 'olympic-torch-gold', 'imperial-nine-dragon-seal',
  'yuanmingyuan-bronze-head', 'cbd-vault-gold-case',
] as const;

function assertFinite(v: number, label: string): void {
  if (!Number.isFinite(v)) throw new Error(`${label} is non-finite: ${v}`);
}
function assertNonNeg(v: number, label: string): void {
  if (!Number.isFinite(v) || v < 0) throw new Error(`${label} must be finite >= 0, got ${v}`);
}
function assertUnit(v: number, label: string): void {
  if (!Number.isFinite(v) || v < 0 || v > 1) {
    throw new Error(`${label} must be finite in [0..1], got ${v}`);
  }
}

function assertExpeditionInvariants(exp: ExpeditionHudState, ctx: string): void {
  const { cargo, scanState, activeExtraction } = exp;
  assertNonNeg(exp.entryCost, `${ctx}.entryCost`);
  assertNonNeg(exp.gearCost, `${ctx}.gearCost`);
  assertNonNeg(exp.bountyDelayRemaining, `${ctx}.bountyDelayRemaining`);
  assertNonNeg(exp.chasingHunterCount, `${ctx}.chasingHunterCount`);
  assertNonNeg(exp.rivalsDowned, `${ctx}.rivalsDowned`);
  assertNonNeg(exp.cratesOpened, `${ctx}.cratesOpened`);
  assertNonNeg(exp.enclaveVaultsSpawned, `${ctx}.enclaveVaultsSpawned`);

  // Cargo weights, values, cells & quick-swap invariants
  assertNonNeg(cargo.bayValue, `${ctx}.cargo.bayValue`);
  assertNonNeg(cargo.safeValue, `${ctx}.cargo.safeValue`);
  assertNonNeg(cargo.totalValue, `${ctx}.cargo.totalValue`);
  assertNonNeg(cargo.totalWeight, `${ctx}.cargo.totalWeight`);
  assertFinite(cargo.maxWeight, `${ctx}.cargo.maxWeight`);
  if (cargo.maxWeight <= 0) throw new Error(`${ctx}.cargo.maxWeight <= 0`);
  if (cargo.totalValue !== cargo.bayValue + cargo.safeValue) {
    throw new Error(`${ctx}.cargo.totalValue mismatch`);
  }
  assertUnit(cargo.weightRatio01, `${ctx}.cargo.weightRatio01`);
  assertUnit(cargo.overload01, `${ctx}.cargo.overload01`);
  if (cargo.bayUsedCells < 0 || cargo.bayUsedCells > cargo.bayTotalCells) {
    throw new Error(`${ctx}.cargo.bayUsedCells out of bounds`);
  }
  if (cargo.safeUsedCells < 0 || cargo.safeUsedCells > cargo.safeTotalCells) {
    throw new Error(`${ctx}.cargo.safeUsedCells out of bounds`);
  }
  for (const p of cargo.placements) {
    assertNonNeg(p.col, `${ctx}.placement.col`);
    assertNonNeg(p.row, `${ctx}.placement.row`);
    assertNonNeg(p.width, `${ctx}.placement.width`);
    assertNonNeg(p.height, `${ctx}.placement.height`);
    assertNonNeg(p.value, `${ctx}.placement.value`);
  }
  if (cargo.pendingQuickSwap) {
    const qs = cargo.pendingQuickSwap;
    assertNonNeg(qs.incomingValue, `${ctx}.swap.incomingValue`);
    assertNonNeg(qs.evictedTotalValue, `${ctx}.swap.evictedTotalValue`);
    assertFinite(qs.netValueGain, `${ctx}.swap.netValueGain`);
    if (qs.netValueGain <= 0) throw new Error(`${ctx}.swap.netValueGain <= 0`);
  }

  // Crate scan progress [0..1], slots & dropped bags
  assertUnit(scanState.progress01, `${ctx}.scanState.progress01`);
  assertNonNeg(scanState.totalRevealed, `${ctx}.scanState.totalRevealed`);
  assertNonNeg(scanState.totalSlots, `${ctx}.scanState.totalSlots`);
  if (scanState.totalRevealed > scanState.totalSlots) {
    throw new Error(`${ctx}.scanState.totalRevealed > totalSlots`);
  }
  for (const crate of exp.crates) {
    assertFinite(crate.coord.x, `${ctx}.crate.x`);
    assertFinite(crate.coord.y, `${ctx}.crate.y`);
    for (const slot of crate.items) {
      assertNonNeg(slot.scannedSec, `${ctx}.slot.scannedSec`);
      assertNonNeg(slot.scanDurationSec, `${ctx}.slot.scanDurationSec`);
      if (slot.scannedSec > slot.scanDurationSec + 1e-6) {
        throw new Error(`${ctx}.slot.scannedSec > scanDurationSec`);
      }
    }
  }
  for (const bag of exp.droppedBags) {
    assertFinite(bag.coord.x, `${ctx}.bag.x`);
    assertFinite(bag.coord.y, `${ctx}.bag.y`);
    if (!Number.isFinite(bag.expiresInSec) || bag.expiresInSec <= 0) {
      throw new Error(`${ctx}.bag.expiresInSec invalid: ${bag.expiresInSec}`);
    }
  }

  // AI rival positions, headings, speeds & timers
  for (const r of exp.rivals) {
    assertFinite(r.coord.x, `${ctx}.rival.x`);
    assertFinite(r.coord.y, `${ctx}.rival.y`);
    assertFinite(r.headingRad, `${ctx}.rival.headingRad`);
    assertNonNeg(r.speed, `${ctx}.rival.speed`);
    assertUnit(r.altNorm, `${ctx}.rival.altNorm`);
    assertNonNeg(r.hull, `${ctx}.rival.hull`);
    assertNonNeg(r.maxHull, `${ctx}.rival.maxHull`);
    assertNonNeg(r.stunTimerSec, `${ctx}.rival.stunTimerSec`);
    assertNonNeg(r.respawnTimerSec, `${ctx}.rival.respawnTimerSec`);
    if (r.targetCoord) {
      assertFinite(r.targetCoord.x, `${ctx}.rival.target.x`);
      assertFinite(r.targetCoord.y, `${ctx}.rival.target.y`);
    }
  }

  // Extraction progress [0..1], pads & settlement
  if (activeExtraction) {
    assertUnit(activeExtraction.progress01, `${ctx}.activeExtraction.progress01`);
    assertNonNeg(activeExtraction.remainingSec, `${ctx}.activeExtraction.remainingSec`);
  }
  for (const pt of exp.extractionPoints) {
    assertFinite(pt.coord.x, `${ctx}.extract.x`);
    assertFinite(pt.coord.y, `${ctx}.extract.y`);
    assertNonNeg(pt.radius, `${ctx}.extract.radius`);
    assertNonNeg(pt.hoverProgressSec, `${ctx}.extract.hoverProgressSec`);
    if (!Number.isFinite(pt.hoverDurationSec) || pt.hoverDurationSec <= 0) {
      throw new Error(`${ctx}.extract.hoverDurationSec invalid`);
    }
    if (pt.hoverProgressSec > pt.hoverDurationSec + 1e-6) {
      throw new Error(`${ctx}.extract.hoverProgressSec > hoverDurationSec`);
    }
    if (pt.leverCoord) {
      assertFinite(pt.leverCoord.x, `${ctx}.extract.lever.x`);
      assertFinite(pt.leverCoord.y, `${ctx}.extract.lever.y`);
    }
  }
  if (exp.settlement) {
    assertNonNeg(exp.settlement.safeKeptValue, `${ctx}.settlement.safeKeptValue`);
    assertNonNeg(exp.settlement.bayKeptValue, `${ctx}.settlement.bayKeptValue`);
    assertNonNeg(exp.settlement.lostValue, `${ctx}.settlement.lostValue`);
    assertNonNeg(exp.settlement.totalExtractedValue, `${ctx}.settlement.totalExtractedValue`);
    assertFinite(exp.settlement.netProfit, `${ctx}.settlement.netProfit`);
  }
}

function assertHudSnapshotInvariants(snap: HudSnapshot, ctx: string): void {
  const fields: ReadonlyArray<readonly [string, number]> = [
    ['score', snap.score], ['combo', snap.combo], ['comboTimer', snap.comboTimer],
    ['deliveries', snap.deliveries], ['distanceKm', snap.distanceKm], ['durationSec', snap.durationSec],
    ['playerCoord.x', snap.playerCoord.x], ['playerCoord.y', snap.playerCoord.y],
    ['heading', snap.heading], ['bank', snap.bank], ['bankAngle', snap.bankAngle],
    ['pitchAngle', snap.pitchAngle], ['altVelocity', snap.altVelocity],
    ['altTransitionPulse', snap.altTransitionPulse], ['speedKmh', snap.speedKmh],
    ['speed01', snap.speed01], ['machFactor', snap.machFactor], ['gForce', snap.gForce],
    ['altitude01', snap.altitude01], ['altitudeMeters', snap.altitudeMeters],
    ['powerDiveCooldown', snap.powerDiveCooldown], ['boost', snap.boost], ['boostMax', snap.boostMax],
    ['hull', snap.hull], ['maxHull', snap.maxHull], ['invulnTimer', snap.invulnTimer],
    ['skill.cooldownRemaining', snap.skill.cooldownRemaining],
    ['skill.activeRemaining', snap.skill.activeRemaining],
    ['weather.blend', snap.weather.blend], ['weather.windX', snap.weather.windX],
    ['weather.windY', snap.weather.windY],
  ];
  for (const [k, v] of fields) assertFinite(v, `${ctx}.hud.${k}`);
  assertUnit(snap.feverProgress01, `${ctx}.hud.feverProgress01`);
  if (snap.clockSec !== null) assertNonNeg(snap.clockSec, `${ctx}.hud.clockSec`);
  for (const t of snap.compassTargets) {
    assertFinite(t.screenX, `${ctx}.compass.screenX`);
    assertFinite(t.screenY, `${ctx}.compass.screenY`);
    assertNonNeg(t.distanceKm, `${ctx}.compass.distanceKm`);
    assertFinite(t.bearingRad, `${ctx}.compass.bearingRad`);
  }
  for (const b of snap.radarBlips) {
    assertFinite(b.coord.x, `${ctx}.radar.x`);
    assertFinite(b.coord.y, `${ctx}.radar.y`);
  }
  if (!snap.expedition) throw new Error(`${ctx}.hud.expedition is null in Mode 2`);
  assertExpeditionInvariants(snap.expedition, `${ctx}.hud.exp`);
}

describe('Flight & Camera Finite Invariants (Fuzz Gate)', () => {
  it('flags non-finite flight and camera fields immediately', () => {
    const flight = createFlightState('swallow-kite');
    const cam = new FlightCamera(flight.x, flight.y, 1280, 720);
    expect(findNonFiniteFlightFields(flight)).toEqual([]);
    expect(findNonFiniteCameraFields(cam)).toEqual([]);

    flight.speed = Number.NaN;
    cam.zoom = Number.NaN;
    expect(findNonFiniteFlightFields(flight)).toEqual(['speed']);
    expect(findNonFiniteCameraFields(cam)).toEqual(['zoom']);
  });

  it('maintains finite flight & camera invariants under randomized fuzz inputs across all 8 aircraft × 3 modes', () => {
    expect(ALL_AIRCRAFT_IDS).toHaveLength(8);
    const rng = createSeededRng(20261224);
    const tiers = ['ultra_low', 'low', 'mid', 'high', 'stratosphere'] as const;
    const modes = ['express', 'expedition', 'courier', 'free-flight', 'skywriting'] as const;

    for (const mode of modes) {
      for (const craftId of ALL_AIRCRAFT_IDS) {
        const upgrades = new Map<string, number>();
        const flight = createFlightState(
          craftId, MAP_CONSTANTS.START_COORD, -Math.PI * 0.5, getModeDef(mode).rules
        );
        let mods = aggregateModifiers(craftId, upgrades);
        const dir = new WorldDirector(mode, mode === 'expedition' ? '2026-12-24' : null);
        dir.initialize(MAP_CONSTANTS.START_COORD, mods);
        const cam = new FlightCamera(flight.x, flight.y, 1280, 720);
        cam.snapTo({ x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, altitude: flight.altitude01 });

        for (let f = 0; f < 220; f++) {
          const dt = rng() < 0.05 ? 0 : rng() * 0.05;
          const nav = dir.getPrimaryNavigationCoord({ x: flight.x, y: flight.y });
          const fe = stepFlightPhysics(
            flight,
            {
              steer: (rng() - 0.5) * 2,
              boost: rng() < 0.35,
              climbAxis: rng() < 0.35 ? 1 : rng() < 0.35 ? -1 : 0,
              climbEdge: rng() < 0.05,
              diveEdge: rng() < 0.05,
              powerDiveEdge: rng() < 0.06,
              skillEdge: rng() < 0.06,
              directTier: rng() < 0.03 ? tiers[Math.floor(rng() * tiers.length)] : null,
              targetAltitude01: rng() < 0.03 ? 0.04 + rng() * 1.31 : null,
              pointerTargetHeading: rng() < 0.08 ? (rng() - 0.5) * Math.PI * 2 : null,
            },
            dir.weather, mods, dt, nav, dir.activeCrosswindForce
          );
          dir.update(dt, flight, fe, mods, upgrades);

          if (dir.pendingDraft && dir.draftChoices.length > 0) {
            const pick = dir.draftChoices[Math.floor(rng() * dir.draftChoices.length)];
            upgrades.set(pick.id, (upgrades.get(pick.id) ?? 0) + 1);
            mods = aggregateModifiers(flight.aircraftId, upgrades);
            dir.pendingDraft = false;
            dir.draftChoices = [];
          }
          if (mode === 'free-flight' && rng() < 0.02) {
            const next = ALL_AIRCRAFT_IDS[Math.floor(rng() * ALL_AIRCRAFT_IDS.length)];
            mods = aggregateModifiers(next, upgrades);
            swapFlightAircraft(flight, next, mods);
          }

          const craft = AIRCRAFT_BY_ID[flight.aircraftId];
          cam.update(dt, {
            x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, altitude: flight.altitude01,
            speedRatio: Math.min(1.5, (flight.speed / craft.handling.stats.boostSpeed) * flight.cameraPunch),
            bank: flight.bankAngle,
          });
          const badF = findNonFiniteFlightFields(flight);
          const badC = findNonFiniteCameraFields(cam);
          if (badF.length > 0) throw new Error(`${mode}/${craftId}#${f} flight: ${badF.join(',')}`);
          if (badC.length > 0) throw new Error(`${mode}/${craftId}#${f} camera: ${badC.join(',')}`);
          assertFinite(flight.visualSlipAngle, `${mode}/${craftId}#${f}.visualSlipAngle`);
          assertUnit(flight.mechanicCharge01, `${mode}/${craftId}#${f}.mechanicCharge01`);
          assertUnit(flight.wingFlapPhase, `${mode}/${craftId}#${f}.wingFlapPhase`);
          assertFinite(flight.rotorSpinRad, `${mode}/${craftId}#${f}.rotorSpinRad`);
          assertUnit(flight.hoverFactor01, `${mode}/${craftId}#${f}.hoverFactor01`);
        }
      }
    }
  });

  it('proves real mechanical divergence across all 4 bespoke flight models & active skills', () => {
    const calm = { phase: 'noon' as const, nextPhase: 'noon' as const, blend: 1, windX: 0, windY: 0, gustStrength: 0, lightningFlash: 0, cycleLoop: 0 };
    const idle = { steer: 0, boost: false, climbEdge: false, diveEdge: false };

    // 1. dragonfly-heli (vtol): hovers cleanly below 18 px/s, spins rotor, pivots in place
    const heli = createFlightState('dragonfly-heli', { x: 7600, y: 10400 }, 0);
    const heliMods = aggregateModifiers('dragonfly-heli', new Map());
    for (let i = 0; i < 40; i++) {
      stepFlightPhysics(heli, { ...idle, climbAxis: -0.5, steer: 0.7 }, calm, heliMods, 0.04, { x: 7620, y: 10400 });
    }
    expect(heli.speed).toBeLessThan(18);
    expect(heli.hoverFactor01).toBeGreaterThan(0.75);
    expect(heli.rotorSpinRad).toBeGreaterThan(0);
    const heliSkill = stepFlightPhysics(heli, { ...idle, skillEdge: true }, calm, heliMods, 0.02);
    expect(heliSkill.triggeredSkill).toBe('rotor_pulse');

    // 2. maglev-dart (drift_slingshot): Stage 2/3 slingshot grants hazard shield WITHOUT damageBlinkTimer; real hull hit sets damageBlinkTimer
    const dart = createFlightState('maglev-dart', { x: 7600, y: 10400 }, 0);
    const dartMods = aggregateModifiers('maglev-dart', new Map());
    dart.boost = 30;
    for (let i = 0; i < 48; i++) {
      stepFlightPhysics(dart, { ...idle, steer: 1 }, calm, dartMods, 0.04);
    }
    expect(Math.abs(dart.visualSlipAngle)).toBeGreaterThan(0.3);
    expect(dart.mechanicStage).toBeGreaterThanOrEqual(2);
    const preReleaseSpeed = dart.speed;
    const preReleaseBoost = dart.boost;
    const releaseEv = stepFlightPhysics(dart, idle, calm, dartMods, 0.04);
    expect(releaseEv.driftReleaseStage).toBeGreaterThanOrEqual(2);
    expect(dart.speed).toBeGreaterThan(preReleaseSpeed * 1.2);
    expect(dart.boost).toBeGreaterThan(preReleaseBoost);
    expect(dart.invulnTimer).toBeGreaterThan(0);
    expect(dart.damageBlinkTimer).toBe(0);
    expect(dart.mechanicActive).toBe(true);
    const preWarpX = dart.x;
    const preWarpY = dart.y;
    const warpEv = stepFlightPhysics(dart, { ...idle, skillEdge: true }, calm, dartMods, 0.02);
    expect(warpEv.triggeredSkill).toBe('rail_warp');
    expect(dart.damageBlinkTimer).toBe(0);
    expect(Math.hypot(dart.x - preWarpX, dart.y - preWarpY)).toBeGreaterThan(170);

    // Real hull damage MUST set damageBlinkTimer > 0
    const dmgDir = new WorldDirector('express', null);
    dmgDir.initialize({ x: dart.x, y: dart.y }, dartMods);
    dart.invulnTimer = 0;
    dart.damageBlinkTimer = 0;
    dart.shields = 0;
    dart.altitude01 = 0.15;
    dart.altitudeTier = 'low';
    dart.modelRuntime.slingshotTimer = 0;
    dart.modelRuntime.railWarpSegment = null;
    dart.skill.activeRemaining = 0;
    dart.skill.isActive = false;
    dart.activeEffects.length = 0;
    const preHull = dart.hull;
    dmgDir.entities.push({
      id: 99999, type: 'kite', x: dart.x, y: dart.y, vx: 0, vy: 0,
      radius: 36, altitude01: 0.15, altitudeTier: 'low', heading: 0, age: 1, collected: false, grazed: false, seed: 1,
    });
    const hitFe = stepFlightPhysics(dart, idle, calm, dartMods, 0.016);
    dmgDir.update(0.016, dart, hitFe, dartMods, new Map());
    expect(dart.hull).toBe(preHull - 1);
    expect(dart.damageBlinkTimer).toBeGreaterThan(0);

    // 3. rocket-pulse (pulse_ballistic): hold boost charges pressure, release detonates Rocket Blast with shockwave & zero damage blink
    const rocket = createFlightState('rocket-pulse', { x: 7600, y: 10400 }, 0);
    const rocketMods = aggregateModifiers('rocket-pulse', new Map());
    for (let i = 0; i < 20; i++) stepFlightPhysics(rocket, { ...idle, boost: true }, calm, rocketMods, 0.04);
    expect(rocket.modelRuntime.rocketCharging).toBe(true);
    expect(rocket.mechanicCharge01).toBeGreaterThanOrEqual(0.8);
    expect(rocket.mechanicStage).toBe(2);
    expect(rocket.damageBlinkTimer).toBe(0);
    const preBlastSpeed = rocket.speed;
    const blastEv = stepFlightPhysics(rocket, idle, calm, rocketMods, 0.04);
    expect(blastEv.triggeredRocketBlast).toBe(true);
    expect(blastEv.rocketBlastFull).toBe(true);
    expect(blastEv.diveShockRadius).toBeGreaterThanOrEqual(80);
    expect(rocket.speed).toBeGreaterThan(preBlastSpeed * 1.4);
    expect(rocket.invulnTimer).toBeGreaterThan(0);
    expect(rocket.damageBlinkTimer).toBe(0);

    // 4. mech-ornithopter (ornithopter): boost consumes 1 of 3 flap charges with impulse & wingFlapPhase motion, release glides & recharges
    const bird = createFlightState('mech-ornithopter', { x: 7600, y: 10400 }, 0);
    const birdMods = aggregateModifiers('mech-ornithopter', new Map());
    expect(bird.mechanicStage).toBe(3);
    expect(bird.wingFlapPhase).toBe(0);
    const preFlapSpeed = bird.speed;
    const flapEv = stepFlightPhysics(bird, { ...idle, boost: true }, calm, birdMods, 0.04, { x: 7780, y: 10440 });
    expect(flapEv.resonantFlap).toBe(true);
    expect(bird.speed).toBeGreaterThan(preFlapSpeed * 1.15);
    expect(bird.modelRuntime.flapCharges).toBeLessThan(2.2);
    expect(bird.damageBlinkTimer).toBe(0);
    stepFlightPhysics(bird, idle, calm, birdMods, 0.08);
    expect(bird.wingFlapPhase).toBeGreaterThan(0.1);
    const midCharge = bird.modelRuntime.flapCharges;
    for (let i = 0; i < 35; i++) stepFlightPhysics(bird, idle, calm, birdMods, 0.04);
    expect(bird.wingFlapPhase).toBe(0);
    expect(bird.modelRuntime.flapCharges).toBeGreaterThan(midCharge + 0.5);
    expect(bird.mechanicStage).toBe(3);
    const talonEv = stepFlightPhysics(bird, { ...idle, skillEdge: true }, calm, birdMods, 0.02);
    expect(talonEv.triggeredSkill).toBe('chrono_talon');
    expect(bird.timeScale).toBeCloseTo(0.38, 2);
  });

  it('maintains strict Mode 2 extraction, cargo, AI rival, and HUD invariants across all difficulties and aircraft', () => {
    const rng = createSeededRng(20261225);
    const tiers = ['ultra_low', 'low', 'mid', 'high', 'stratosphere'] as const;
    const progress = createDefaultProgress();
    const vfx = new VfxSystem();
    const cov = {
      drawerToggles: 0, swapsAccepted: 0, swapsDismissed: 0, bountyActiveTicks: 0,
      scanActiveTicks: 0, extractProgressTicks: 0, rivalsDowned: 0,
      powerDives: 0, skillsUsed: 0, settlementsChecked: 0,
    };

    let runIdx = 0;
    for (const difficultyId of DIFFICULTIES) {
      for (const craftId of ALL_AIRCRAFT_IDS) {
        const equippedGear = [...GEAR_LOADOUTS[runIdx++ % GEAR_LOADOUTS.length]];
        const upgrades = new Map<string, number>();
        const mods = aggregateModifiers(craftId, upgrades);
        const flight = createFlightState(
          craftId, MAP_CONSTANTS.START_COORD, -Math.PI * 0.5, getModeDef('expedition').rules
        );
        const dir = new WorldDirector('expedition', '2026-12-25', [], [], craftId, {
          difficultyId, equippedGear,
        });
        dir.initialize(MAP_CONSTANTS.START_COORD, mods);
        expect(dir.session).toBeInstanceOf(ExpeditionSession);
        const session = dir.session as ExpeditionSession;

        const cam = new FlightCamera(flight.x, flight.y, 1280, 720);
        cam.snapTo({ x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, altitude: flight.altitude01 });
        const actionCtx: Omit<ModeActionContext, 'host'> = {
          flight, camera: cam, vfx, modifiers: mods, status: 'playing',
          unlockAudio: () => {}, switchAircraft: () => {},
          resumeFromSummary: () => {}, recordDiagnostic: () => {},
        };
        const ctxTag = `${difficultyId}/${craftId}`;

        for (let f = 0; f < 160 && dir.outcome === 'in_progress'; f++) {
          const dt = rng() < 0.04 ? 0 : 0.02 + rng() * 0.03;

          if (f >= 15 && f < 38) {
            const crate = session.crates.getCrates().find((c) => !c.depleted);
            if (crate) {
              flight.x = crate.coord.x + (rng() - 0.5) * 16;
              flight.y = crate.coord.y + (rng() - 0.5) * 16;
              flight.altitude01 = 0.22;
              flight.altitudeTier = 'low';
            }
          } else if (f >= 40 && f < 68 && f % 2 === 0) {
            const pool = f < 56 ? FILLER_LOOT_IDS : HIGH_VALUE_LOOT_IDS;
            session.debugSpawnLoot(pool[Math.floor(rng() * pool.length)], dir, flight);
            const summary = session.cargo.getCargoSummary();
            if (summary.pendingQuickSwap) {
              const accept = (runIdx + f) % 2 === 0;
              if (dir.dispatchAction({ type: accept ? 'cargo_accept_swap' : 'cargo_dismiss_swap' }, actionCtx)) {
                if (accept) cov.swapsAccepted++;
                else cov.swapsDismissed++;
              }
            }
            if (summary.safePlacements.length > 0 && rng() < 0.25) {
              dir.dispatchAction({ type: 'cargo_move_to_bay', instanceId: summary.safePlacements[0].instanceId }, actionCtx);
            } else if (summary.bayPlacements.length > 0 && rng() < 0.25) {
              dir.dispatchAction({ type: 'cargo_move_to_safe', instanceId: summary.bayPlacements[0].instanceId }, actionCtx);
            } else if (summary.bayPlacements.length > 1 && rng() < 0.15) {
              dir.dispatchAction({ type: 'cargo_drop_item', instanceId: summary.bayPlacements[0].instanceId }, actionCtx);
            }
          } else if (f === 70) {
            session.debugSpawnLoot('imperial-nine-dragon-seal', dir, flight);
            session.debugTriggerBounty();
          } else if (f >= 72 && f < 102 && f % 6 === 0) {
            const rival = session.rivals.getRivals().find((r) => r.behavior !== 'downed');
            if (rival) {
              flight.x = rival.coord.x + (rng() - 0.5) * 35;
              flight.y = rival.coord.y + (rng() - 0.5) * 35;
              if (f % 12 === 0) {
                flight.altitude01 = 0.88;
                flight.altitudeTier = 'high';
                flight.powerDiveCooldown = 0;
                flight.canPowerDive = true;
              }
            }
          } else if (f >= 120 && f < 156) {
            const pt = session.extraction.getPoints().find((p) => p.isOpen) ?? session.extraction.getPoints()[0];
            if (pt) {
              const target = pt.kind === 'smuggler_key' && !pt.leverActivated && pt.leverCoord ? pt.leverCoord : pt.coord;
              flight.x = target.x + (rng() - 0.5) * 18;
              flight.y = target.y + (rng() - 0.5) * 18;
              flight.altitude01 = f === 122 ? 0.82 : 0.2;
              flight.altitudeTier = f === 122 ? 'high' : 'low';
            }
          }

          if (rng() < 0.12) {
            if (dir.dispatchAction({ type: 'cargo_toggle_drawer' }, actionCtx)) cov.drawerToggles++;
          } else if (f === 118) {
            dir.dispatchAction({ type: 'cargo_toggle_drawer', open: false }, actionCtx);
          }
          if (f === 74) dir.dispatchAction({ type: 'expedition_fire', active: true }, actionCtx);
          if (f === 86) dir.dispatchAction({ type: 'expedition_fire', active: false }, actionCtx);
          if (f === 80) dir.dispatchAction({ type: 'expedition_flare' }, actionCtx);

          const drawerScale = dir.getTimeScaleOverride();
          const nav = dir.getPrimaryNavigationCoord({ x: flight.x, y: flight.y });
          if (drawerScale > 0) {
            const fe = stepFlightPhysics(
              flight,
              {
                steer: (rng() - 0.5) * 2,
                boost: rng() < 0.4,
                climbAxis: rng() < 0.3 ? 1 : rng() < 0.3 ? -1 : 0,
                climbEdge: rng() < 0.06,
                diveEdge: rng() < 0.06,
                powerDiveEdge: rng() < 0.15 || (f >= 72 && f < 102 && f % 12 === 0),
                skillEdge: rng() < 0.14,
                directTier: rng() < 0.04 ? tiers[Math.floor(rng() * tiers.length)] : null,
                targetAltitude01: rng() < 0.04 ? 0.04 + rng() * 1.31 : null,
                pointerTargetHeading: rng() < 0.08 ? (rng() - 0.5) * Math.PI * 2 : null,
              },
              dir.weather, mods, dt * drawerScale, nav, dir.activeCrosswindForce
            );
            if (drawerScale < 1) flight.timeScale = Math.min(flight.timeScale, drawerScale);
            if (fe.triggeredPowerDive) cov.powerDives++;
            if (fe.triggeredSkill) cov.skillsUsed++;
            dir.update(dt, flight, fe, mods, upgrades);
          }

          const craft = AIRCRAFT_BY_ID[flight.aircraftId];
          cam.update(dt, {
            x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, altitude: flight.altitude01,
            speedRatio: Math.min(1.5, (flight.speed / craft.handling.stats.boostSpeed) * flight.cameraPunch),
            bank: flight.bankAngle,
          });

          const badF = findNonFiniteFlightFields(flight);
          const badC = findNonFiniteCameraFields(cam);
          if (badF.length > 0) throw new Error(`${ctxTag}#${f} flight: ${badF.join(',')}`);
          if (badC.length > 0) throw new Error(`${ctxTag}#${f} camera: ${badC.join(',')}`);
          if (!Number.isFinite(flight.timeScale) || (drawerScale > 0 ? flight.timeScale <= 0 : flight.timeScale < 0)) {
            throw new Error(`${ctxTag}#${f} invalid timeScale: ${flight.timeScale}`);
          }
          assertNonNeg(flight.hull, `${ctxTag}#${f}.hull`);
          assertNonNeg(flight.maxHull, `${ctxTag}#${f}.maxHull`);

          const expState = dir.getExpeditionState({ x: flight.x, y: flight.y });
          if (!expState) throw new Error(`${ctxTag}#${f} missing expedition state`);
          assertExpeditionInvariants(expState, `${ctxTag}#${f}`);
          if (expState.bountyActive) cov.bountyActiveTicks++;
          if (expState.scanState.progress01 > 0) cov.scanActiveTicks++;
          if (expState.activeExtraction && expState.activeExtraction.progress01 > 0) {
            cov.extractProgressTicks++;
          }

          if (f % 10 === 0 || f === 159 || dir.outcome !== 'in_progress') {
            const snap = buildHudSnapshot({
              status: dir.outcome === 'in_progress' ? 'playing' : 'summary',
              mode: 'expedition', flight, director: dir, modifiers: mods, camera: cam,
              collectedUpgrades: upgrades, paintState: dir.getPaintState(),
              pointerSteerEnabled: false, postcard: null, progress,
              viewportW: 1280, viewportH: 720,
            });
            assertHudSnapshotInvariants(snap, `${ctxTag}#${f}`);
          }
        }

        if (dir.outcome === 'in_progress') {
          if (runIdx % 2 === 0) session.debugCompleteExtract(dir, flight);
          else dir.finishEarly();
        }
        const finalSnap = buildHudSnapshot({
          status: 'summary', mode: 'expedition', flight, director: dir, modifiers: mods, camera: cam,
          collectedUpgrades: upgrades, paintState: dir.getPaintState(),
          pointerSteerEnabled: false, postcard: null, progress, viewportW: 1280, viewportH: 720,
        });
        assertHudSnapshotInvariants(finalSnap, `${ctxTag}#settled`);
        expect(dir.getExpeditionSettlement()).not.toBeNull();
        cov.settlementsChecked++;
        cov.rivalsDowned += finalSnap.expedition?.rivalsDowned ?? 0;
      }
    }

    expect(cov.drawerToggles).toBeGreaterThan(0);
    expect(cov.swapsAccepted).toBeGreaterThan(0);
    expect(cov.swapsDismissed).toBeGreaterThan(0);
    expect(cov.bountyActiveTicks).toBeGreaterThan(0);
    expect(cov.scanActiveTicks).toBeGreaterThan(0);
    expect(cov.extractProgressTicks).toBeGreaterThan(0);
    expect(cov.rivalsDowned).toBeGreaterThan(0);
    expect(cov.powerDives).toBeGreaterThan(0);
    expect(cov.skillsUsed).toBeGreaterThan(0);
    expect(cov.settlementsChecked).toBe(DIFFICULTIES.length * ALL_AIRCRAFT_IDS.length);
  });
});
