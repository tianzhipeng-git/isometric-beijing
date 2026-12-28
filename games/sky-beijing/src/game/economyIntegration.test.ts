/**
 * Runtime Economy, Stat-Resolver, Unlock Enforcement, Legacy Migration & Settlement Integration Tests.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  EXPRESS_DIFFICULTY_BY_ID,
  STARTER_AIRCRAFT_IDS,
  getAircraftPrice,
} from '../balance';
import { ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { FlightCamera } from '../engine/camera';
import { MAP_CONSTANTS, type EconomyRewardLine } from '../types';
import {
  applyWorldEventSideEffects,
  executeAircraftHotSwap,
  settleRunAndBuildPostcard,
} from './controllerHelpers';
import { bootstrapPlayRuntime } from './controllerRuntime';
import {
  exchangeCourierFundsAndSave,
  exchangeJingchaoAndSave,
  grantSkyCoinsAndSave,
  purchaseAircraftAndSave,
  purchaseSkinAndSave,
  resolvePlayableAircraftForMode,
  resolveRuntimeAircraftBuild,
  setExpressDifficultyAndSave,
  upgradeAircraftTrackAndSave,
} from './economyBridge';
import { buildHudSnapshot } from './hudBuilder';
import { CourierSession } from './modes/courierSession';
import { ExpeditionSession } from './modes/expeditionSession';
import { ExpressSession } from './modes/expressSession';
import { FREE_FLIGHT_RULES } from './modes/registry';
import { aggregateModifiers, createFlightState } from './physics';
import {
  STORAGE_KEY,
  addAndSaveCourierFunds,
  addAndSaveJingchao,
  createDefaultProgress,
  loadProgress,
  recordStampDiscovery,
  saveProgress,
} from './storage';
import { SkyCanvas } from './skyCanvas';
import { VfxSystem } from '../art/vfx';
import { WorldDirector } from './worldDirector';

describe('Economy, Progression & StatResolver Runtime Integration', () => {
  beforeEach(() => {
    saveProgress(createDefaultProgress());
  });

  it('migrates legacy v2 progress gracefully with starter compensation and valid unlocked craft', () => {
    const legacyV2 = {
      bestScore: 24000,
      bestCombo: 9,
      totalDeliveries: 35,
      totalDistanceKm: 42.5,
      totalRuns: 6,
      expressVictories: 2,
      discoveredLandmarks: ['forbidden-city', 'badaling-great-wall'],
      discoveredEnclaves: ['qinghe-west-exclave'],
      unlockedAircraft: [...ALL_AIRCRAFT_IDS],
      masteredAircraft: ['swallow-kite'],
      selectedAircraft: 'pigeon-jet', // locked under new progression -> must fall back
      selectedSkins: { 'swallow-kite': 'swallow-kite-sakura' }, // locked -> must be stripped
      unlockedStunts: ['central_axis'],
      expeditionStash: {
        version: 1,
        jingchao: 250_000,
        totalRaids: 2,
        totalExtractions: 1,
        redExtractedCount: 1,
        bestRaidValue: 320_000,
        museum: {
          'sugar-hulu-charm': { itemId: 'sugar-hulu-charm', firstExtractedAt: '2026-12-01', extractedCount: 1, highestValue: 18000 },
        },
        lastDifficultyId: 'hutong_knife',
        lastGearIds: [],
      },
    };
    const storage = globalThis.localStorage;
    if (storage) {
      storage.setItem(STORAGE_KEY, JSON.stringify(legacyV2));
      const migrated = loadProgress();
      expect(migrated.bestScore).toBe(24000);
      expect(migrated.totalRuns).toBe(6);
      expect(migrated.unlockedAircraft).toEqual([...STARTER_AIRCRAFT_IDS]);
      expect(migrated.selectedAircraft).toBe('swallow-kite');
      expect(migrated.selectedSkins['swallow-kite']).toBeUndefined();
      expect(migrated.economy.skyCoins).toBeGreaterThan(0);
      expect(migrated.economy.claimedLandmarkRewards).toEqual(['forbidden-city', 'badaling-great-wall']);
      expect(migrated.economy.claimedEnclaveRewards).toEqual(['qinghe-west-exclave']);
      expect(migrated.economy.claimedMuseumRewards).toEqual(['sugar-hulu-charm']);
    }
  });

  it('enforces unlocked aircraft in active modes while allowing all 8 aircraft trials in Free Flight', () => {
    const progress = createDefaultProgress();
    expect(resolvePlayableAircraftForMode(progress, 'express', 'rocket-pulse')).toBe('swallow-kite');
    expect(resolvePlayableAircraftForMode(progress, 'expedition', 'pigeon-jet')).toBe('swallow-kite');
    expect(resolvePlayableAircraftForMode(progress, 'courier', 'mech-ornithopter')).toBe('swallow-kite');
    for (const id of ALL_AIRCRAFT_IDS) {
      expect(resolvePlayableAircraftForMode(progress, 'free-flight', id)).toBe(id);
    }

    // Bootstrapping Free Flight with a locked craft marks isTrialAircraft without overwriting selectedAircraft
    const run = bootstrapPlayRuntime({
      progress,
      mode: 'free-flight',
      startCoord: MAP_CONSTANTS.START_COORD,
      aircraftId: 'rocket-pulse',
    });
    expect(run.chosenId).toBe('rocket-pulse');
    expect(run.flight.aircraftId).toBe('rocket-pulse');
    expect(run.progress.selectedAircraft).toBe('swallow-kite');

    const cam = new FlightCamera(run.flight.x, run.flight.y, 1280, 720);
    const snap = buildHudSnapshot({
      status: 'playing', mode: 'free-flight', flight: run.flight, director: run.director,
      modifiers: run.modifiers, camera: cam, collectedUpgrades: new Map(),
      paintState: new SkyCanvas().getState(), pointerSteerEnabled: false, postcard: null,
      progress: run.progress, viewportW: 1280, viewportH: 720,
    });
    expect(snap.isTrialAircraft).toBe(true);

    // Hot-swapping to another locked craft in Free Flight succeeds without corrupting selectedAircraft
    const swapped = executeAircraftHotSwap({
      aircraftId: 'maglev-dart',
      flight: run.flight,
      progress: run.progress,
      collectedUpgrades: new Map(),
      vfx: new VfxSystem(),
      director: run.director,
    });
    expect(swapped.changed).toBe(true);
    expect(run.flight.aircraftId).toBe('maglev-dart');
    expect(swapped.progress.selectedAircraft).toBe('swallow-kite');
  });

  it('wires 3-track upgrades into physics, Expedition cargo/safebox/scan, and Courier bay/weight/thermo', () => {
    let progress = grantSkyCoinsAndSave(createDefaultProgress(), 50_000);
    const baseBuild = resolveRuntimeAircraftBuild({ progress, mode: 'express', aircraftId: 'swallow-kite' });
    const baseFlight = createFlightState('swallow-kite', MAP_CONSTANTS.START_COORD, 0, undefined, undefined, baseBuild);

    for (const track of ['propulsion', 'airframe', 'avionics'] as const) {
      for (let lv = 0; lv < 3; lv++) {
        const up = upgradeAircraftTrackAndSave(progress, 'swallow-kite', track);
        expect(up.result.ok).toBe(true);
        progress = up.progress;
      }
    }

    const upgradedBuild = resolveRuntimeAircraftBuild({ progress, mode: 'express', aircraftId: 'swallow-kite' });
    const upgradedFlight = createFlightState('swallow-kite', MAP_CONSTANTS.START_COORD, 0, undefined, undefined, upgradedBuild);
    const upgradedMods = aggregateModifiers('swallow-kite', new Map(), upgradedBuild);
    expect(upgradedBuild.compositeLevel).toBe(5);
    expect(upgradedFlight.effectiveStats.cruiseSpeed).toBeGreaterThan(baseFlight.effectiveStats.cruiseSpeed);
    expect(upgradedFlight.effectiveStats.turnRate).toBeGreaterThan(baseFlight.effectiveStats.turnRate);
    expect(upgradedFlight.effectiveStats.stability).toBeGreaterThan(baseFlight.effectiveStats.stability);
    expect(upgradedFlight.maxHull).toBe(baseFlight.maxHull + 1);
    expect(upgradedFlight.skill.cooldownMax).toBeLessThan(baseFlight.skill.cooldownMax);
    expect(upgradedMods.deliveryRadiusMult).toBeGreaterThan(0);

    // Expedition receives upgraded safebox, weight, and scanSpeed without double-adding gear hull
    const expRun = bootstrapPlayRuntime({
      progress,
      mode: 'expedition',
      startCoord: MAP_CONSTANTS.START_COORD,
      aircraftId: 'swallow-kite',
      raidConfig: { difficultyId: 'hutong_knife', equippedGear: ['heavy_armor_coat'] },
    });
    const expSession = expRun.director.session as ExpeditionSession;
    expect(expSession.cargo.safeDims.cols).toBe(expRun.build.expedition.safeCols);
    expect(expSession.cargo.maxWeight).toBe(expRun.build.expedition.maxWeight);
    expect(expRun.flight.maxHull).toBe(expRun.build.stats.maxHull);

    // Courier receives upgraded insulated/padded slots and maxWeightKg
    const baseCourierBuild = resolveRuntimeAircraftBuild({
      progress: createDefaultProgress(), mode: 'courier', aircraftId: 'swallow-kite',
    });
    const courierRun = bootstrapPlayRuntime({
      progress,
      mode: 'courier',
      startCoord: MAP_CONSTANTS.START_COORD,
      aircraftId: 'swallow-kite',
    });
    const courierSession = courierRun.director.session as CourierSession;
    expect(courierSession.pack.maxWeightKg).toBeGreaterThan(baseCourierBuild.courier.maxWeightKg);
  });

  it('wires Express 3-tier difficulty (standard/gale/apex) into clock, threat, telegraphs, and skyCoins settlement', () => {
    const progress = setExpressDifficultyAndSave(createDefaultProgress(), 'apex');
    expect(progress.economy.selectedExpressDifficulty).toBe('apex');

    const stdRun = bootstrapPlayRuntime({
      progress, mode: 'express', startCoord: MAP_CONSTANTS.START_COORD,
      aircraftId: 'swallow-kite', expressDifficultyId: 'standard',
    });
    const apexRun = bootstrapPlayRuntime({
      progress, mode: 'express', startCoord: MAP_CONSTANTS.START_COORD,
      aircraftId: 'swallow-kite', expressDifficultyId: 'apex',
    });

    expect(stdRun.director.clockSec).toBe(EXPRESS_DIFFICULTY_BY_ID.standard.startingClockSec);
    expect(apexRun.director.clockSec).toBe(EXPRESS_DIFFICULTY_BY_ID.apex.startingClockSec);
    expect(apexRun.director.stage.threatLevel).toBeGreaterThan(stdRun.director.stage.threatLevel);
    const stdSession = stdRun.director.session as ExpressSession;
    const apexSession = apexRun.director.session as ExpressSession;
    // Act 1 has no lightning (intervalSec = 0)
    expect(stdSession.getTelegraphSchedule(stdRun.director)[0].intervalSec).toBe(0);
    // Act 3 lightning & gust intervals tighten on apex difficulty
    stdRun.director.deliveries = 7;
    stdRun.director.stage = stdSession.getStageInfo(stdRun.director);
    apexRun.director.deliveries = 7;
    apexRun.director.stage = apexSession.getStageInfo(apexRun.director);
    expect(apexSession.getTelegraphSchedule(apexRun.director)[0].intervalSec)
      .toBeLessThan(stdSession.getTelegraphSchedule(stdRun.director)[0].intervalSec);
    expect(apexSession.getTelegraphSchedule(apexRun.director)[1].intervalSec)
      .toBeLessThan(stdSession.getTelegraphSchedule(stdRun.director)[1].intervalSec);

    // Simulate Express completion + mid-run discovery without double-crediting
    apexRun.director.deliveries = 10;
    apexRun.director.durationSec = 240;
    apexRun.director.score = 35000;
    apexRun.director.maxCombo = 9;
    apexRun.director.outcome = 'express_victory';
    const discoveryLines: EconomyRewardLine[] = [];
    const postDisc = applyWorldEventSideEffects([], ['forbidden-city'], 0, apexRun.progress, discoveryLines);
    expect(discoveryLines.length).toBe(1);
    const midBalance = postDisc.economy.skyCoins;
    expect(midBalance).toBe(discoveryLines[0].amount);

    apexRun.director.discoveredInRun.add('forbidden-city');
    const settled = settleRunAndBuildPostcard({
      mode: 'express',
      flight: apexRun.flight,
      director: apexRun.director,
      progress: postDisc,
      paintStrokes: [],
      runDiscoveryLines: discoveryLines,
    });
    const econ = settled.postcard.economySettlement!;
    expect(econ.directSkyCoins).toBeGreaterThan(0);
    expect(econ.discoverySkyCoins).toBe(discoveryLines[0].amount);
    expect(econ.totalSkyCoins).toBe(econ.directSkyCoins + econ.discoverySkyCoins);
    expect(econ.previousBalance).toBe(0);
    expect(econ.newBalance).toBe(econ.totalSkyCoins);
    expect(settled.progress.economy.skyCoins).toBe(econ.newBalance);
  });

  it('settles Free Flight immediate discovery rewards, Expedition museum bonuses, purchases, and exchanges', () => {
    let progress = createDefaultProgress();
    const disc1 = recordStampDiscovery(progress, 'forbidden-city');
    expect(disc1.isNew).toBe(true);
    expect(disc1.skyCoinsGained).toBeGreaterThan(0);
    expect(recordStampDiscovery(disc1.progress, 'forbidden-city').skyCoinsGained).toBe(0);

    // Expedition museum first-discovery skyCoins bonus
    const expRun = bootstrapPlayRuntime({
      progress: disc1.progress,
      mode: 'expedition',
      startCoord: MAP_CONSTANTS.START_COORD,
      aircraftId: 'swallow-kite',
      raidConfig: { difficultyId: 'hutong_knife', equippedGear: [] },
    });
    const expSess = expRun.director.session as ExpeditionSession;
    expSess.debugSpawnLoot('imperial-nine-dragon-seal', expRun.director, expRun.flight);
    expSess.debugCompleteExtract(expRun.director, expRun.flight);
    const settledExp = settleRunAndBuildPostcard({
      mode: 'expedition',
      flight: expRun.flight,
      director: expRun.director,
      progress: expRun.progress,
      paintStrokes: [],
    });
    expect(settledExp.postcard.economySettlement!.museumSkyCoins).toBeGreaterThan(0);
    expect(settledExp.progress.economy.claimedMuseumRewards).toContain('imperial-nine-dragon-seal');

    // Aircraft + skin purchase
    progress = grantSkyCoinsAndSave(settledExp.progress, getAircraftPrice('pigeon-jet') + 5000);
    const buyCraft = purchaseAircraftAndSave(progress, 'pigeon-jet');
    expect(buyCraft.result.ok).toBe(true);
    expect(buyCraft.progress.unlockedAircraft).toContain('pigeon-jet');
    const buySkin = purchaseSkinAndSave(buyCraft.progress, 'pigeon-jet-cyber');
    expect(buySkin.result.ok).toBe(true);
    expect(buySkin.progress.economy.unlockedSkins).toContain('pigeon-jet-cyber');
    const lockedLegendary = purchaseSkinAndSave(buySkin.progress, 'pigeon-jet-starlight');
    expect(lockedLegendary.result.ok).toBe(false);
    expect(lockedLegendary.result.error).toBe('MILESTONE_NOT_MET');

    // Overflow currency exchange obeys reserve floors
    progress = addAndSaveJingchao(buySkin.progress, 300_000);
    const exJ = exchangeJingchaoAndSave(progress, 200_000);
    expect(exJ.result.ok).toBe(true);
    expect(exJ.result.skyCoinsGained).toBeGreaterThan(0);
    expect(exJ.progress.expeditionStash.jingchao).toBeGreaterThanOrEqual(100_000);

    progress = addAndSaveCourierFunds(exJ.progress, 2500);
    const exC = exchangeCourierFundsAndSave(progress, 1000);
    expect(exC.result.ok).toBe(true);
    expect(exC.result.skyCoinsGained).toBeGreaterThan(0);
    expect(exC.progress.courierProfile.courierFunds).toBeGreaterThanOrEqual(1000);

    // Free Flight settles zero direct time-farming skyCoins
    const ffDir = new WorldDirector('free-flight', null);
    ffDir.initialize(MAP_CONSTANTS.START_COORD, aggregateModifiers('swallow-kite', new Map()));
    ffDir.durationSec = 600;
    ffDir.finishEarly();
    const ffSettled = settleRunAndBuildPostcard({
      mode: 'free-flight',
      flight: createFlightState('swallow-kite', MAP_CONSTANTS.START_COORD, 0, FREE_FLIGHT_RULES),
      director: ffDir,
      progress: exC.progress,
      paintStrokes: [],
    });
    expect(ffSettled.postcard.economySettlement!.directSkyCoins).toBe(0);
  });
});
