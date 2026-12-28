import { describe, expect, it } from 'vitest';
import {
  EXPEDITION_DISTRICTS,
  FORBIDDEN_SEARCHLIGHTS,
  getDistrictAt,
} from '../../data/expeditionDistricts';
import { LOOT_BY_ID } from '../../data/expeditionLoot';
import {
  CONVOY_ROUTES,
  CRATE_BY_TIER,
  EXTRACTION_POINTS,
  INTERACTABLE_PRESETS,
} from '../../data/expeditionZones';
import { BEIJING_ENCLAVES, LANDMARK_BY_ID } from '../../data/landmarks';
import { MAP_CONSTANTS } from '../../types/core';
import { createFlightState, type FlightState } from '../physics';
import { CrateSystem } from './crateSystem';
import { ExtractionSystem } from './extractionSystem';
import { InteractableSystem } from './interactables';
import { WorldEventSystem } from './worldEvents';
import { ExpeditionWorldRules, resolveHeatTier } from './worldRules';

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const inFullBounds = (x: number, y: number) => {
  const b = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  return x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY;
};

const makeFlight = (overrides: Partial<FlightState> = {}): FlightState => ({
  ...createFlightState('swallow-kite'),
  ...overrides,
});

describe('Beijing Expedition Districts & Data Integrity', () => {
  it('anchors all 8 districts, extractions, interactables, and convoy routes inside FULL_WORLD_BOUNDS', () => {
    expect(EXPEDITION_DISTRICTS).toHaveLength(8);
    for (const d of EXPEDITION_DISTRICTS) {
      expect(inFullBounds(d.center.x, d.center.y)).toBe(true);
      for (const lmId of d.landmarkIds) {
        expect(LANDMARK_BY_ID[lmId]).toBeDefined();
      }
    }
    for (const pt of EXTRACTION_POINTS) {
      expect(inFullBounds(pt.coord.x, pt.coord.y)).toBe(true);
      expect(LANDMARK_BY_ID[pt.landmarkId]).toBeDefined();
      if (pt.keycardId) expect(LOOT_BY_ID[pt.keycardId]).toBeDefined();
    }
    for (const preset of INTERACTABLE_PRESETS) {
      expect(inFullBounds(preset.coord.x, preset.coord.y)).toBe(true);
      expect(LANDMARK_BY_ID[preset.landmarkId]).toBeDefined();
      if (preset.keycardId) expect(LOOT_BY_ID[preset.keycardId]).toBeDefined();
    }
    for (const route of CONVOY_ROUTES) {
      expect(route.points.length).toBeGreaterThanOrEqual(3);
      for (const p of route.points) expect(inFullBounds(p.x, p.y)).toBe(true);
    }
  });

  it('deterministically resolves key Beijing landmarks to their iconic districts', () => {
    expect(getDistrictAt(LANDMARK_BY_ID['forbidden-city'].coord).id).toBe('forbidden_citadel');
    expect(getDistrictAt(LANDMARK_BY_ID['drum-tower'].coord).id).toBe('hutong_alley');
    expect(getDistrictAt(LANDMARK_BY_ID['cbd-china-zun'].coord).id).toBe('cbd_canyon');
    expect(getDistrictAt(LANDMARK_BY_ID['summer-palace'].coord).id).toBe('royal_lakes');
    expect(getDistrictAt(LANDMARK_BY_ID['olympic-tower'].coord).id).toBe('olympic_corridor');
    expect(getDistrictAt(LANDMARK_BY_ID['capital-airport'].coord).id).toBe('airport_hangars');
    expect(getDistrictAt(LANDMARK_BY_ID['daxing-airport'].coord).id).toBe('airport_hangars');
    expect(getDistrictAt(LANDMARK_BY_ID['badaling-great-wall'].coord).id).toBe('greatwall_highlands');
    expect(getDistrictAt(BEIJING_ENCLAVES[0].coord).id).toBe('qinghe_enclave');
  });
});

describe('ExpeditionWorldRules (Heat, Stealth, Searchlights, Water Cooling)', () => {
  it('drops radar signature and cools heat faster in Hutong low stealth and Royal Lakes water skim', () => {
    const drumCoord = LANDMARK_BY_ID['drum-tower'].coord;
    const rules = new ExpeditionWorldRules(drumCoord);

    // Baseline Hutong low stealth signature is deeply suppressed
    const quietHutong = rules.update(
      { flight: makeFlight({ x: drumCoord.x, y: drumCoord.y, altitudeTier: 'low' }), raidElapsedSec: 5 },
      0.2
    );
    expect(quietHutong.district.id).toBe('hutong_alley');
    expect(quietHutong.heat.coolingActive).toBe(true);
    expect(quietHutong.heat.signature01).toBeLessThan(0.2);

    // Climbing to mid altitude breaks Hutong stealth immediately
    const midHutong = rules.update(
      { flight: makeFlight({ x: drumCoord.x, y: drumCoord.y, altitudeTier: 'mid' }), raidElapsedSec: 6 },
      0.2
    );
    expect(midHutong.heat.signature01).toBeGreaterThan(quietHutong.heat.signature01 + 0.4);

    // Loud noise spikes alert tier, then Royal Lakes water skim rapidly sheds heat & boosts scan speed
    rules.emitNoise(drumCoord, 50, 'weapon_fire');
    expect(resolveHeatTier(rules.getHeatState().heat)).toBe('alert');
    const lakeCoord = LANDMARK_BY_ID['summer-palace'].coord;
    const beforeSkim = rules.getHeatState().heat;
    const lakeRes = rules.update(
      {
        flight: makeFlight({ x: lakeCoord.x, y: lakeCoord.y, altitudeTier: 'low', skimmingWater: true }),
        raidElapsedSec: 12,
      },
      0.25
    );
    expect(lakeRes.district.id).toBe('royal_lakes');
    expect(lakeRes.heat.heat).toBeLessThan(beforeSkim - 5);
    expect(lakeRes.waterCoolBoostBonus).toBeGreaterThan(0);
    expect(lakeRes.districtScanSpeedMult).toBeGreaterThan(1.1);
  });

  it('locks onto mid-altitude flyers inside Forbidden City searchlight cones and spikes heat', () => {
    const sl = FORBIDDEN_SEARCHLIGHTS[0];
    const rules = new ExpeditionWorldRules(sl.origin);
    let triggered = false;

    for (let i = 0; i < 20; i++) {
      const live = rules.getSearchlights()[0];
      const px = live.origin.x + Math.cos(live.angleRad) * 120;
      const py = live.origin.y + Math.sin(live.angleRad) * 120;
      const res = rules.update(
        { flight: makeFlight({ x: px, y: py, altitudeTier: 'mid' }), raidElapsedSec: i * 0.1 },
        0.1
      );
      if (res.searchlightTriggered) {
        triggered = true;
        break;
      }
    }
    expect(triggered).toBe(true);
    expect(rules.getHeatState().heat).toBeGreaterThanOrEqual(30);
  });
});

describe('WorldEventSystem & InteractableSystem', () => {
  it('runs supply_convoy preview -> active -> damage/hijack completion with rewards', () => {
    const events = new WorldEventSystem('ring_expedition');
    const interactables = new InteractableSystem('ring_expedition', [], makeRng(5));
    const ev = events.forceTriggerEvent('supply_convoy', interactables.getInteractables(), makeRng(5));
    expect(ev.phase).toBe('preview');

    // Advance past 10s preview
    let activated = false;
    for (let i = 0; i < 55; i++) {
      const r = events.update(
        { flight: makeFlight({ x: 5000, y: 5000 }), raidElapsedSec: 60 + i * 0.2, interactables: interactables.getInteractables(), rng: makeRng(6) },
        0.2
      );
      if (r.activatedEvent) activated = true;
    }
    expect(activated).toBe(true);
    expect(events.getConvoyTarget()).not.toBeNull();

    // Destroy convoy via weapon damage
    const destroyed = events.damageConvoy(10);
    expect(destroyed).toBe(true);
    const done = events.update(
      { flight: makeFlight({ x: 5000, y: 5000 }), raidElapsedSec: 80, interactables: interactables.getInteractables(), rng: makeRng(7) },
      0.1
    );
    expect(done.completedEvent?.kind).toBe('supply_convoy');
    expect(done.spawnConvoyLootAt?.itemIds.length).toBeGreaterThanOrEqual(2);
    expect(events.getCompletedCount()).toBe(1);
  });

  it('handles Radar Relay hack, silent Keycard Vault unlock vs loud breach, and Repair Buoy', () => {
    const ext = new ExtractionSystem(makeRng(12));
    const sys = new InteractableSystem('classified_beijing', ext.getPoints(), makeRng(13));
    const items = sys.getInteractables();
    const relay = items.find((i) => i.kind === 'radar_relay')!;
    const vault = items.find((i) => i.kind === 'locked_vault')!;
    const buoy = items.find((i) => i.kind === 'repair_buoy')!;

    // 1. Hack Radar Relay
    let relayDone = false;
    for (let i = 0; i < 16; i++) {
      const r = sys.update({ flight: makeFlight({ x: relay.coord.x, y: relay.coord.y, altitudeTier: 'low' }) }, 0.2);
      if (r.completed.some((c) => c.kind === 'radar_relay')) {
        relayDone = true;
        expect(r.relayRevealRemainingSec).toBeGreaterThan(25);
        expect(r.relayHeatReduction).toBeGreaterThan(0);
      }
    }
    expect(relayDone).toBe(true);
    expect(sys.getRelaysHacked()).toBe(1);

    // 2. Silent Keycard Vault unlock (< 0.6s, consumes keycard, zero breach noise)
    const keyId = vault.keycardId!;
    let vaultRes = sys.update(
      {
        flight: makeFlight({ x: vault.coord.x, y: vault.coord.y, altitudeTier: 'low' }),
        availableKeycards: { [keyId]: 1 },
      },
      0.25
    );
    expect(vaultRes.breachNoiseDelta).toBe(0);
    vaultRes = sys.update(
      {
        flight: makeFlight({ x: vault.coord.x, y: vault.coord.y, altitudeTier: 'low' }),
        availableKeycards: { [keyId]: 1 },
      },
      0.25
    );
    expect(vaultRes.completed[0]?.consumedKeycardId).toBe(keyId);
    expect(vaultRes.completed[0]?.loudBreach).toBe(false);
    expect(sys.getVaultsBreached()).toBe(1);

    // 3. Repair Buoy single-use trigger
    let buoyDone = false;
    for (let i = 0; i < 5; i++) {
      const r = sys.update({ flight: makeFlight({ x: buoy.coord.x, y: buoy.coord.y, altitudeTier: 'mid' }) }, 0.2);
      if (r.completed.some((c) => c.kind === 'repair_buoy')) buoyDone = true;
    }
    expect(buoyDone).toBe(true);
  });
});

describe('Asymmetric ExtractionSystem & Non-Overlapping Crates', () => {
  it('spawns all 4 extraction archetypes and separates crates across all 4 difficulties', () => {
    for (const diff of ['hutong_knife', 'ring_expedition', 'classified_beijing', 'blackout_apex'] as const) {
      const rng = makeRng(101 + diff.length);
      const ext = new ExtractionSystem(rng);
      const kinds = new Set(ext.getPoints().map((p) => p.kind));
      expect(kinds.has('safe_corridor')).toBe(true);
      expect(kinds.has('contested_flare')).toBe(true);
      expect(kinds.has('smuggler_key')).toBe(true);
      expect(kinds.has('lightweight_glider')).toBe(true);

      const crates = new CrateSystem(diff, rng, ext.getPoints());
      for (const crate of crates.getCrates()) {
        const sr = CRATE_BY_TIER[crate.tier].searchRadius;
        for (const pt of ext.getPoints()) {
          expect(Math.hypot(crate.coord.x - pt.coord.x, crate.coord.y - pt.coord.y)).toBeGreaterThanOrEqual(
            pt.radius + sr
          );
        }
      }
    }
  });

  it('enforces contested_flare perimeter countdown, smuggler_key silent keycard unlock, glider weight gate, and lockdown pause', () => {
    const ext = new ExtractionSystem(makeRng(77));
    const flarePad = ext.getPoints().find((p) => p.kind === 'contested_flare')!;
    const smugglerPad = ext.getPoints().find((p) => p.kind === 'smuggler_key')!;
    const gliderPad = ext.getPoints().find((p) => p.kind === 'lightweight_glider')!;

    // Contested flare triggers countdown then extracts
    const r0 = ext.update(
      { flight: makeFlight({ x: flarePad.coord.x, y: flarePad.coord.y, altitudeTier: 'low' }), currentCargoWeightKg: 10, raidElapsedSec: 40 },
      0.1
    );
    expect(r0.flareTriggered).toHaveLength(1);
    expect(r0.blockedReason).toBe('flare_countdown');

    // Smuggler pad unlocks silently via keycard
    const keyId = smugglerPad.keycardId!;
    const rKey = ext.update(
      {
        flight: makeFlight({ x: smugglerPad.coord.x, y: smugglerPad.coord.y, altitudeTier: 'low' }),
        currentCargoWeightKg: 25,
        raidElapsedSec: 45,
        availableKeycards: { [keyId]: 1 },
      },
      0.1
    );
    expect(rKey.keycardUnlocked[0]?.keycardId).toBe(keyId);
    expect(rKey.isHovering).toBe(true);

    // Lightweight glider blocks overweight
    const rHeavy = ext.update(
      { flight: makeFlight({ x: gliderPad.coord.x, y: gliderPad.coord.y, altitudeTier: 'low' }), currentCargoWeightKg: 24, raidElapsedSec: 46 },
      0.1
    );
    expect(rHeavy.blockedReason).toBe('overweight');

    // Lockdown pauses pads in district while temporary flare pad remains open
    ext.setLockdownDistrict(flarePad.districtId ?? null);
    expect(flarePad.lockdownPaused).toBe(true);
    const temp = ext.spawnTemporaryFlarePad({ x: 7500, y: 10000 });
    expect(temp.temporary).toBe(true);
    expect(temp.lockdownPaused).toBe(false);
  });

  it('drops only the selected contraband item when expedition_jettison_contraband specifies instanceId', async () => {
    const { WorldDirector } = await import('../worldDirector');
    const { aggregateModifiers } = await import('../physics');
    const dir = new WorldDirector('expedition', null, [], [], 'red-biplane', {
      difficultyId: 'ring_expedition',
      equippedGear: [],
    });
    const start = { x: 7283, y: 10427 };
    const mods = aggregateModifiers('red-biplane', new Map());
    dir.initialize(start, mods);
    const session = dir.session as import('../modes/expeditionSession').ExpeditionSession;
    const flight = makeFlight({ x: start.x, y: start.y });

    session.debugSpawnLoot('encrypted-blackbox', dir, flight);
    session.debugSpawnLoot('bio-cryo-canister', dir, flight);
    const bayBefore = session.cargo.getCargoSummary().bayPlacements;
    expect(bayBefore).toHaveLength(2);

    const targetId = bayBefore[0].instanceId;
    const ok = session.onAction(
      { type: 'expedition_jettison_contraband', instanceId: targetId },
      { host: dir, flight } as never
    );
    expect(ok).toBe(true);
    const bayAfter = session.cargo.getCargoSummary().bayPlacements;
    expect(bayAfter).toHaveLength(1);
    expect(bayAfter[0].instanceId).toBe(bayBefore[1].instanceId);
  });
});
