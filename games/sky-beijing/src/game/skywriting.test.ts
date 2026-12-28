import { describe, expect, it } from 'vitest';
import { FlightCamera } from '../engine/camera';
import { MAP_CONSTANTS, SKY_PAINT_PALETTE } from '../types';
import { applySessionCameraOverride } from './controllerRuntime';
import { findNonFiniteCameraFields, findNonFiniteFlightFields } from './devDiagnostics';
import { buildHudSnapshot } from './hudBuilder';
import { createDefaultSkywritingConfig } from './modes/skywritingSession';
import { SKYWRITING_RULES } from './modes/registry';
import { aggregateModifiers, createFlightState, stepFlightPhysics } from './physics';
import { computeSkywritingSpawnPose } from './skywritingAutopilot';
import {
  evaluateTurnRadiusSafety,
  optimizeStrokeOrder,
  parseSvgToNormalizedStrokes,
  projectNormalizedStrokes,
  rasterImageDataToNormalizedStrokes,
  textToNormalizedStrokes,
} from './skywritingPath';
import { createDefaultProgress } from './storage';
import { WorldDirector } from './worldDirector';

describe('Skywriting Studio Mode (Path Pipeline, Autopilot & Session)', () => {
  it('generates multi-line centered text strokes for Latin, digits, symbols, and curated CJK', () => {
    const strokes = textToNormalizedStrokes('CW 2026\n云端♥');
    expect(strokes.length).toBeGreaterThanOrEqual(12);
    expect(strokes.some((s) => s.lineIndex === 0)).toBe(true);
    expect(strokes.some((s) => s.lineIndex === 1)).toBe(true);

    const projected = projectNormalizedStrokes(strokes, {
      centerCoord: MAP_CONSTANTS.START_COORD,
      spanKm: 6,
      colorMode: 'per_line',
      primaryColor: SKY_PAINT_PALETTE[0].color,
      brushWidth: 14,
    });
    expect(projected.strokes.length).toBeGreaterThanOrEqual(strokes.length);
    for (const st of projected.strokes) {
      for (const p of st.points) {
        expect(p.x).toBeGreaterThanOrEqual(MAP_CONSTANTS.FULL_WORLD_BOUNDS.minX);
        expect(p.x).toBeLessThanOrEqual(MAP_CONSTANTS.FULL_WORLD_BOUNDS.maxX);
        expect(p.y).toBeGreaterThanOrEqual(MAP_CONSTANTS.FULL_WORLD_BOUNDS.minY);
        expect(p.y).toBeLessThanOrEqual(MAP_CONSTANTS.FULL_WORLD_BOUNDS.maxY);
      }
    }
  });

  it('parses SVG subpaths with color preservation and vectorizes synthetic raster line art', () => {
    const svg = `<svg viewBox="0 0 100 100"><path d="M10 10 L90 10 M10 50 L90 50" stroke="#FF5E9C"/><line x1="10" y1="80" x2="90" y2="80" stroke="#38B8FF"/></svg>`;
    const svgStrokes = parseSvgToNormalizedStrokes(svg);
    expect(svgStrokes.length).toBe(3);
    expect(svgStrokes[0].color).toBe('#FF5E9C');
    expect(svgStrokes[2].color).toBe('#38B8FF');

    // Synthetic 48x48 white canvas with a bold vivid crimson horizontal line
    const w = 48;
    const h = 48;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 255; rgba[i * 4 + 1] = 255; rgba[i * 4 + 2] = 255; rgba[i * 4 + 3] = 255;
    }
    for (let y = 22; y <= 25; y++) {
      for (let x = 8; x <= 40; x++) {
        const o = (y * w + x) * 4;
        rgba[o] = 220; rgba[o + 1] = 30; rgba[o + 2] = 40; rgba[o + 3] = 255;
      }
    }
    const rasterStrokes = rasterImageDataToNormalizedStrokes(rgba, w, h);
    expect(rasterStrokes.length).toBeGreaterThanOrEqual(1);
    expect(rasterStrokes[0].color).toBeDefined();
  });

  it('reorders strokes greedily to reduce flyback distance and assesses turn-radius safety', () => {
    const unordered = [
      { points: [{ x: 7000, y: 10000 }, { x: 7100, y: 10000 }], color: '#fff', glowColor: '#fff', width: 8 },
      { points: [{ x: 7500, y: 10000 }, { x: 7600, y: 10000 }], color: '#fff', glowColor: '#fff', width: 8 },
      { points: [{ x: 7150, y: 10000 }, { x: 7110, y: 10000 }], color: '#fff', glowColor: '#fff', width: 8 },
    ];
    const ordered = optimizeStrokeOrder(unordered);
    // Second stroke should pick the closer one (7110..7150) flipped so it starts near 7100
    expect(ordered[1].points[0].x).toBe(7110);

    const tight = projectNormalizedStrokes(textToNormalizedStrokes('CLOUD'), {
      centerCoord: MAP_CONSTANTS.START_COORD,
      spanKm: 2,
      colorMode: 'single',
      primaryColor: '#F5C445',
      brushWidth: 14,
    });
    const pigeonCheck = evaluateTurnRadiusSafety(tight.strokes, 'pigeon-jet', 'stratosphere', 2);
    expect(pigeonCheck.turnRadiusMeters).toBeGreaterThan(200);
    expect(pigeonCheck.warning).toBe(true);
    expect(pigeonCheck.recommendedSpanKm).toBeGreaterThan(2);
  });

  it('autonomously flies a full Skywriting mission through real physics, holds panoramic, and settles cleanly', () => {
    const baseCfg = createDefaultSkywritingConfig();
    const simpleStrokes = projectNormalizedStrokes(textToNormalizedStrokes('I'), {
      centerCoord: MAP_CONSTANTS.START_COORD,
      spanKm: 4,
      colorMode: 'single',
      primaryColor: SKY_PAINT_PALETTE[1].color,
      brushWidth: 14,
    });
    const config = {
      ...baseCfg,
      text: 'I',
      sourceTitle: 'I',
      spanKm: 4,
      strokes: simpleStrokes.strokes,
      bounds: simpleStrokes.bounds,
    };

    const pose = computeSkywritingSpawnPose(config.strokes, config.centerCoord);
    const mods = aggregateModifiers(config.aircraftId, new Map());
    const flight = createFlightState(config.aircraftId, pose.coord, pose.heading, SKYWRITING_RULES);
    const dir = new WorldDirector('skywriting', null, [], [], config.aircraftId, undefined, undefined, undefined, undefined, undefined, config);
    dir.initialize(pose.coord, mods);

    const cam = new FlightCamera(pose.coord.x, pose.coord.y, 1280, 720);
    const progress = createDefaultProgress();

    let steps = 0;
    while (dir.outcome === 'in_progress' && steps < 4500) {
      const dt = 1 / 60;
      const input = dir.consumeAutopilotInput(dt, flight)!;
      expect(input).not.toBeNull();
      const fe = stepFlightPhysics(flight, input, dir.weather, mods, dt);
      dir.update(dt, flight, fe, mods, new Map());
      applySessionCameraOverride(cam, dir, flight, 1280, 720, dt);

      expect(findNonFiniteFlightFields(flight)).toEqual([]);
      expect(findNonFiniteCameraFields(cam)).toEqual([]);
      steps++;
    }

    expect(dir.outcome).toBe('skywriting_complete');
    expect(dir.exportPaintStrokes().length).toBeGreaterThanOrEqual(2);

    const snap = buildHudSnapshot({
      status: 'summary', mode: 'skywriting', flight, director: dir, modifiers: mods, camera: cam,
      collectedUpgrades: new Map(), paintState: dir.getPaintState(), pointerSteerEnabled: false,
      postcard: null, progress, viewportW: 1280, viewportH: 720,
    });
    expect(snap.skywriting?.progress01).toBe(1);
    expect(snap.skywriting?.phase).toBe('completed');
  });

  it('draws default CLOUD cleanly without waypoint-orbiting loops (painted length matches planned length)', () => {
    const config = createDefaultSkywritingConfig();
    const pose = computeSkywritingSpawnPose(config.strokes, config.centerCoord);
    const mods = aggregateModifiers(config.aircraftId, new Map());
    const flight = createFlightState(config.aircraftId, pose.coord, pose.heading, SKYWRITING_RULES);
    const dir = new WorldDirector('skywriting', null, [], [], config.aircraftId, undefined, undefined, undefined, undefined, undefined, config);
    dir.initialize(pose.coord, mods);

    let steps = 0;
    while (dir.outcome === 'in_progress' && steps < 9000) {
      const dt = 1 / 60;
      const input = dir.consumeAutopilotInput(dt, flight)!;
      const fe = stepFlightPhysics(flight, input, dir.weather, mods, dt);
      dir.update(dt, flight, fe, mods, new Map());
      steps++;
    }
    expect(dir.outcome).toBe('skywriting_complete');

    const plannedLen = config.strokes.reduce((sum, s) => {
      let l = 0;
      for (let i = 1; i < s.points.length; i++) l += Math.hypot(s.points[i].x - s.points[i - 1].x, s.points[i].y - s.points[i - 1].y);
      return sum + l;
    }, 0);
    const painted = dir.exportPaintStrokes();
    const paintedLen = painted.reduce((sum, s) => {
      let l = 0;
      for (let i = 1; i < s.points.length; i++) l += Math.hypot(s.points[i].x - s.points[i - 1].x, s.points[i].y - s.points[i - 1].y);
      return sum + l;
    }, 0);

    expect(painted.length).toBeGreaterThanOrEqual(config.strokes.length - 1);
    // Anti-orbit gate: painted length must stay tightly proportional to planned length (never looping)
    expect(paintedLen / plannedLen).toBeGreaterThan(0.75);
    expect(paintedLen / plannedLen).toBeLessThan(1.35);
  });

  it('supports pausing, speed/camera toggles, and seamless manual takeover', () => {
    const config = createDefaultSkywritingConfig();
    const mods = aggregateModifiers(config.aircraftId, new Map());
    const flight = createFlightState(config.aircraftId, config.centerCoord, 0, SKYWRITING_RULES);
    const dir = new WorldDirector('skywriting', null, [], [], config.aircraftId, undefined, undefined, undefined, undefined, undefined, config);
    dir.initialize(config.centerCoord, mods);

    const ctx = {
      flight, camera: null as never, vfx: null as never, modifiers: mods, status: 'playing',
      unlockAudio: () => {}, switchAircraft: () => {}, resumeFromSummary: () => {}, recordDiagnostic: () => {},
    };

    dir.dispatchAction({ type: 'skywriting_set_speed', speed: 8 }, ctx);
    expect(dir.getSkywritingState()?.speedMultiplier).toBe(8);

    dir.dispatchAction({ type: 'skywriting_toggle_pause' }, ctx);
    expect(dir.getTimeScaleOverride()).toBe(0);
    expect(dir.getSimulationSubSteps()).toBe(0);

    dir.dispatchAction({ type: 'skywriting_toggle_pause' }, ctx);
    expect(dir.getTimeScaleOverride()).toBe(1);

    dir.dispatchAction({ type: 'skywriting_takeover' }, ctx);
    expect(dir.getSkywritingState()?.phase).toBe('manual_takeover');
    expect(dir.consumeAutopilotInput(1 / 60, flight)).toBeNull();
    expect(dir.dispatchAction({ type: 'paint_toggle' }, ctx)).toBe(true);
    expect(dir.getPaintState().enabled).toBe(true);
  });
});
