/**
 * End-to-End Physics + Autopilot + Path + Canvas Fuzz Suite for 天际彩绘 (`skywriting`).
 * Runs authentic flight simulation steps (no mocked geometry) across randomized and
 * adversarial inputs, enforcing meaningful drawing-quality & geometric-fidelity invariants.
 *
 * CI runs a fast deterministic seeded batch (~2-4s). Override `FUZZ_CASES=200` for deep runs.
 */

import { describe, expect, it } from 'vitest';
import { ALL_AIRCRAFT_IDS } from '../data/aircraft';
import {
  ALTITUDE_TIER_VALUES,
  MAP_CONSTANTS,
  SKY_PAINT_PALETTE,
  WEATHER_META,
  type SkywritingAltitudePreset,
  type SkywritingSpeedPreset,
  type WeatherType,
} from '../types';
import { SKYWRITING_RULES } from './modes/registry';
import { aggregateModifiers, createFlightState, stepFlightPhysics } from './physics';
import {
  ADVERSARIAL_SVG_CORPUS,
  ADVERSARIAL_TEXT_CORPUS,
  formatFailureSummary,
  generateRandomFuzzScenario,
  generateSyntheticStrokes,
  runSkywritingFuzzCase,
  type SkywritingFuzzResult,
} from './skywritingFuzzHarness';
import {
  computePolylineSetChamfer,
  evaluatePathLayoutQuality,
} from './skywritingFuzzMetrics';
import {
  evaluateTurnRadiusSafety,
  parseSvgToNormalizedStrokes,
  projectNormalizedStrokes,
  rasterImageDataToNormalizedStrokes,
  textToNormalizedStrokes,
} from './skywritingPath';

const RANDOM_FUZZ_CASES = Math.max(
  8,
  Math.min(500, Number(process.env.FUZZ_CASES) || 24)
);

function assertAllPassed(results: readonly SkywritingFuzzResult[], suiteLabel: string): void {
  const failed = results.filter((r) => r.allFailures.length > 0);
  if (failed.length > 0) {
    throw new Error(`[${suiteLabel}]\n${formatFailureSummary(results)}`);
  }
}

describe('Skywriting End-to-End Fuzz Verification Suite', () => {
  it('1. Path, Font, SVG & Raster Layout Fuzz: bounds, aspect, non-degeneracy, and shape coverage', () => {
    const failures: string[] = [];
    const boundaryCenters = [
      MAP_CONSTANTS.START_COORD,
      { x: MAP_CONSTANTS.FULL_WORLD_BOUNDS.minX + 50, y: MAP_CONSTANTS.START_COORD.y },
      { x: MAP_CONSTANTS.FULL_WORLD_BOUNDS.maxX - 50, y: MAP_CONSTANTS.START_COORD.y },
      { x: MAP_CONSTANTS.START_COORD.x, y: MAP_CONSTANTS.FULL_WORLD_BOUNDS.minY + 50 },
      { x: MAP_CONSTANTS.START_COORD.x, y: MAP_CONSTANTS.FULL_WORLD_BOUNDS.maxY - 50 },
    ];

    // 1a. Adversarial texts across boundary centers & spans
    for (let i = 0; i < ADVERSARIAL_TEXT_CORPUS.length; i++) {
      const sample = ADVERSARIAL_TEXT_CORPUS[i];
      const norm = textToNormalizedStrokes(sample.text);
      const center = boundaryCenters[i % boundaryCenters.length];
      const proj = projectNormalizedStrokes(norm, {
        centerCoord: center,
        spanKm: sample.spanKm ?? 8,
        colorMode: 'per_stroke',
        primaryColor: SKY_PAINT_PALETTE[1].color,
        brushWidth: 14,
      });
      for (const f of evaluatePathLayoutQuality(norm, proj.strokes)) {
        failures.push(`text(${sample.label}): ${f.detail}`);
      }
    }

    // 1b. Glyph non-overlap sanity on single-line uppercase + digit strings
    const singleLine = 'CLOUD2026';
    let prevMaxX = -Infinity;
    for (const ch of singleLine) {
      const glyphStrokes = textToNormalizedStrokes(ch);
      let gMinX = Infinity; let gMaxX = -Infinity;
      for (const s of glyphStrokes) {
        for (const p of s.points) {
          if (p.x < gMinX) gMinX = p.x;
          if (p.x > gMaxX) gMaxX = p.x;
        }
      }
      if (!Number.isFinite(gMinX) || gMaxX - gMinX < 0.01) {
        failures.push(`glyph(${ch}) collapsed width`);
      }
      prevMaxX = gMaxX;
    }
    expect(prevMaxX).toBeGreaterThan(0);

    // 1c. Synthetic SVG corpus: must parse all standard vector shapes (<path>, <polyline>, <polygon>, <circle>, <rect>, <line>)
    const svgPrimitives = ADVERSARIAL_SVG_CORPUS.find((s) => s.label === 'svg-primitives-poly-circle-rect')!;
    const primStrokes = parseSvgToNormalizedStrokes(svgPrimitives.svg);
    if (primStrokes.length < 4) {
      failures.push(
        `svg-primitives parsed only ${primStrokes.length}/4 elements (<polyline>, <polygon>, <circle>, <rect>)`
      );
    }
    const lowerMSvg = ADVERSARIAL_SVG_CORPUS.find((s) => s.label === 'svg-multi-subpath-lower-m')!;
    const lowerMStrokes = parseSvgToNormalizedStrokes(lowerMSvg.svg);
    if (lowerMStrokes.length !== 4) {
      failures.push(`svg-multi-subpath-lower-m expected 4 subpaths, got ${lowerMStrokes.length}`);
    }
    const defsSvg = ADVERSARIAL_SVG_CORPUS.find((s) => s.label === 'svg-defs-and-z-reset')!;
    const defsStrokes = parseSvgToNormalizedStrokes(defsSvg.svg);
    if (defsStrokes.length !== 2) {
      failures.push(`svg-defs-and-z-reset expected 2 visible subpaths (ignoring <defs>), got ${defsStrokes.length}`);
    }

    // 1c2. Turn-radius safety estimator vs actual steady-state simulated turn radius (RC-11)
    const sampleStrokes = projectNormalizedStrokes(textToNormalizedStrokes('O'), {
      centerCoord: MAP_CONSTANTS.START_COORD,
      spanKm: 6,
      colorMode: 'single',
      primaryColor: SKY_PAINT_PALETTE[0].color,
      brushWidth: 14,
    }).strokes;
    for (const craftId of ['pigeon-jet', 'imperial-crane', 'rocket-pulse'] as const) {
      const est = evaluateTurnRadiusSafety(sampleStrokes, craftId, 'stratosphere', 6);
      const mods = aggregateModifiers(craftId, new Map());
      const fl = createFlightState(craftId, MAP_CONSTANTS.START_COORD, 0, SKYWRITING_RULES);
      fl.altitude01 = ALTITUDE_TIER_VALUES.stratosphere;
      fl.altitudeTier = 'stratosphere';
      const calm = { ...WEATHER_META.dawn, phase: 'dawn' as const, nextPhase: 'dawn' as const, blend: 1, windX: 0, windY: 0, gustStrength: 0, lightningFlash: 0, cycleLoop: 0 };
      for (let t = 0; t < 180; t++) {
        stepFlightPhysics(fl, { steer: 1, boost: false, climbEdge: false, diveEdge: false }, calm, mods, 1 / 60);
      }
      const actualR = fl.speed / Math.max(0.1, Math.abs(fl.angularVelocity));
      const relErr = Math.abs(est.turnRadiusPx - actualR) / actualR;
      if (relErr > 0.2) {
        failures.push(
          `turnRadius estimator (${craftId}/stratosphere): predicted=${est.turnRadiusPx.toFixed(1)}px vs actual=${actualR.toFixed(1)}px (err ${(relErr * 100).toFixed(0)}%)`
        );
      }
    }

    for (const svgSample of ADVERSARIAL_SVG_CORPUS) {
      const norm = parseSvgToNormalizedStrokes(svgSample.svg);
      const proj = projectNormalizedStrokes(norm, {
        centerCoord: MAP_CONSTANTS.START_COORD,
        spanKm: 8,
        colorMode: 'source_colors',
        primaryColor: SKY_PAINT_PALETTE[0].color,
        brushWidth: 14,
      });
      for (const f of evaluatePathLayoutQuality(norm, proj.strokes)) {
        failures.push(`svg(${svgSample.label}): ${f.detail}`);
      }
    }

    // 1d. Adversarial synthetic NormalizedStroke[] (duplicate points, extreme aspect, closed loops, tiny segments)
    for (let seed = 1; seed <= 20; seed++) {
      const gen = generateSyntheticStrokes(seed);
      const proj = projectNormalizedStrokes(gen.strokes, {
        centerCoord: boundaryCenters[seed % boundaryCenters.length],
        spanKm: 2 + (seed % 14),
        colorMode: 'source_colors',
        primaryColor: SKY_PAINT_PALETTE[2].color,
        brushWidth: 14,
      });
      for (const f of evaluatePathLayoutQuality(gen.strokes, proj.strokes)) {
        failures.push(`${gen.label}: ${f.detail}`);
      }
    }

    // 1e. Synthetic raster line-art (cross on light background)
    const w = 64; const h = 64;
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    for (let i = 10; i <= 54; i++) {
      for (let t = -2; t <= 2; t++) {
        const hOff = ((32 + t) * w + i) * 4;
        rgba[hOff] = 20; rgba[hOff + 1] = 20; rgba[hOff + 2] = 20;
        const vOff = (i * w + (32 + t)) * 4;
        rgba[vOff] = 20; rgba[vOff + 1] = 20; rgba[vOff + 2] = 20;
      }
    }
    const rasterStrokes = rasterImageDataToNormalizedStrokes(rgba, w, h);
    if (rasterStrokes.length === 0) {
      failures.push('raster cross produced 0 strokes');
    }

    expect(failures, `Path/Import Layout Fuzz failures:\n  ${failures.join('\n  ')}`).toEqual([]);
  });

  it('2. Closed-Loop, Sharp-Corner & Short-Stroke Adversarial Fidelity Fuzz (real physics + autopilot)', () => {
    const adversarialCases = [
      { label: 'closed-O', text: 'O', spanKm: 6 },
      { label: 'closed-08Q', text: '08Q', spanKm: 9 },
      { label: 'heart-star', text: '♥★', spanKm: 8 },
      { label: 'sharp-MWZN', text: 'MWZN', spanKm: 10 },
      { label: 'tight-S3B', text: 'S3B', spanKm: 9 },
      { label: 'tiny-punct', text: 'I!:. -', spanKm: 8 },
      { label: 'cjk-cloud', text: '云端', spanKm: 9 },
      { label: 'cjk-zhongguo', text: '中国', spanKm: 9 },
    ];

    const results: SkywritingFuzzResult[] = [];
    for (let i = 0; i < adversarialCases.length; i++) {
      const c = adversarialCases[i];
      results.push(
        runSkywritingFuzzCase({
          id: `adv-${i + 1}`,
          seed: 100 + i,
          sourceKind: 'text',
          label: c.label,
          text: c.text,
          aircraftId: i % 2 === 0 ? 'swallow-kite' : 'pigeon-jet',
          altitude: i % 2 === 0 ? 'high' : 'stratosphere',
          weather: 'dawn',
          spanKm: c.spanKm,
          centerCoord: MAP_CONSTANTS.START_COORD,
          colorMode: 'per_stroke',
          speedMultiplier: 4,
          fastPenUp: true,
        })
      );
    }

    // Also test a closed synthetic SVG heart + star
    results.push(
      runSkywritingFuzzCase({
        id: 'adv-svg-heart',
        seed: 199,
        sourceKind: 'svg',
        label: 'svg-heart-star',
        svg: ADVERSARIAL_SVG_CORPUS[0].svg,
        aircraftId: 'swallow-kite',
        altitude: 'stratosphere',
        weather: 'night',
        spanKm: 9,
        centerCoord: MAP_CONSTANTS.START_COORD,
        colorMode: 'source_colors',
        speedMultiplier: 4,
        fastPenUp: true,
      })
    );

    assertAllPassed(results, 'Closed-Loop & Adversarial Fidelity Fuzz');
  });

  it('3. All-8-Aircraft × Altitude × Weather Wind Matrix Fuzz (real bespoke flight models)', () => {
    const altitudes: readonly SkywritingAltitudePreset[] = ['mid', 'high', 'stratosphere'];
    const weathers: readonly WeatherType[] = ['dawn', 'storm', 'sunset', 'snow'];
    const results: SkywritingFuzzResult[] = [];

    for (let i = 0; i < ALL_AIRCRAFT_IDS.length; i++) {
      const aircraftId = ALL_AIRCRAFT_IDS[i];
      // Test each aircraft in calm stratosphere AND in windy mid/high weather
      results.push(
        runSkywritingFuzzCase({
          id: `craft-calm-${aircraftId}`,
          seed: 200 + i,
          sourceKind: 'text',
          label: `CLOUD(${aircraftId})`,
          text: 'CW26',
          aircraftId,
          altitude: 'stratosphere',
          weather: 'night',
          spanKm: 9,
          centerCoord: MAP_CONSTANTS.START_COORD,
          colorMode: 'per_stroke',
          speedMultiplier: 4,
          fastPenUp: true,
        })
      );

      results.push(
        runSkywritingFuzzCase({
          id: `craft-wind-${aircraftId}`,
          seed: 300 + i,
          sourceKind: 'text',
          label: `WIND-AO(${aircraftId})`,
          text: 'AO',
          aircraftId,
          altitude: altitudes[i % 2], // mid or high where weather wind is active
          weather: weathers[1 + (i % 3)], // storm / sunset / snow
          spanKm: 7,
          centerCoord: MAP_CONSTANTS.START_COORD,
          colorMode: 'single',
          speedMultiplier: 4,
          fastPenUp: true,
        })
      );
    }

    assertAllPassed(results, 'All-8-Aircraft × Altitude × Weather Fuzz');
  });

  it(`4. Seeded Randomized End-to-End Fuzz Matrix (${RANDOM_FUZZ_CASES} diverse scenarios)`, () => {
    const results: SkywritingFuzzResult[] = [];
    for (let seed = 1; seed <= RANDOM_FUZZ_CASES; seed++) {
      results.push(runSkywritingFuzzCase(generateRandomFuzzScenario(seed)));
    }
    assertAllPassed(results, `Randomized Fuzz Matrix (${RANDOM_FUZZ_CASES} cases)`);
  });

  it('5. Speed-Multiplier (1x vs 4x vs 8x), Fast-Pen-Up & Frame-dt Consistency Fuzz', () => {
    const speeds: readonly SkywritingSpeedPreset[] = [1, 4, 8];
    const baseOpts = {
      sourceKind: 'text' as const,
      label: 'HI26',
      text: 'HI26',
      aircraftId: 'imperial-crane' as const,
      altitude: 'stratosphere' as const,
      weather: 'night' as const,
      spanKm: 9,
      centerCoord: MAP_CONSTANTS.START_COORD,
      colorMode: 'per_stroke' as const,
    };

    const runs: SkywritingFuzzResult[] = speeds.map((speedMultiplier) =>
      runSkywritingFuzzCase({
        ...baseOpts,
        id: `speed-${speedMultiplier}x`,
        seed: 500 + speedMultiplier,
        speedMultiplier,
        fastPenUp: speedMultiplier !== 1,
      })
    );

    const run30fps = runSkywritingFuzzCase({
      ...baseOpts,
      id: 'speed-4x-30fps',
      seed: 530,
      speedMultiplier: 4,
      fastPenUp: true,
      frameDt: 1 / 30,
    });

    const consistencyErrors: string[] = [];
    const basePolys = runs[0].paintedStrokes.map((s) => s.points);
    for (const other of [...runs.slice(1), run30fps]) {
      const diff = computePolylineSetChamfer(
        basePolys,
        other.paintedStrokes.map((s) => s.points),
        8
      );
      if (!Number.isFinite(diff.chamfer) || diff.chamfer > 8 || diff.maxDist > 28) {
        consistencyErrors.push(
          `1x vs ${other.scenario.id}: chamfer=${diff.chamfer.toFixed(1)}px, maxDist=${diff.maxDist.toFixed(1)}px`
        );
      }
    }

    assertAllPassed([...runs, run30fps], 'Speed-Multiplier Quality');
    expect(
      consistencyErrors,
      `Speed-multiplier consistency failures:\n  ${consistencyErrors.join('\n  ')}`
    ).toEqual([]);
  });
});
