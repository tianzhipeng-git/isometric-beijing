import { beforeEach, describe, expect, it } from 'vitest';
import { AIRCRAFT_BY_ID, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { resolveSkin } from '../data/skins';
import {
  BEIJING_ENCLAVES, LANDMARK_BY_ID, OUTER_LANDMARKS, THERMAL_ZONES,
  WATER_ZONES, WIND_CORRIDORS, findWaterZoneAt,
} from '../data/landmarks';
import { UPGRADES } from '../data/upgrades';
import { FlightCamera } from '../engine/camera';
import {
  ALTITUDE_TIER_VALUES, EXPRESS_VICTORY_STOPS, MAP_CONSTANTS, RARITY_META,
  SKY_PAINT_PALETTE, WEATHER_META, type WeatherState,
} from '../types';
import { settleRunAndBuildPostcard } from './controllerHelpers';
import { buildHudSnapshot } from './hudBuilder';
import { ExpeditionSession } from './modes/expeditionSession';
import { ExpressSession } from './modes/expressSession';
import { FREE_FLIGHT_RULES } from './modes/registry';
import {
  SOFT_WORLD_BOUNDS, aggregateModifiers, createFlightState, findWindCorridor,
  getUnlockedAltitudeRange, normalizeAngle, refundSkillCooldown, stepFlightPhysics,
  swapFlightAircraft, type FlightStepEvents,
} from './physics';
import { shiftWeatherPhase, stepWeatherState } from './runArc';
import { SkyCanvas } from './skyCanvas';
import {
  createDefaultProgress, loadProgress, recordEnclaveDiscovery,
  recordRunCompletion, recordStampDiscovery, saveProgress,
} from './storage';
import { STATUS_EFFECT_IDS, getStatusEffectRemaining } from './statusEffects';
import { WorldDirector, computeRunGrade, createSeededRng, hashStringToSeed } from './worldDirector';
import { spawnAmbientEntities } from './worldSpawner';

const CALM_WEATHER: WeatherState = {
  phase: 'noon', nextPhase: 'noon', blend: 1, windX: 0, windY: 0, gustStrength: 0, lightningFlash: 0, cycleLoop: 0,
};
const IDLE_INPUT = {
  steer: 0, boost: false, climbEdge: false, diveEdge: false, powerDiveEdge: false, skillEdge: false,
};
const EMPTY_FLIGHT_EV: FlightStepEvents = {
  startedBoost: false, triggeredSkill: null, skillEnded: null, triggeredDiveSurge: false,
  triggeredPowerDive: false, powerDiveFromStratosphere: false, powerDiveImpact: false,
  diveShockRadius: 0, enteredUltraLow: false, enteredStratosphere: false, startedWaterSkim: false,
  waterSkimBonusReady: false, triggeredThermal: null, altitudeChanged: null, inCbdLowBoost: false, boundaryPush: false,
};

describe('4-Aircraft Physics, Full-Map Bounds & Banking/Pitch Kinematics', () => {
  it('differentiates craft handling, exhaust configs, innate altitude traits, and signed bank/pitch', () => {
    const kite = createFlightState('swallow-kite');
    const biplane = createFlightState('red-biplane');
    const jet = createFlightState('pigeon-jet');
    const crane = createFlightState('imperial-crane');

    expect(biplane.maxHull).toBe(4);
    expect(kite.maxHull).toBe(3);
    expect(crane.shields).toBe(1);

    // Every aircraft's default skin has a distinct palette-matched exhaust style
    const exhaustStyles = new Set(ALL_AIRCRAFT_IDS.map((id) => resolveSkin(id).exhaust.style));
    expect(exhaustStyles.size).toBe(ALL_AIRCRAFT_IDS.length);

    // Sharp turn differentiates yaw snap & slip AND produces signed bankAngle
    const kiteMods = aggregateModifiers('swallow-kite', new Map());
    const jetMods = aggregateModifiers('pigeon-jet', new Map());
    for (let i = 0; i < 7; i++) {
      stepFlightPhysics(kite, { ...IDLE_INPUT, steer: 1 }, CALM_WEATHER, kiteMods, 0.05);
      stepFlightPhysics(jet, { ...IDLE_INPUT, steer: -1 }, CALM_WEATHER, jetMods, 0.05);
    }
    const kiteSlip = Math.abs(normalizeAngle(kite.heading - Math.atan2(kite.vy, kite.vx)));
    const jetSlip = Math.abs(normalizeAngle(jet.heading - Math.atan2(jet.vy, jet.vx)));
    expect(kite.angularVelocity).toBeGreaterThan(Math.abs(jet.angularVelocity) * 1.4);
    expect(jetSlip).toBeGreaterThan(kiteSlip * 2.5);
    expect(kite.bankAngle).toBeGreaterThan(0.4);
    expect(jet.bankAngle).toBeLessThan(-0.3);

    // Continuous climb produces sustained positive pitchAngle & glides smoothly to a damped intermediate stop!
    crane.x = 7600;
    crane.y = 10400; // open sky away from Jingshan thermal
    const craneMods = aggregateModifiers('imperial-crane', new Map());
    let sawDiscreteJolt = false;
    for (let i = 0; i < 6; i++) {
      const ev = stepFlightPhysics(crane, { ...IDLE_INPUT, climbAxis: 1 }, CALM_WEATHER, craneMods, 0.04);
      if (ev.altitudeChanged !== null) sawDiscreteJolt = true;
    }
    const midClimbAlt = crane.altitude01;
    expect(midClimbAlt).toBeGreaterThan(0.56);
    expect(midClimbAlt).toBeLessThan(0.88);
    expect(crane.pitchAngle).toBeGreaterThan(0.5);
    expect(crane.altVelocity).toBeGreaterThan(0.2);
    expect(sawDiscreteJolt).toBe(false);
    // Releasing climbAxis damps altVelocity smoothly to 0 and holds intermediate altitude (zero tier snapping!)
    for (let i = 0; i < 12; i++) stepFlightPhysics(crane, IDLE_INPUT, CALM_WEATHER, craneMods, 0.05);
    expect(Math.abs(crane.altVelocity)).toBeLessThan(0.01);
    expect(crane.altitude01).toBeGreaterThan(midClimbAlt);
    expect(crane.altitude01).toBeLessThan(0.68);
    expect(crane.altitudeMeters).toBeGreaterThan(1100);

    // Stronger boost acceleration delivers rapid speed punch
    const boostJet = createFlightState('pigeon-jet');
    const startSpeed = boostJet.speed;
    for (let i = 0; i < 6; i++) {
      stepFlightPhysics(boostJet, { ...IDLE_INPUT, boost: true }, CALM_WEATHER, jetMods, 0.05);
    }
    expect(boostJet.speed).toBeGreaterThan(startSpeed * 1.45);
  });

  it('unlocks full Greater Beijing bounds (including SE enclaves) and spawns rich outer-Beijing entities with seeded storms', () => {
    expect(SOFT_WORLD_BOUNDS.minX).toBeLessThanOrEqual(500);
    expect(SOFT_WORLD_BOUNDS.maxX).toBeGreaterThanOrEqual(16800);
    expect(SOFT_WORLD_BOUNDS.maxY).toBeGreaterThanOrEqual(17000);
    expect(OUTER_LANDMARKS.length).toBeGreaterThanOrEqual(12);
    expect(WIND_CORRIDORS.length).toBeGreaterThanOrEqual(11);
    expect(WIND_CORRIDORS.some((c) => c.halfWidth >= 260)).toBe(true);
    expect(THERMAL_ZONES.length).toBeGreaterThanOrEqual(25);

    const mods = aggregateModifiers('pigeon-jet', new Map());
    // Flying out to Badaling Great Wall (4770, 6468) and SE Enclaves (16119, 16541) has zero boundary push!
    const outerFlight = createFlightState('pigeon-jet', { x: 16119, y: 16541 }, 0);
    expect(stepFlightPhysics(outerFlight, IDLE_INPUT, CALM_WEATHER, mods, 0.05).boundaryPush).toBe(false);

    // Only outside FULL_WORLD_BOUNDS triggers aerodynamic turnback
    const oob = createFlightState('pigeon-jet', { x: SOFT_WORLD_BOUNDS.minX - 180, y: 10400 }, Math.PI);
    expect(stepFlightPhysics(oob, IDLE_INPUT, CALM_WEATHER, mods, 0.05).boundaryPush).toBe(true);

    // Spawning in outer Beijing creates rewards & uniquely seeded storm cells
    const entities: ReturnType<typeof WorldDirector.prototype.entities.slice> = [];
    let seq = 1;
    const rng = createSeededRng(424242);
    const stormWeather: WeatherState = { ...CALM_WEATHER, phase: 'storm', nextPhase: 'storm', gustStrength: 0.9 };
    for (let i = 0; i < 12; i++) {
      spawnAmbientEntities(entities, () => seq++, rng, { x: 11200, y: 5200 }, stormWeather, mods, 2.2, i === 0, 0);
    }
    expect(entities.length).toBeGreaterThan(10);
    expect(entities.some((e) => e.isSkyCache)).toBe(true);
    const storms = entities.filter((e) => e.type === 'storm_cell');
    expect(storms.length).toBeGreaterThanOrEqual(2);
    const stormSeeds = new Set(storms.map((s) => s.seed));
    expect(stormSeeds.size).toBe(storms.length);
  });
});

describe('5-Tier Altitude Breakthrough & Power Dive [F]', () => {
  it('enforces innate craft breakthroughs, relic unlocks, and full 5-tier access in Free Flight', () => {
    // Swallow Kite innately unlocks ultra_low; Imperial Crane innately unlocks stratosphere
    const kiteRange = getUnlockedAltitudeRange('swallow-kite', aggregateModifiers('swallow-kite', new Map()), false);
    expect(kiteRange.canUltraLow).toBe(true);
    expect(kiteRange.canStratosphere).toBe(false);

    const craneRange = getUnlockedAltitudeRange('imperial-crane', aggregateModifiers('imperial-crane', new Map()), false);
    expect(craneRange.canUltraLow).toBe(false);
    expect(craneRange.canStratosphere).toBe(true);

    // Biplane starts standard low..high, then unlocks both via Epic/Legendary relics
    const baseBiplane = getUnlockedAltitudeRange('red-biplane', aggregateModifiers('red-biplane', new Map()), false);
    expect(baseBiplane.canUltraLow).toBe(false);
    expect(baseBiplane.canStratosphere).toBe(false);

    const relicBiplane = getUnlockedAltitudeRange(
      'red-biplane',
      aggregateModifiers('red-biplane', new Map([['ground-effect-wings', 1], ['stratosphere-pinions', 1]])),
      false
    );
    expect(relicBiplane.canUltraLow).toBe(true);
    expect(relicBiplane.canStratosphere).toBe(true);

    // Free Flight unlocks ALL 5 tiers immediately on every craft
    const freeRange = getUnlockedAltitudeRange('red-biplane', aggregateModifiers('red-biplane', new Map()), true);
    expect(freeRange.canUltraLow).toBe(true);
    expect(freeRange.canStratosphere).toBe(true);
  });

  it('triggers Power Dive [F] from stratosphere -> low/ultra_low with meteor shockwave & boost surge', () => {
    const state = createFlightState('imperial-crane');
    const mods = aggregateModifiers('imperial-crane', new Map([['dive-shock-bomb', 1]]));
    state.altitudeTier = 'stratosphere';
    state.altitude01 = ALTITUDE_TIER_VALUES.stratosphere;
    state.boost = 35;

    const triggerEv = stepFlightPhysics(state, { ...IDLE_INPUT, powerDiveEdge: true }, CALM_WEATHER, mods, 0.016);
    expect(triggerEv.triggeredPowerDive).toBe(true);
    expect(triggerEv.powerDiveFromStratosphere).toBe(true);
    expect(state.targetAltitude01).toBeCloseTo(ALTITUDE_TIER_VALUES.low, 2);
    expect(state.powerDiveActive).toBe(true);
    expect(state.boost).toBeGreaterThan(70);

    // Step until pull-up impact fires and continuous altitude reaches low tier
    let impactRadius = 0;
    for (let i = 0; i < 40; i++) {
      const ev = stepFlightPhysics(state, IDLE_INPUT, CALM_WEATHER, mods, 0.03);
      expect(Number.isFinite(state.speed)).toBe(true);
      expect(Number.isFinite(state.altitude01)).toBe(true);
      expect(Number.isFinite(state.altitudeMeters)).toBe(true);
      if (ev.powerDiveImpact) {
        impactRadius = ev.diveShockRadius;
        break;
      }
    }
    expect(state.altitudeTier).toBe('low');
    expect(impactRadius).toBeGreaterThanOrEqual(150);
    expect(getStatusEffectRemaining(state.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE)).toBeGreaterThan(4.5);

    // Free-flight climb through high -> stratosphere (0.92..1.35) keeps all flight kinematics finite
    const freeClimb = createFlightState('swallow-kite', { x: 7600, y: 10400 }, -Math.PI * 0.5, FREE_FLIGHT_RULES);
    const freeMods = aggregateModifiers('swallow-kite', new Map());
    freeClimb.altitude01 = 0.88;
    for (let i = 0; i < 30; i++) {
      stepFlightPhysics(freeClimb, { ...IDLE_INPUT, climbAxis: 1 }, CALM_WEATHER, freeMods, 0.04);
      expect(Number.isFinite(freeClimb.speed)).toBe(true);
      expect(Number.isFinite(freeClimb.heading)).toBe(true);
      expect(Number.isFinite(freeClimb.altitudeMeters)).toBe(true);
    }
    expect(freeClimb.altitude01).toBeGreaterThan(1.1);
  });
});

describe('Pixel-Aligned Water Zones, Curved Wind Corridors & Snow Weather', () => {
  it('accurately detects all 34 pixel-verified Beijing water bodies (incl. hollow Forbidden Moat ring & outer reservoirs)', () => {
    expect(WATER_ZONES.length).toBeGreaterThanOrEqual(30);

    // Hollow ring: dry Taihedian center must NOT be water, moat perimeter (r=30..48) MUST be water!
    expect(findWaterZoneAt(7284, 10424)).toBeNull();
    expect(findWaterZoneAt(7284 + 38, 10424)?.id).toBe('forbidden-moat');

    // Core lakes & outer reservoirs match verified coords
    expect(findWaterZoneAt(6433, 9771)?.id).toBe('kunming-lake');
    expect(findWaterZoneAt(7269, 9562)?.id).toBe('olympic-waterway');
    expect(findWaterZoneAt(11088, 5137)?.id).toContain('miyun');

    // Water-skim refills boost faster at ultra_low than low
    const skim = createFlightState('swallow-kite', { x: 6433, y: 9771 });
    skim.altitudeTier = 'ultra_low';
    skim.altitude01 = ALTITUDE_TIER_VALUES.ultra_low;
    skim.boost = 15;
    const mods = aggregateModifiers('swallow-kite', new Map([['jade-wake', 1]]));
    let bonusReady = false;
    for (let i = 0; i < 40; i++) {
      skim.x = 6433;
      skim.y = 9771;
      if (stepFlightPhysics(skim, IDLE_INPUT, CALM_WEATHER, mods, 0.05).waterSkimBonusReady) bonusReady = true;
    }
    expect(skim.skimmingWater).toBe(true);
    expect(skim.boost).toBeGreaterThan(90);
    expect(bonusReady).toBe(true);

    // Organic multi-point curved WindCorridors work along segment tangents
    const cbd = WIND_CORRIDORS.find((c) => c.id === 'cbd-wind-tunnel')!;
    expect(cbd.points.length).toBeGreaterThanOrEqual(3);
    const p0 = cbd.points[0];
    const p1 = cbd.points[1];
    const midX = (p0.x + p1.x) * 0.5;
    const midY = (p0.y + p1.y) * 0.5;
    const angle = Math.atan2(p1.y - p0.y, p1.x - p0.x);
    expect(findWindCorridor(midX, midY, angle)?.aligned).toBe(true);
    expect(findWindCorridor(midX, midY, angle + Math.PI * 0.5)?.aligned).toBe(false);

    // Thermal lift works in outer Beijing too
    const thermal = THERMAL_ZONES[0];
    const th = createFlightState('swallow-kite', thermal.coord);
    th.altitudeTier = 'low';
    th.altitude01 = ALTITUDE_TIER_VALUES.low;
    expect(stepFlightPhysics(th, IDLE_INPUT, CALM_WEATHER, mods, 0.03).triggeredThermal?.id).toBe(thermal.id);

    // Snow weather phase shifts & blends smoothly with winter wind and 1.5x score multiplier
    expect(WEATHER_META.snow.labelZh).toBe('瑞雪纷飞');
    expect(WEATHER_META.snow.scoreMult).toBe(1.5);
    const ws: WeatherState = { ...CALM_WEATHER };
    const wEvents: ReturnType<WorldDirector['update']> = [];
    shiftWeatherPhase(true, ws, 'snow', MAP_CONSTANTS.START_COORD, wEvents);
    expect(ws.nextPhase).toBe('snow');
    const snowRng = createSeededRng(777);
    let thunder = 10;
    for (let i = 0; i < 40; i++) thunder = stepWeatherState(ws, thunder, snowRng, 0.1, wEvents);
    expect(ws.phase).toBe('snow');
    expect(ws.windX).toBeCloseTo(WEATHER_META.snow.windX, 1);
  });
});

describe('Signature Active Skills, Unified Rarities & Express 3-Act Campaign', () => {
  it('validates unified 4-tier rarity system across all 20 upgrades and triggers all 4 craft Active Skills', () => {
    expect(UPGRADES.length).toBe(20);
    for (const u of UPGRADES) {
      expect(RARITY_META[u.rarity]).toBeDefined();
      expect(u.effectSummary.length).toBeGreaterThan(2);
    }

    // Gale Snap + dual charges
    const kite = createFlightState('swallow-kite', { x: 7300, y: 10400 }, 0);
    kite.boost = 30;
    const kiteMods = aggregateModifiers('swallow-kite', new Map([['skill-overclock', 1]]));
    const kiteEv = stepFlightPhysics(kite, { ...IDLE_INPUT, skillEdge: true }, CALM_WEATHER, kiteMods, 0.016);
    expect(kiteEv.triggeredSkill).toBe('gale_snap');
    expect(kite.skill.maxCharges).toBe(2);
    expect(kite.boost).toBeGreaterThan(60);

    // Barrel Ram smashes Storm Cell with zero damage and +clock
    const biplane = createFlightState('red-biplane', { x: 7300, y: 10400 }, 0);
    const biMods = aggregateModifiers('red-biplane', new Map());
    const biEv = stepFlightPhysics(biplane, { ...IDLE_INPUT, skillEdge: true }, CALM_WEATHER, biMods, 0.016);
    expect(biEv.triggeredSkill).toBe('barrel_ram');
    const dirRam = new WorldDirector('express', null, []);
    const startClock = dirRam.clockSec!;
    dirRam.entities = [
      { id: 2, seed: 102, type: 'storm_cell', x: 7335, y: 10400, vx: 0, vy: 0, heading: 0, altitudeTier: 'mid', altitude01: 0.5, radius: 38, age: 0, grazed: false, collected: false },
    ];
    const ramEvents = dirRam.update(0.05, biplane, biEv, biMods, new Map());
    expect(ramEvents.some((e) => e.kind === 'shatter')).toBe(true);
    expect(ramEvents.some((e) => e.kind === 'damage')).toBe(false);
    expect(dirRam.clockSec!).toBeGreaterThan(startClock);

    // Mach Burst clears hazards ahead; Celestial Phase slows time & supports cooldown refund
    const jet = createFlightState('pigeon-jet', { x: 7300, y: 10400 }, 0);
    const jetMods = aggregateModifiers('pigeon-jet', new Map());
    const jetEv = stepFlightPhysics(jet, { ...IDLE_INPUT, skillEdge: true }, CALM_WEATHER, jetMods, 0.016);
    expect(jetEv.triggeredSkill).toBe('mach_burst');

    const crane = createFlightState('imperial-crane', { x: 7300, y: 10400 }, 0);
    const craneEv = stepFlightPhysics(crane, { ...IDLE_INPUT, skillEdge: true }, CALM_WEATHER, aggregateModifiers('imperial-crane', new Map()), 0.016);
    expect(craneEv.triggeredSkill).toBe('celestial_phase');
    expect(crane.timeScale).toBeLessThan(0.8);
    const cdBefore = crane.skill.cooldownRemaining;
    refundSkillCooldown(crane, 2.0);
    expect(crane.skill.cooldownRemaining).toBeCloseTo(cdBefore - 2.0, 2);
  });

  it('progresses Express through 3 distinct Acts (古堡晨钟 -> 环城逐风 -> 雷雪决战) to Victory & Endless Overdrive', () => {
    const mods = aggregateModifiers('red-biplane', new Map([['fever-overdrive', 1]]));
    const dir = new WorldDirector('express', null, []);
    const start = LANDMARK_BY_ID['forbidden-city'].coord;
    dir.initialize(start, mods);
    expect(dir.actTransitionBanner?.act).toBe(1);

    const flight = createFlightState('red-biplane', start);
    flight.altitudeTier = 'low';
    flight.altitude01 = ALTITUDE_TIER_VALUES.low;

    const landmarks = [
      'tiananmen', 'drum-tower', 'birds-nest',
      'cbd-china-zun', 'chaoyang-park', 'temple-of-heaven',
      'summer-palace', 'beihai-park', 'olympic-tower', 'badaling-great-wall',
    ];

    let stageClears = 0;
    let sawVictory = false;
    let sawAct2Banner = false;
    let sawAct3Banner = false;

    for (let i = 0; i < EXPRESS_VICTORY_STOPS; i++) {
      const lm = LANDMARK_BY_ID[landmarks[i]];
      (dir.session as ExpressSession).contracts[0] = {
        id: `exp_${i}`,
        landmarkId: lm.id,
        tier: 'hop',
        condition: 'low_pass',
        rewardScore: lm.baseScore,
        rewardClock: 10,
        distancePx: 200,
      };
      flight.x = lm.coord.x;
      flight.y = lm.coord.y;
      const evs = dir.update(0.05, flight, EMPTY_FLIGHT_EV, mods, new Map());
      if (evs.some((e) => e.kind === 'act_transition' || e.kind === 'stage_clear')) stageClears += 1;
      if (evs.some((e) => e.kind === 'victory')) sawVictory = true;
      if (dir.actTransitionBanner?.act === 2) sawAct2Banner = true;
      if (dir.actTransitionBanner?.act === 3) sawAct3Banner = true;
    }

    expect(dir.deliveries).toBe(10);
    expect(stageClears).toBe(2);
    expect(sawAct2Banner).toBe(true);
    expect(sawAct3Banner).toBe(true);
    expect(sawVictory).toBe(true);
    expect(dir.outcome).toBe('express_victory');

    (dir.session as ExpressSession).enterEndlessOverdrive(dir, flight, mods);
    expect(dir.outcome).toBe('in_progress');
    expect(dir.endlessOverdrive).toBe(true);
    expect(dir.stage.act).toBe(4);
  });
});

describe('Expedition Extraction Mode, 2 Enclave Vaults, Free-Flight Sandbox & Manual Settlement', () => {
  it('runs Mode 2 extraction lifecycle: raidConfig, crate scan, safebox, bounty, rival smash, enclave vaults & settlement', () => {
    const mods = aggregateModifiers('imperial-crane', new Map());
    const start = LANDMARK_BY_ID['forbidden-city'].coord;
    const dir = new WorldDirector('expedition', null, [], [], 'imperial-crane', {
      difficultyId: 'ring_expedition',
      equippedGear: ['red_radar', 'heavy_armor_coat'],
    });
    dir.initialize(start, mods);
    const session = dir.session as ExpeditionSession;
    expect(dir.clockSec).toBe(210);
    expect(session.crates.getCrates().length).toBeGreaterThanOrEqual(15);
    expect(session.extraction.getPoints().length).toBe(5);

    const flight = createFlightState('imperial-crane', start);
    flight.altitudeTier = 'low';
    flight.altitude01 = ALTITUDE_TIER_VALUES.low;
    const baseMaxHull = flight.maxHull;

    const crate = session.crates.getCrates()[0];
    flight.x = crate.coord.x; flight.y = crate.coord.y;
    let sawReveal = false;
    for (let i = 0; i < 65 && !sawReveal; i++) {
      if (dir.update(0.05, flight, EMPTY_FLIGHT_EV, mods, new Map()).some((e) => e.kind === 'loot_reveal')) sawReveal = true;
    }
    expect(flight.maxHull).toBe(baseMaxHull + 1);
    expect(sawReveal).toBe(true);
    expect(session.cargo.getCargoSummary().placements.length).toBeGreaterThanOrEqual(1);

    session.debugSpawnLoot('imperial-nine-dragon-seal', dir, flight);
    const safeRed = session.cargo.getCargoSummary().safePlacements.find((p) => p.itemId === 'imperial-nine-dragon-seal');
    if (safeRed) session.cargo.moveToBay(safeRed.instanceId);
    const rival = session.rivals.getRivals()[0];
    rival.hull = 2;
    rival.shield = 0;
    flight.x = rival.coord.x; flight.y = rival.coord.y;
    const combatEvs = dir.update(0.05, flight, { ...EMPTY_FLIGHT_EV, powerDiveImpact: true, diveShockRadius: 160 }, mods, new Map());
    expect(combatEvs.some((e) => e.kind === 'red_bounty')).toBe(true);
    expect(combatEvs.some((e) => e.kind === 'rival_smash')).toBe(true);
    expect(session.crates.getDroppedBags().length).toBeGreaterThanOrEqual(1);

    flight.x = BEIJING_ENCLAVES[0].coord.x; flight.y = BEIJING_ENCLAVES[0].coord.y;
    expect(dir.update(0.05, flight, EMPTY_FLIGHT_EV, mods, new Map()).some((e) => e.kind === 'enclave_discover')).toBe(true);
    expect(session.crates.getCrates().some((c) => c.tier === 'enclave_vault')).toBe(true);

    const extEvs: ReturnType<WorldDirector['update']> = [];
    expect(session.debugCompleteExtract(dir, flight, extEvs)).toBe(true);
    expect(dir.outcome).toBe('expedition_complete');
    expect(extEvs.some((e) => e.kind === 'extract_complete')).toBe(true);
    const settled = settleRunAndBuildPostcard({ mode: 'expedition', flight, director: dir, progress: createDefaultProgress(), paintStrokes: [] });
    expect(settled.postcard.expeditionSettlement?.extracted).toBe(true);
    expect(settled.progress.expeditionStash.totalExtractions).toBe(1);
    expect(Object.keys(settled.progress.expeditionStash.museum).length).toBeGreaterThanOrEqual(1);
  });

  it('supports Free-Flight zero-CD, invincibility, craft hot-swap, Sky-Canvas painting & Manual End Settlement across all modes', () => {
    const flight = createFlightState('swallow-kite', { x: 7300, y: 10400 }, 0.4, FREE_FLIGHT_RULES);
    const mods = aggregateModifiers('swallow-kite', new Map());

    // Zero skill CD in Free Flight
    const ev1 = stepFlightPhysics(flight, { ...IDLE_INPUT, skillEdge: true }, CALM_WEATHER, mods, 0.016);
    expect(ev1.triggeredSkill).toBe('gale_snap');
    expect(flight.skill.cooldownRemaining).toBe(0);
    expect(flight.skill.isReady).toBe(true);

    // Invincible in Free Flight even when colliding with storm_cell
    const freeDir = new WorldDirector('free-flight', null, []);
    freeDir.initialize({ x: 7300, y: 10400 }, mods);
    freeDir.entities = [
      { id: 9, seed: 99, type: 'storm_cell', x: 7300, y: 10400, vx: 0, vy: 0, heading: 0, altitudeTier: 'mid', altitude01: 0.5, radius: 42, age: 0, grazed: false, collected: false },
    ];
    const startHull = flight.hull;
    const hitEvs = freeDir.update(0.05, flight, EMPTY_FLIGHT_EV, mods, new Map());
    expect(hitEvs.some((e) => e.kind === 'damage')).toBe(false);
    expect(flight.hull).toBe(startHull);

    // Hot-swap aircraft preserves position, heading, and altitude
    const prevX = flight.x;
    const prevY = flight.y;
    const prevHeading = flight.heading;
    swapFlightAircraft(flight, 'pigeon-jet', aggregateModifiers('pigeon-jet', new Map()));
    expect(flight.aircraftId).toBe('pigeon-jet');
    expect(flight.x).toBe(prevX);
    expect(flight.y).toBe(prevY);
    expect(flight.heading).toBe(prevHeading);
    expect(flight.skill.id).toBe('mach_burst');

    // Sky-Canvas multi-color stroke sampling, teleport break, undo, export
    const skyCanvas = new SkyCanvas();
    expect(skyCanvas.toggle()).toBe(true);
    skyCanvas.setColor(SKY_PAINT_PALETTE[1].color);
    skyCanvas.setWidth(14);
    for (let i = 0; i < 6; i++) skyCanvas.sample(7300 + i * 10, 10400 + i * 4, 1.2, true);
    // Teleport jump > 220px creates a clean separate stroke without straight artifact line
    skyCanvas.sample(8000, 10800, 1.0, false);
    skyCanvas.sample(8020, 10810, 1.0, false);
    expect(skyCanvas.getState().strokeCount).toBe(2);
    expect(skyCanvas.exportStrokes().length).toBe(2);
    expect(skyCanvas.undo()).toBe(true);
    expect(skyCanvas.getState().strokeCount).toBe(1);

    // Manual End Settlement builds valid PostcardSummary in ALL modes
    freeDir.outcome = 'free_flight_complete';
    const settledFree = settleRunAndBuildPostcard({
      mode: 'free-flight',
      flight,
      director: freeDir,
      progress: createDefaultProgress(),
      paintStrokes: skyCanvas.exportStrokes(),
    });
    expect(settledFree.postcard.data.outcome).toBe('free_flight_complete');
    expect(settledFree.postcard.data.paintStrokes.length).toBe(1);

    const expDir = new WorldDirector('express', null, []);
    expDir.initialize({ x: 7300, y: 10400 }, mods);
    expDir.outcome = 'manual_finish';
    const settledManual = settleRunAndBuildPostcard({
      mode: 'express',
      flight,
      director: expDir,
      progress: createDefaultProgress(),
      paintStrokes: [],
    });
    expect(settledManual.postcard.data.outcome).toBe('manual_finish');
  });
});

describe('Storage, Enclave Persistence, Grades & HUD Snapshot', () => {
  beforeEach(() => {
    saveProgress(createDefaultProgress());
  });

  it('persists Enclave trophies, Expedition Medals, Mastery Badges & safe HUD snapshot fields', () => {
    const initial = loadProgress();
    expect(initial.unlockedAircraft).toEqual(['swallow-kite', 'red-biplane']);

    const encRes = recordEnclaveDiscovery(initial, 'qinghe-west-exclave');
    expect(encRes.isNew).toBe(true);
    expect(recordEnclaveDiscovery(encRes.progress, 'qinghe-west-exclave').isNew).toBe(false);

    const runResult = recordRunCompletion(encRes.progress, {
      aircraftId: 'imperial-crane',
      outcome: 'expedition_complete',
      score: 26500,
      maxCombo: 9,
      deliveries: 6,
      distanceKm: 18.4,
      dailySeed: '2026-12-24',
      dailyMedal: 's_plus',
      dailyObjectivesCompleted: 3,
      stampsEarned: ['forbidden-city', 'badaling-great-wall'],
      enclavesFound: ['qinghe-west-exclave'],
      stuntsPerformed: ['enclave_explorer'],
    });

    expect(runResult.isNewBestScore).toBe(true);
    expect(runResult.newlyMasteredAircraft).toEqual(['imperial-crane']);

    const reloaded = loadProgress();
    expect(reloaded.discoveredEnclaves).toContain('qinghe-west-exclave');
    expect(reloaded.masteredAircraft).toContain('imperial-crane');

    const stampRes = recordStampDiscovery(reloaded, 'olympic-tower');
    expect(stampRes.isNew).toBe(true);
    expect(recordStampDiscovery(stampRes.progress, 'olympic-tower').isNew).toBe(false);

    // Seeded RNG & grades
    const rngA = createSeededRng(hashStringToSeed('2026-12-24'));
    const rngB = createSeededRng(hashStringToSeed('2026-12-24'));
    expect(Array.from({ length: 8 }, () => rngA())).toEqual(Array.from({ length: 8 }, () => rngB()));
    expect(computeRunGrade(35000)).toBe('S+');
    expect(computeRunGrade(21000)).toBe('S');
    expect(computeRunGrade(11000)).toBe('A');
    expect(computeRunGrade(5000)).toBe('B');
    expect(computeRunGrade(1200)).toBe('C');

    // HUD Snapshot exposes breakthrough, Power Dive, paintState, and safe compass bounds
    const start = LANDMARK_BY_ID['forbidden-city'].coord;
    const flight = createFlightState('imperial-crane', start);
    flight.altitudeTier = 'stratosphere';
    flight.altitude01 = ALTITUDE_TIER_VALUES.stratosphere;
    flight.canPowerDive = true;
    const mods = aggregateModifiers('imperial-crane', new Map([['magnet-tether', 1], ['skill-overclock', 1]]));
    const dir = new WorldDirector('expedition', '2026-12-24', [], []);
    dir.initialize(start, mods);
    const cam = new FlightCamera(start.x, start.y, 1440, 900);
    const snap = buildHudSnapshot({
      status: 'playing',
      mode: 'expedition',
      flight,
      director: dir,
      modifiers: mods,
      camera: cam,
      collectedUpgrades: new Map([['magnet-tether', 1], ['skill-overclock', 1]]),
      paintState: new SkyCanvas().getState(),
      pointerSteerEnabled: false,
      postcard: null,
      progress: reloaded,
      viewportW: 1440,
      viewportH: 900,
    });

    expect(snap.canStratosphere).toBe(true);
    expect(snap.canPowerDive).toBe(true);
    expect(snap.expedition).not.toBeNull();
    expect(snap.expedition?.extractionPoints.length).toBe(5);
    expect(snap.radarBlips.some((b) => b.kind === 'extract_point')).toBe(true);
    expect(snap.activeAircraftId).toBe('imperial-crane');
    expect(snap.paintState.enabled).toBe(false);
    for (const target of snap.compassTargets) {
      if (!target.onScreen) {
        expect(target.screenX).toBeGreaterThanOrEqual(132);
        expect(target.screenX).toBeLessThanOrEqual(1440 - 158);
        expect(target.screenY).toBeGreaterThanOrEqual(148);
        expect(target.screenY).toBeLessThanOrEqual(900 - 104);
      }
    }
  });
});
