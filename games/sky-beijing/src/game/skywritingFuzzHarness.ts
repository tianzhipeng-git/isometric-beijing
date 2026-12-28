/**
 * End-to-end Physics + Autopilot + WorldDirector + SkyCanvas fuzz harness & procedural generators.
 * Runs authentic flight simulation ticks (zero mocked geometry) and collects quantitative metrics.
 */

import { AIRCRAFT_BY_ID, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { THERMAL_ZONES, WIND_CORRIDORS } from '../data/landmarks';
import { FlightCamera } from '../engine/camera';
import {
  ALTITUDE_TIER_META,
  ALTITUDE_TIER_VALUES,
  MAP_CONSTANTS,
  SKY_PAINT_PALETTE,
  WEATHER_ORDER,
  type AircraftId,
  type NormalizedStroke,
  type SkywritingAltitudePreset,
  type SkywritingColorMode,
  type SkywritingConfig,
  type SkywritingSpeedPreset,
  type WeatherType,
  type WorldCoord,
} from '../types';
import { applySessionCameraOverride } from './controllerRuntime';
import { findNonFiniteCameraFields, findNonFiniteFlightFields } from './devDiagnostics';
import { altitudeTurnMultiplier, normalizeAngle } from './flightZones';
import { SKYWRITING_RULES } from './modes/registry';
import { aggregateModifiers, altitudeToMeters, createFlightState, stepFlightPhysics } from './physics';
import { computeSkywritingSpawnPose } from './skywritingAutopilot';
import {
  buildQualityThresholds,
  evaluateDrawingQuality,
  evaluatePathLayoutQuality,
  polylineLength,
  type DrawingQualityReport,
  type FuzzFailure,
  type SimulationTelemetry,
} from './skywritingFuzzMetrics';
import {
  parseSvgToNormalizedStrokes,
  projectNormalizedStrokes,
  recommendSpanKmForText,
  textToNormalizedStrokes,
} from './skywritingPath';
import { WorldDirector, createSeededRng } from './worldDirector';

export interface SkywritingFuzzScenario {
  id: string;
  seed: number;
  sourceKind: 'text' | 'svg' | 'strokes';
  label: string;
  text?: string;
  svg?: string;
  rawStrokes?: NormalizedStroke[];
  aircraftId: AircraftId;
  altitude: SkywritingAltitudePreset;
  weather: WeatherType;
  spanKm: number;
  centerCoord: WorldCoord;
  colorMode: SkywritingColorMode;
  speedMultiplier: SkywritingSpeedPreset;
  fastPenUp: boolean;
  /** Optional custom initial aircraft pose instead of computeSkywritingSpawnPose. */
  initialPose?: { coord: WorldCoord; heading: number };
  /** Frame dt (defaults to 1/60). */
  frameDt?: number;
}

export interface SkywritingFuzzResult {
  scenario: SkywritingFuzzScenario;
  config: SkywritingConfig;
  telemetry: SimulationTelemetry;
  layoutFailures: FuzzFailure[];
  quality: DrawingQualityReport;
  allFailures: FuzzFailure[];
  paintedStrokes: ReturnType<WorldDirector['exportPaintStrokes']>;
}

const ALTITUDES: readonly SkywritingAltitudePreset[] = ['mid', 'high', 'stratosphere'];
const SPEEDS: readonly SkywritingSpeedPreset[] = [1, 2, 4, 8];
const COLOR_MODES: readonly SkywritingColorMode[] = ['single', 'per_line', 'per_stroke', 'source_colors'];

function estimateActualTurnRadiusPx(
  aircraftId: AircraftId,
  altitude: SkywritingAltitudePreset
): number {
  const craft = AIRCRAFT_BY_ID[aircraftId] ?? AIRCRAFT_BY_ID['swallow-kite'];
  const v = craft.handling.stats.cruiseSpeed * ALTITUDE_TIER_META[altitude].speedMult;
  const omega = craft.handling.stats.turnRate * altitudeTurnMultiplier(ALTITUDE_TIER_VALUES[altitude]);
  return Math.max(14, v / Math.max(0.5, omega));
}

export function runSkywritingFuzzCase(scenario: SkywritingFuzzScenario): SkywritingFuzzResult {
  let normalized: NormalizedStroke[];
  if (scenario.sourceKind === 'text') {
    normalized = textToNormalizedStrokes(scenario.text ?? 'CLOUD');
  } else if (scenario.sourceKind === 'svg') {
    normalized = parseSvgToNormalizedStrokes(scenario.svg ?? '');
  } else {
    normalized = scenario.rawStrokes ?? [];
  }

  const primary = SKY_PAINT_PALETTE[1];
  const projected = projectNormalizedStrokes(normalized, {
    centerCoord: scenario.centerCoord,
    spanKm: scenario.spanKm,
    colorMode: scenario.colorMode,
    primaryColor: primary.color,
    primaryGlowColor: primary.glowColor,
    brushWidth: 14,
  });

  const layoutFailures = evaluatePathLayoutQuality(normalized, projected.strokes);

  const config: SkywritingConfig = {
    sourceKind: scenario.sourceKind === 'strokes' ? 'svg' : scenario.sourceKind,
    text: scenario.text ?? '',
    sourceTitle: scenario.label,
    importedStrokes: scenario.sourceKind === 'text' ? undefined : normalized,
    colorMode: scenario.colorMode,
    primaryColor: primary.color,
    primaryGlowColor: primary.glowColor,
    brushWidth: 14,
    centerCoord: scenario.centerCoord,
    landmarkId: null,
    spanKm: scenario.spanKm,
    aircraftId: scenario.aircraftId,
    altitude: scenario.altitude,
    weather: scenario.weather,
    cameraMode: 'smart',
    speedMultiplier: scenario.speedMultiplier,
    fastPenUp: scenario.fastPenUp,
    autoRecord: false,
    strokes: projected.strokes,
    bounds: projected.bounds,
  };

  const pose = scenario.initialPose ?? computeSkywritingSpawnPose(config.strokes, config.centerCoord);
  const mods = aggregateModifiers(config.aircraftId, new Map());
  const flight = createFlightState(config.aircraftId, pose.coord, pose.heading, SKYWRITING_RULES);
  const targetAlt01 = ALTITUDE_TIER_VALUES[config.altitude];
  flight.altitudeTier = config.altitude;
  flight.altitude01 = targetAlt01;
  flight.altitudeMeters = altitudeToMeters(targetAlt01);

  const dir = new WorldDirector(
    'skywriting',
    null,
    [],
    [],
    config.aircraftId,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    config
  );
  dir.initialize(pose.coord, mods);

  const cam = new FlightCamera(pose.coord.x, pose.coord.y, 1280, 720);
  const dt = scenario.frameDt ?? 1 / 60;

  const totalPlannedLen = config.strokes.reduce((acc, s) => acc + polylineLength(s.points), 0);
  const craftSpeed =
    AIRCRAFT_BY_ID[config.aircraftId].handling.stats.cruiseSpeed *
    ALTITUDE_TIER_META[config.altitude].speedMult;
  // Generous but bounded real-time budget: drawing time + transit per stroke + panoramic hold
  const budgetSec = Math.max(
    22,
    (totalPlannedLen / Math.max(25, craftSpeed)) * 3.5 + config.strokes.length * 10 + 8
  );
  const maxSteps = Math.min(24000, Math.ceil(budgetSec / dt));

  let simSteps = 0;
  let totalSimSec = 0;
  let strayPenTicks = 0;
  let penDownEntries = 0;
  let prevPenEnabled = false;
  let lastStrokeIdx = -1;
  let curStrokeSec = 0;
  let maxStrokeSec = 0;
  const nonFiniteErrors: string[] = [];
  const paintedStrokeOwners: number[] = [];
  const entryHeadingErrorsDeg: number[] = [];
  let prevRawStrokeCount = 0;

  // Mirrors GameController.stepFrame substep loop
  while (dir.outcome === 'in_progress' && simSteps < maxSteps) {
    const subSteps = Math.max(1, dir.getSimulationSubSteps());
    for (let s = 0; s < subSteps && dir.outcome === 'in_progress' && simSteps < maxSteps; s++) {
      const preState = dir.getSkywritingState();
      const preStrokeIdx = preState?.strokeIndex ?? 0;

      const input = dir.consumeAutopilotInput(dt, flight);
      if (!input) break;

      const postInputState = dir.getSkywritingState();
      const postPhase = postInputState?.autopilotPhase ?? 'complete';
      const paintEnabled = dir.getPaintState().enabled;

      if (paintEnabled && postPhase !== 'draw') {
        strayPenTicks++;
      }
      if (paintEnabled && !prevPenEnabled) {
        penDownEntries++;
        const st = config.strokes[preStrokeIdx];
        if (st && st.points.length >= 2) {
          const expectedH = Math.atan2(
            st.points[1].y - st.points[0].y,
            st.points[1].x - st.points[0].x
          );
          const errDeg = Math.abs(normalizeAngle(expectedH - flight.heading)) * (180 / Math.PI);
          entryHeadingErrorsDeg.push(errDeg);
        }
      }
      prevPenEnabled = paintEnabled;

      const curIdx = postInputState?.strokeIndex ?? preStrokeIdx;
      if (curIdx !== lastStrokeIdx) {
        lastStrokeIdx = curIdx;
        curStrokeSec = 0;
      } else if (postPhase !== 'complete') {
        curStrokeSec += dt;
        if (curStrokeSec > maxStrokeSec) maxStrokeSec = curStrokeSec;
      }

      const fe = stepFlightPhysics(
        flight,
        input,
        dir.weather,
        mods,
        dt,
        null,
        dir.activeCrosswindForce
      );
      dir.update(dt, flight, fe, mods, new Map());
      applySessionCameraOverride(cam, dir, flight, 1280, 720, dt);

      // Track newly opened SkyCanvas strokes and attribute them to the active planned stroke index
      const rawStrokes = dir.getPaintStrokes();
      while (rawStrokes.length > prevRawStrokeCount) {
        paintedStrokeOwners.push(preStrokeIdx);
        prevRawStrokeCount++;
      }
      if (rawStrokes.length < prevRawStrokeCount) {
        // SkyCanvas.breakStroke discarded a 1-point stroke
        paintedStrokeOwners.length = rawStrokes.length;
        prevRawStrokeCount = rawStrokes.length;
      }

      if (simSteps % 15 === 0) {
        const badF = findNonFiniteFlightFields(flight);
        const badC = findNonFiniteCameraFields(cam);
        if (badF.length > 0) nonFiniteErrors.push(`step ${simSteps} flight: ${badF.join(',')}`);
        if (badC.length > 0) nonFiniteErrors.push(`step ${simSteps} cam: ${badC.join(',')}`);
      }

      simSteps++;
      totalSimSec += dt;
    }
  }

  const telemetry: SimulationTelemetry = {
    completed: dir.outcome === 'skywriting_complete',
    simSteps,
    maxSteps,
    totalSimSec,
    maxStrokeSec,
    strayPenTicks,
    penDownEntries,
    nonFiniteErrors,
    paintedStrokeOwners,
    entryHeadingErrorsDeg,
  };

  const turnR = estimateActualTurnRadiusPx(config.aircraftId, config.altitude);
  const spanPx = Math.max(160, config.spanKm * 80);
  const thresholds = buildQualityThresholds(spanPx, turnR);
  const quality = evaluateDrawingQuality(
    config.strokes,
    dir.getPaintStrokes(),
    telemetry,
    thresholds
  );

  return {
    scenario,
    config,
    telemetry,
    layoutFailures,
    quality,
    allFailures: [...layoutFailures, ...quality.failures],
    paintedStrokes: dir.exportPaintStrokes(),
  };
}

/** Procedural adversarial text & string corpus covering sharp corners, closed loops, tiny strokes, CJK, multi-line. */
export const ADVERSARIAL_TEXT_CORPUS: readonly { label: string; text: string; spanKm?: number }[] = [
  { label: 'sharp-MWZNA', text: 'MWZNA', spanKm: 9 },
  { label: 'sharp-KXV4', text: 'KXV4', spanKm: 8 },
  { label: 'closed-O08Q', text: 'O08Q', spanKm: 9 },
  { label: 'tight-S3B69', text: 'S3B69', spanKm: 10 },
  { label: 'tiny-punct', text: 'I!:. -', spanKm: 8 },
  { label: 'heart-star', text: '♥★', spanKm: 8 },
  { label: 'cjk-cloud', text: '云端', spanKm: 8 },
  { label: 'cjk-blessing', text: '大吉大利', spanKm: 12 },
  { label: 'cjk-zhongguo', text: '中国心', spanKm: 10 },
  { label: 'multiline-mix', text: 'HI 2026\n云端♥', spanKm: 10 },
  { label: 'edge-whitespace', text: '  A  \n\n  O  ', spanKm: 8 },
  { label: 'lowercase-mix', text: 'cloud', spanKm: 11 },
  { label: 'long-banner', text: 'CLOUD WINGS 2026', spanKm: 15 },
];

/** Synthetic adversarial SVGs testing curves, closed loops, multi-subpath, primitives, and colors. */
export const ADVERSARIAL_SVG_CORPUS: readonly { label: string; svg: string }[] = [
  {
    label: 'svg-heart-star',
    svg: `<svg viewBox="0 0 200 180"><path d="M100 162 L24 88 C6 66 12 30 42 22 C66 16 88 30 100 50 C112 30 134 16 158 22 C188 30 194 66 176 88 Z" stroke="#FF5E9C"/><path d="M100 54 L112 86 L146 86 L118 106 L128 138 L100 118 L72 138 L82 106 L54 86 L88 86 Z" stroke="#F5C445"/></svg>`,
  },
  {
    label: 'svg-multi-subpath-lower-m',
    svg: `<svg viewBox="0 0 200 100"><path d="M10 20 L80 20 m20 0 l80 0 M10 80 L80 80 m20 0 l80 0" stroke="#38B8FF"/></svg>`,
  },
  {
    label: 'svg-primitives-poly-circle-rect',
    svg: `<svg viewBox="0 0 200 120"><polyline points="10,100 50,20 90,100" stroke="#F5C445"/><polygon points="110,20 180,20 180,100 110,100" stroke="#FF5E9C"/><circle cx="100" cy="60" r="35" stroke="#18E0C0"/><rect x="15" y="15" width="40" height="30" stroke="#B86BFF"/></svg>`,
  },
  {
    label: 'svg-bezier-wave',
    svg: `<svg viewBox="0 0 240 120"><path d="M10 60 Q60 10 110 60 T210 60" stroke="#18E0C0"/><path d="M10 100 C60 20 160 140 230 30" stroke="#F5C445"/></svg>`,
  },
  {
    label: 'svg-defs-and-z-reset',
    svg: `<svg viewBox="0 0 200 100"><defs><path id="clip" d="M0 0 L200 0 L200 100 L0 100 Z"/></defs><path d="M10 10 L50 10 L50 50 Z m60 0 l40 0 l0 40" stroke="#F5C445"/></svg>`,
  },
];

/** Builds randomized synthetic NormalizedStroke[] with sharp V-turns, closed loops, tiny segments, extreme scales. */
export function generateSyntheticStrokes(seed: number): { label: string; strokes: NormalizedStroke[] } {
  const rng = createSeededRng(seed);
  const kind = Math.floor(rng() * 5);

  if (kind === 0) {
    // Sharp V-turns & zigzag
    const pts: WorldCoord[] = [];
    const n = 4 + Math.floor(rng() * 4);
    for (let i = 0; i < n; i++) {
      pts.push({ x: i * 1.1, y: i % 2 === 0 ? 0 : 1.4 + rng() * 0.6 });
    }
    return { label: `synth-zigzag-${seed}`, strokes: [{ points: pts, color: '#F5C445' }] };
  }
  if (kind === 1) {
    // Closed circle loop (start === end)
    const pts: WorldCoord[] = [];
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      pts.push({ x: Math.cos(a) * 100, y: Math.sin(a) * 100 });
    }
    return { label: `synth-closed-loop-${seed}`, strokes: [{ points: pts, color: '#38D6FF' }] };
  }
  if (kind === 2) {
    // Disconnected multi-stroke with collinear tiny segments & duplicate point
    const strokes: NormalizedStroke[] = [
      {
        points: [
          { x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0.01, y: 0 }, { x: 0.5, y: 0 }, { x: 2, y: 0 },
        ],
        color: '#FF5E9C',
      },
      {
        points: [{ x: 0, y: 1.5 }, { x: 2, y: 1.5 }],
        color: '#18E0C0',
      },
      {
        points: [{ x: 1, y: 0.2 }, { x: 1, y: 1.3 }],
        color: '#F5C445',
      },
    ];
    return { label: `synth-collinear-multi-${seed}`, strokes };
  }
  if (kind === 3) {
    // Huge coordinate space + extreme aspect ratio
    const scale = 1e4;
    const wide = rng() < 0.5;
    const strokes: NormalizedStroke[] = [
      {
        points: wide
          ? [{ x: 0, y: 0 }, { x: 10 * scale, y: 0 }, { x: 10 * scale, y: 0.35 * scale }]
          : [{ x: 0, y: 0 }, { x: 0.35 * scale, y: 0 }, { x: 0.35 * scale, y: 10 * scale }],
        color: '#B86BFF',
      },
    ];
    return { label: `synth-extreme-aspect-${seed}`, strokes };
  }
  // Multi-stroke star + concentric box
  const strokes: NormalizedStroke[] = [
    {
      points: [
        { x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 3 }, { x: 0, y: 3 }, { x: 0, y: 0 },
      ],
      color: '#F5C445',
    },
    {
      points: [{ x: 0.6, y: 0.6 }, { x: 2.4, y: 2.4 }],
      color: '#FF5E9C',
    },
    {
      points: [{ x: 2.4, y: 0.6 }, { x: 0.6, y: 2.4 }],
      color: '#38D6FF',
    },
  ];
  return { label: `synth-box-cross-${seed}`, strokes };
}

const WORLD_CENTERS: readonly WorldCoord[] = [
  MAP_CONSTANTS.START_COORD,
  { x: MAP_CONSTANTS.FULL_WORLD_BOUNDS.minX + 260, y: MAP_CONSTANTS.START_COORD.y }, // West edge
  { x: MAP_CONSTANTS.FULL_WORLD_BOUNDS.maxX - 260, y: MAP_CONSTANTS.START_COORD.y }, // East edge
  { x: MAP_CONSTANTS.START_COORD.x, y: MAP_CONSTANTS.FULL_WORLD_BOUNDS.minY + 260 }, // North edge
  { x: MAP_CONSTANTS.START_COORD.x, y: MAP_CONSTANTS.FULL_WORLD_BOUNDS.maxY - 260 }, // South edge
  ...(THERMAL_ZONES[0] ? [THERMAL_ZONES[0].coord] : []),
  ...(WIND_CORRIDORS[0]?.points[0] ? [WIND_CORRIDORS[0].points[0]] : []),
];

export function generateRandomFuzzScenario(seed: number): SkywritingFuzzScenario {
  const rng = createSeededRng(seed * 7919 + 1337);
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

  const aircraftId = pick(ALL_AIRCRAFT_IDS);
  const altitude = pick(ALTITUDES);
  const weather = pick(WEATHER_ORDER);
  const colorMode = pick(COLOR_MODES);
  const speedMultiplier = pick(SPEEDS);
  const fastPenUp = rng() < 0.65;
  const centerCoord = pick(WORLD_CENTERS);

  const modeRoll = rng();
  let sourceKind: 'text' | 'svg' | 'strokes';
  let label: string;
  let text: string | undefined;
  let svg: string | undefined;
  let rawStrokes: NormalizedStroke[] | undefined;
  let spanKm: number;

  if (modeRoll < 0.58) {
    sourceKind = 'text';
    if (rng() < 0.65) {
      const sample = pick(ADVERSARIAL_TEXT_CORPUS);
      text = sample.text;
      label = sample.label;
      spanKm = sample.spanKm ?? recommendSpanKmForText(sample.text);
    } else {
      const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!:-♥★云端飞翼中国心大吉';
      const len = 2 + Math.floor(rng() * 5);
      let s = '';
      for (let i = 0; i < len; i++) s += alphabet[Math.floor(rng() * alphabet.length)];
      if (rng() < 0.25) s = `${s.slice(0, Math.ceil(len / 2))}\n${s.slice(Math.ceil(len / 2))}`;
      text = s;
      label = `rand-text(${s.replace(/\n/g, '/')})`;
      spanKm = recommendSpanKmForText(s);
    }
    // Vary span from tight (0.65x) to generous (1.3x) within [3, 16] km
    spanKm = Math.max(3, Math.min(16, Math.round(spanKm * (0.65 + rng() * 0.65) * 2) / 2));
  } else if (modeRoll < 0.78) {
    sourceKind = 'svg';
    const sample = pick(ADVERSARIAL_SVG_CORPUS);
    svg = sample.svg;
    label = sample.label;
    spanKm = Math.round((4 + rng() * 10) * 2) / 2;
  } else {
    sourceKind = 'strokes';
    const gen = generateSyntheticStrokes(seed + 41);
    rawStrokes = gen.strokes;
    label = gen.label;
    spanKm = Math.round((4 + rng() * 10) * 2) / 2;
  }

  // 45% of randomized cases start from an adversarial off-axis initial aircraft position & heading
  let initialPose: { coord: WorldCoord; heading: number } | undefined;
  if (rng() < 0.45) {
    const angle = rng() * Math.PI * 2;
    const dist = 120 + rng() * 480;
    const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
    initialPose = {
      coord: {
        x: Math.max(full.minX + 100, Math.min(full.maxX - 100, centerCoord.x + Math.cos(angle) * dist)),
        y: Math.max(full.minY + 100, Math.min(full.maxY - 100, centerCoord.y + Math.sin(angle) * dist)),
      },
      heading: (rng() - 0.5) * Math.PI * 2,
    };
  }

  return {
    id: `fuzz-${seed}`,
    seed,
    sourceKind,
    label,
    text,
    svg,
    rawStrokes,
    aircraftId,
    altitude,
    weather,
    spanKm,
    centerCoord,
    colorMode,
    speedMultiplier,
    fastPenUp,
    initialPose,
  };
}

export function formatFailureSummary(results: readonly SkywritingFuzzResult[]): string {
  const passed = results.filter((r) => r.allFailures.length === 0).length;
  const failed = results.length - passed;
  const byCategory = new Map<string, number>();
  for (const r of results) {
    const seen = new Set<string>();
    for (const f of r.allFailures) {
      if (!seen.has(f.category)) {
        seen.add(f.category);
        byCategory.set(f.category, (byCategory.get(f.category) ?? 0) + 1);
      }
    }
  }
  const catSummary = Array.from(byCategory.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');

  const sampleLines = results
    .filter((r) => r.allFailures.length > 0)
    .slice(0, 10)
    .map((r) => {
      const s = r.scenario;
      const q = r.quality;
      const cats = Array.from(new Set(r.allFailures.map((f) => f.category))).join('+');
      return `  [${s.id} seed=${s.seed}] ${s.label} (${s.aircraftId}/${s.altitude}/${s.weather}/span=${s.spanKm}km): ${cats} | strokes=${q.paintedStrokeCount}/${q.plannedStrokeCount}, lenRatio=${q.totalLengthRatio.toFixed(2)}, chamfer=${q.bidirectionalChamfer.toFixed(1)}px, p95=${Math.max(q.plannedToPaintedP95, q.paintedToPlannedP95).toFixed(1)}px, entry=${q.maxEntryErrorPx.toFixed(1)}px/${q.maxEntryHeadingErrDeg.toFixed(0)}deg, exit=${q.maxExitErrorPx.toFixed(1)}px`;
    });

  return [
    `Skywriting Fuzz: ${passed}/${results.length} passed, ${failed} failed (${catSummary || 'none'})`,
    ...sampleLines,
  ].join('\n');
}
