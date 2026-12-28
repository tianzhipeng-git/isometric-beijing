import { describe, expect, it } from 'vitest';
import { AIRCRAFT_BY_ID, ALL_AIRCRAFT_IDS } from '../../data/aircraft';
import { FlightCamera } from '../../engine/camera';
import { MAP_CONSTANTS, SKY_PAINT_PALETTE } from '../../types';
import { buildHudSnapshot } from '../hudBuilder';
import { aggregateModifiers, createFlightState, stepFlightPhysics, type FlightStepEvents } from '../physics';
import { createDefaultProgress, recordRunCompletion } from '../storage';
import { WorldDirector } from '../worldDirector';
import { COURIER_RULES, EXPEDITION_RULES, EXPRESS_RULES, FREE_FLIGHT_RULES, MODE_REGISTRY, getModeDef } from './registry';

const EMPTY_FE: FlightStepEvents = {
  startedBoost: false, triggeredSkill: null, skillEnded: null, triggeredDiveSurge: false,
  triggeredPowerDive: false, powerDiveFromStratosphere: false, powerDiveImpact: false,
  diveShockRadius: 0, enteredUltraLow: false, enteredStratosphere: false, startedWaterSkim: false,
  waterSkimBonusReady: false, triggeredThermal: null, altitudeChanged: null, inCbdLowBoost: false, boundaryPush: false,
};

describe('Mode Registry, ModeRules & ModeSession Plugin Lifecycle', () => {
  it('registers all 5 modes with distinct ModeRules and title badge formatters', () => {
    expect(MODE_REGISTRY.map((m) => m.id)).toEqual(['express', 'expedition', 'courier', 'free-flight', 'skywriting']);

    expect(EXPRESS_RULES.initialClockSec).toBe(68);
    expect(EXPRESS_RULES.allowDrafts).toBe(true);
    expect(EXPRESS_RULES.invulnerable).toBe(false);

    expect(EXPEDITION_RULES.initialClockSec).toBe(180);
    expect(EXPEDITION_RULES.allowDrafts).toBe(false);
    expect(EXPEDITION_RULES.enclaveScoreMult).toBe(5.0);
    expect(getModeDef('expedition').usesDailySeed).toBe(false);

    expect(COURIER_RULES.initialClockSec).toBe(210);
    expect(COURIER_RULES.allowDrafts).toBe(false);
    expect(COURIER_RULES.autoWeather).toBe(true);
    expect(getModeDef('courier').iconKind).toBe('package');

    expect(FREE_FLIGHT_RULES.invulnerable).toBe(true);
    expect(FREE_FLIGHT_RULES.infiniteBoost).toBe(true);
    expect(FREE_FLIGHT_RULES.zeroSkillCooldown).toBe(true);
    expect(FREE_FLIGHT_RULES.unlockAllAltitudes).toBe(true);
    expect(FREE_FLIGHT_RULES.allowPaint).toBe(true);
    expect(FREE_FLIGHT_RULES.allowHotSwap).toBe(true);
    expect(FREE_FLIGHT_RULES.allowTeleport).toBe(true);
    expect(FREE_FLIGHT_RULES.allowBrake).toBe(true);
    expect(EXPRESS_RULES.allowBrake).toBeFalsy();
    expect(EXPEDITION_RULES.allowBrake).toBeFalsy();
    expect(COURIER_RULES.allowBrake).toBeFalsy();

    const progress = createDefaultProgress();
    for (const def of MODE_REGISTRY) {
      const badge = def.formatTitleBadge(progress, '2026-12-24');
      expect(badge.text.length).toBeGreaterThan(0);
    }
  });

  it('enforces ModeRules independently in physics (infiniteBoost, zeroSkillCooldown, unlockAllAltitudes)', () => {
    const customRules = {
      invulnerable: false,
      infiniteBoost: true,
      zeroSkillCooldown: false,
      unlockAllAltitudes: true,
    };
    const flight = createFlightState('red-biplane', MAP_CONSTANTS.START_COORD, 0, customRules);
    const mods = aggregateModifiers('red-biplane', new Map());

    // All altitudes unlocked despite red-biplane having no innate breakthroughs
    expect(flight.unlockedAltitudeRange.canUltraLow).toBe(true);
    expect(flight.unlockedAltitudeRange.canStratosphere).toBe(true);

    // Infinite boost stays full while boosting, but skill still goes on cooldown
    stepFlightPhysics(
      flight,
      { steer: 0, boost: true, climbEdge: false, diveEdge: false, skillEdge: true },
      { phase: 'noon', nextPhase: 'noon', blend: 1, windX: 0, windY: 0, gustStrength: 0, lightningFlash: 0, cycleLoop: 0 },
      mods,
      0.05
    );
    expect(flight.boost).toBe(flight.boostMax);
    expect(flight.skill.cooldownRemaining).toBeGreaterThan(0);
  });

  it('produces polymorphic ModeMarkers and ModeSummaryModels across Express, Expedition, and Free Flight', () => {
    const start = MAP_CONSTANTS.START_COORD;
    const mods = aggregateModifiers('swallow-kite', new Map());

    // Express: produces delivery_beacon markers and grade-based summary
    const expDir = new WorldDirector('express', null);
    expDir.initialize(start, mods);
    const expMarkers = expDir.getMarkers(start);
    expect(expMarkers.length).toBe(3);
    expect(expMarkers.every((m) => m.visual === 'delivery_beacon')).toBe(true);
    expect(expMarkers.filter((m) => m.isPrimary).length).toBe(1);
    expDir.finishEarly();
    expect(expDir.outcome).toBe('manual_finish');

    // Expedition: produces extract_point markers, cargo drawer slow-mo & safebox failure settlement
    const edDir = new WorldDirector('expedition', null, [], [], 'swallow-kite', {
      difficultyId: 'hutong_knife',
      equippedGear: [],
    });
    edDir.initialize(start, mods);
    const edMarkers = edDir.getMarkers(start);
    expect(edMarkers.length).toBeGreaterThanOrEqual(3);
    expect(edMarkers.some((m) => m.visual === 'extract_point')).toBe(true);
    expect(edDir.getExpeditionState(start)).not.toBeNull();
    expect(expDir.getExpeditionState(start)).toBeNull();
    const edFlight = createFlightState('swallow-kite', start);
    edDir.dispatchAction({ type: 'cargo_toggle_drawer', open: true }, {
      flight: edFlight, camera: null as never, vfx: null as never, modifiers: mods, status: 'playing',
      unlockAudio: () => {}, switchAircraft: () => {}, resumeFromSummary: () => {}, recordDiagnostic: () => {},
    });
    expect(edDir.getTimeScaleOverride()).toBe(0);
    edDir.finishEarly();
    expect(edDir.outcome).toBe('manual_finish');
    expect(edDir.getExpeditionSettlement()?.extracted).toBe(false);

    // Free Flight: owns SkyCanvas painting via ModeSession & does not spawn Express contracts
    const ffDir = new WorldDirector('free-flight', null);
    ffDir.initialize(start, mods);
    expect(ffDir.getExpeditionState(start)).toBeNull();
    expect(ffDir.getMarkers(start).length).toBe(0);
    expect(ffDir.contracts.length).toBe(0);

    const ffFlight = createFlightState('swallow-kite', start, 0, FREE_FLIGHT_RULES);
    ffDir.dispatchAction({ type: 'paint_set_enabled', enabled: true }, {
      flight: ffFlight, camera: null as never, vfx: null as never, modifiers: mods, status: 'playing',
      unlockAudio: () => {}, switchAircraft: () => {}, resumeFromSummary: () => {}, recordDiagnostic: () => {},
    });
    ffDir.dispatchAction({ type: 'paint_set_color', color: SKY_PAINT_PALETTE[2].color }, {
      flight: ffFlight, camera: null as never, vfx: null as never, modifiers: mods, status: 'playing',
      unlockAudio: () => {}, switchAircraft: () => {}, resumeFromSummary: () => {}, recordDiagnostic: () => {},
    });
    for (let i = 0; i < 4; i++) {
      ffFlight.x = start.x + i * 12;
      ffDir.update(0.05, ffFlight, EMPTY_FE, mods, new Map());
    }
    expect(ffDir.exportPaintStrokes().length).toBe(1);
    ffDir.finishEarly();
    expect(ffDir.outcome).toBe('free_flight_complete');

    const ffSummary = ffDir.buildSummaryModel({
      outcome: ffDir.outcome, score: 0, grade: 'C', maxCombo: 0, deliveries: 0, vaultsClaimed: 0,
      distanceKm: 2.5, durationSec: 30, aircraftId: 'swallow-kite', aircraftRank: 1, actReached: 1,
      endlessOverdrive: false, mode: 'free-flight', dailySeed: null, dailyMedal: 'none',
      dailyObjectivesCompleted: 0, dailyObjectivesTotal: 0, stampsEarned: [], enclavesFound: [],
      stuntsPerformed: [], trail: [], paintStrokes: ffDir.exportPaintStrokes(),
    });
    expect(ffSummary.isArtEdition).toBe(true);
    expect(ffSummary.crestKind).toBe('seal');
    expect(ffSummary.crestText).toBe('画卷');
  });

  it('persists generic per-mode records in storage alongside cross-mode progress', () => {
    const base = createDefaultProgress();
    const res = recordRunCompletion(base, {
      mode: 'express',
      isWin: true,
      aircraftId: 'red-biplane',
      outcome: 'express_victory',
      score: 18500,
      maxCombo: 8,
      deliveries: 10,
      distanceKm: 15.2,
      dailySeed: null,
      dailyMedal: 'none',
      dailyObjectivesCompleted: 0,
      stampsEarned: ['forbidden-city'],
      stuntsPerformed: ['central_axis'],
    });
    expect(res.progress.modeRecords.express).toEqual({ runs: 1, bestScore: 18500, wins: 1 });
    expect(res.progress.expressVictories).toBe(1);
    expect(res.progress.discoveredLandmarks).toContain('forbidden-city');
  });

  it('preserves Safe Box items and loses Bay items on Mode 2 crash/abort while crediting stash', () => {
    const start = MAP_CONSTANTS.START_COORD;
    const mods = aggregateModifiers('imperial-crane', new Map());
    const dir = new WorldDirector('expedition', null, [], [], 'imperial-crane', {
      difficultyId: 'hutong_knife',
      equippedGear: ['titanium_safebox'],
    });
    dir.initialize(start, mods);
    const flight = createFlightState('imperial-crane', start);
    const sess = dir.session as import('./expeditionSession').ExpeditionSession;
    sess.debugSpawnLoot('imperial-nine-dragon-seal', dir, flight); // red -> safe box
    sess.debugSpawnLoot('sugar-hulu-charm', dir, flight); // green -> cargo bay
    dir.finishEarly();
    const settle = dir.getExpeditionSettlement()!;
    expect(settle.extracted).toBe(false);
    expect(settle.keptItems.some((i) => i.itemId === 'imperial-nine-dragon-seal')).toBe(true);
    expect(settle.lostItems.some((i) => i.itemId === 'sugar-hulu-charm')).toBe(true);
    expect(settle.safeKeptValue).toBeGreaterThan(0);
    expect(settle.lostValue).toBeGreaterThan(0);
  });

  it('runs all 8 aircraft cleanly across all 3 modes with accurate HUD mechanic gauges', () => {
    expect(ALL_AIRCRAFT_IDS).toHaveLength(8);
    const start = MAP_CONSTANTS.START_COORD;
    const progress = createDefaultProgress();

    for (const mode of ['express', 'expedition', 'free-flight'] as const) {
      for (const craftId of ALL_AIRCRAFT_IDS) {
        const mods = aggregateModifiers(craftId, new Map());
        const flight = createFlightState(craftId, start, -Math.PI * 0.5, getModeDef(mode).rules);
        const dir = new WorldDirector(mode, null, [], [], craftId, mode === 'expedition'
          ? { difficultyId: 'hutong_knife', equippedGear: [] }
          : undefined);
        dir.initialize(start, mods);
        const cam = new FlightCamera(flight.x, flight.y, 1280, 720);

        for (let i = 0; i < 6; i++) {
          const fe = stepFlightPhysics(
            flight,
            { steer: i % 2 === 0 ? 0.8 : 0, boost: i === 2, climbEdge: false, diveEdge: false, skillEdge: i === 4 },
            dir.weather, mods, 0.04
          );
          dir.update(0.04, flight, fe, mods, new Map());
        }

        const snap = buildHudSnapshot({
          status: 'playing', mode, flight, director: dir, modifiers: mods, camera: cam,
          collectedUpgrades: new Map(), paintState: dir.getPaintState(), pointerSteerEnabled: false,
          postcard: null, progress, viewportW: 1280, viewportH: 720,
        });
        expect(snap.activeAircraftId).toBe(craftId);
        expect(snap.flightModel).toBe(AIRCRAFT_BY_ID[craftId].flightModel);
        if (AIRCRAFT_BY_ID[craftId].flightModel === 'fixed_wing') {
          expect(snap.mechanicHud).toBeUndefined();
        } else {
          expect(snap.mechanicHud).toBeDefined();
          expect(snap.mechanicHud!.labelZh.length).toBeGreaterThan(0);
          expect(snap.mechanicHud!.value01).toBeGreaterThanOrEqual(0);
          expect(snap.mechanicHud!.value01).toBeLessThanOrEqual(1);
        }
        if (mode === 'expedition') {
          expect(snap.expedition).not.toBeNull();
          expect(snap.expedition!.cargo.maxWeight).toBeGreaterThanOrEqual(24);
        }
      }
    }
  });

  it('brakes to a full standstill across all 8 aircraft in Free Flight while keeping altitude & heading controls active', () => {
    const start = MAP_CONSTANTS.START_COORD;
    const stormWeather = {
      phase: 'storm' as const, nextPhase: 'storm' as const, blend: 1,
      windX: 28, windY: -22, gustStrength: 1.4, lightningFlash: 0, cycleLoop: 0,
    };

    for (const craftId of ALL_AIRCRAFT_IDS) {
      const mods = aggregateModifiers(craftId, new Map());
      const dir = new WorldDirector('free-flight', null);
      dir.initialize(start, mods);
      const flight = createFlightState(craftId, start, -Math.PI * 0.5, FREE_FLIGHT_RULES);

      const actionCtx = {
        flight, camera: null as never, vfx: null as never, modifiers: mods, status: 'playing',
        unlockAudio: () => {}, switchAircraft: () => {}, resumeFromSummary: () => {}, recordDiagnostic: () => {},
      };
      expect(dir.dispatchAction({ type: 'toggle_brake', enabled: true }, actionCtx)).toBe(true);
      expect(flight.airbrakeActive).toBe(true);

      // Smoothly decelerates to exact 0 even under storm crosswind
      for (let i = 0; i < 40; i++) {
        stepFlightPhysics(
          flight,
          { steer: 0, boost: false, climbAxis: 0, climbEdge: false, diveEdge: false },
          stormWeather, mods, 1 / 60
        );
      }
      expect(flight.speed).toBe(0);
      expect(flight.vx).toBe(0);
      expect(flight.vy).toBe(0);
      expect(flight.bankAngle).toBe(0);

      // While stopped, W/S altitude zooming & A/D nose rotation still work with zero position drift
      const parkedX = flight.x;
      const parkedY = flight.y;
      const parkedHeading = flight.heading;
      const parkedAlt = flight.altitude01;
      for (let i = 0; i < 20; i++) {
        stepFlightPhysics(
          flight,
          { steer: 1, boost: false, climbAxis: -1, climbEdge: false, diveEdge: false },
          stormWeather, mods, 1 / 60
        );
      }
      expect(flight.x).toBe(parkedX);
      expect(flight.y).toBe(parkedY);
      expect(flight.altitude01).toBeLessThan(parkedAlt - 0.05);
      expect(flight.heading).not.toBeCloseTo(parkedHeading, 2);

      // Pressing boost auto-releases airbrake and resumes forward flight cleanly
      stepFlightPhysics(
        flight,
        { steer: 0, boost: true, climbAxis: 0, climbEdge: false, diveEdge: false },
        stormWeather, mods, 1 / 60
      );
      expect(flight.airbrakeActive).toBe(false);
      for (let i = 0; i < 20; i++) {
        stepFlightPhysics(
          flight,
          { steer: 0, boost: false, climbAxis: 0, climbEdge: false, diveEdge: false },
          stormWeather, mods, 1 / 60
        );
      }
      expect(flight.speed).toBeGreaterThan(20);
      expect(Number.isFinite(flight.x) && Number.isFinite(flight.y)).toBe(true);
    }
  });
});
