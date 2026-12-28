/**
 * Framing & Readability Fuzz Verification Suite for 天际彩绘 (`skywriting`).
 * Exercises REAL production framing math across BOTH shareable pipelines:
 *   1. Postcards (Landscape 1200×675 map box 710×475 & Portrait 1080×1920 map box 964×1240)
 *   2. Video & Live Camera (panoramic, smart, follow across mid/high/stratosphere + finale hold)
 *
 * Enforces quantitative legibility invariants: limiting-axis occupancy, zero clipping,
 * safe-area centering, decoy pen-up trail isolation, altitude zoom protection, and
 * readable screen/video stroke widths across diverse & adversarial artworks and viewports.
 */

import { describe, expect, it } from 'vitest';
import { computeSkyCanvasStrokeWidthPx } from '../art/skyCanvasRenderer';
import { FlightCamera } from '../engine/camera';
import {
  ALTITUDE_TIER_VALUES,
  MAP_CONSTANTS,
  SKY_PAINT_PALETTE,
  type PaintStroke,
  type SkywritingAltitudePreset,
  type SkywritingBounds,
  type SkywritingCameraMode,
  type SkywritingStroke,
  type WorldCoord,
} from '../types';
import { computeRecordedCanvasSize } from './canvasRecorder';
import { applySessionCameraOverride } from './controllerRuntime';
import { SKYWRITING_RULES } from './modes/registry';
import { createDefaultSkywritingConfig } from './modes/skywritingSession';
import { aggregateModifiers, createFlightState, stepFlightPhysics } from './physics';
import {
  computePostcardMapTransform,
  computePostcardStrokeWidthPx,
} from './postcardMap';
import { SKY_PAINT_WIDTH_PRESETS } from './skyCanvas';
import { computeSkywritingSpawnPose, SkywritingAutopilot } from './skywritingAutopilot';
import {
  parseSvgToNormalizedStrokes,
  projectNormalizedStrokes,
  textToNormalizedStrokes,
} from './skywritingPath';
import { WorldDirector } from './worldDirector';

const SAMPLE_HEART_SVG = `<svg viewBox="0 0 200 180" xmlns="http://www.w3.org/2000/svg"><path d="M100 162 L24 88 C6 66 12 30 42 22 C66 16 88 30 100 50 C112 30 134 16 158 22 C188 30 194 66 176 88 Z" stroke="#FF5E9C" fill="none"/><path d="M100 54 L112 86 L146 86 L118 106 L128 138 L100 118 L72 138 L82 106 L54 86 L88 86 Z" stroke="#F5C445" fill="none"/></svg>`;

const POSTCARD_VIEWPORTS = [
  { label: 'landscape-16:9', x: 42, y: 118, w: 710, h: 475, badgeH: 40, minStrokePx: 3.0, maxStrokePx: 16 },
  { label: 'portrait-9:16', x: 58, y: 188, w: 964, h: 1240, badgeH: 40, minStrokePx: 3.6, maxStrokePx: 24 },
] as const;

const SCREEN_VIEWPORTS = [
  { label: 'desktop-1280x800', w: 1280, h: 800 },
  { label: 'desktop-1920x1080', w: 1920, h: 1080 },
  { label: 'narrow-900x700', w: 900, h: 700 },
  { label: 'mobile-430x844', w: 430, h: 844 },
] as const;

interface FramingCase {
  label: string;
  strokes: SkywritingStroke[];
  paintStrokes: PaintStroke[];
  bounds: SkywritingBounds;
  brushWidth: number;
  decoyTrail: WorldCoord[];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toPaintStrokes(strokes: readonly SkywritingStroke[]): PaintStroke[] {
  return strokes.map((s, idx) => ({
    id: idx + 1,
    color: s.color,
    glowColor: s.glowColor,
    width: s.width,
    points: s.points.map((p) => ({ x: p.x, y: p.y, width: s.width })),
  }));
}

function buildDecoyTrail(center: WorldCoord, rng: () => number): WorldCoord[] {
  const pts: WorldCoord[] = [];
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * Math.PI * 2 + rng() * 0.3;
    const dist = 2500 + rng() * 4500;
    pts.push({
      x: Math.max(400, Math.min(MAP_CONSTANTS.COARSE_SIZE - 400, center.x + Math.cos(ang) * dist)),
      y: Math.max(400, Math.min(MAP_CONSTANTS.COARSE_SIZE - 400, center.y + Math.sin(ang) * dist)),
    });
  }
  return pts;
}

function makeTextCase(
  label: string,
  text: string,
  spanKm: number,
  brushWidth: number,
  centerCoord: WorldCoord,
  rng: () => number
): FramingCase {
  const norm = textToNormalizedStrokes(text);
  const proj = projectNormalizedStrokes(norm, {
    centerCoord,
    spanKm,
    colorMode: 'per_stroke',
    primaryColor: SKY_PAINT_PALETTE[1].color,
    primaryGlowColor: SKY_PAINT_PALETTE[1].glowColor,
    brushWidth,
  });
  return {
    label,
    strokes: proj.strokes,
    paintStrokes: toPaintStrokes(proj.strokes),
    bounds: proj.bounds,
    brushWidth,
    decoyTrail: buildDecoyTrail(centerCoord, rng),
  };
}

function makeSvgCase(
  label: string,
  svg: string,
  spanKm: number,
  brushWidth: number,
  centerCoord: WorldCoord,
  rng: () => number
): FramingCase {
  const norm = parseSvgToNormalizedStrokes(svg);
  const proj = projectNormalizedStrokes(norm, {
    centerCoord,
    spanKm,
    colorMode: 'source_colors',
    primaryColor: SKY_PAINT_PALETTE[1].color,
    primaryGlowColor: SKY_PAINT_PALETTE[1].glowColor,
    brushWidth,
  });
  return {
    label,
    strokes: proj.strokes,
    paintStrokes: toPaintStrokes(proj.strokes),
    bounds: proj.bounds,
    brushWidth,
    decoyTrail: buildDecoyTrail(centerCoord, rng),
  };
}

function measureProjectedBox(
  strokes: readonly PaintStroke[],
  project: (wx: number, wy: number) => { x: number; y: number }
): { minX: number; maxX: number; minY: number; maxY: number; w: number; h: number; cx: number; cy: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      const sp = project(p.x, p.y);
      if (sp.x < minX) minX = sp.x;
      if (sp.x > maxX) maxX = sp.x;
      if (sp.y < minY) minY = sp.y;
      if (sp.y > maxY) maxY = sp.y;
    }
  }
  return {
    minX,
    maxX,
    minY,
    maxY,
    w: Math.max(0, maxX - minX),
    h: Math.max(0, maxY - minY),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}

function buildFramingCorpus(): FramingCase[] {
  const rng = mulberry32(20260401);
  const start = MAP_CONSTANTS.START_COORD;
  const cases: FramingCase[] = [
    makeTextCase('tiny-min-2km', '云', 2, 14, start, rng),
    makeTextCase('tiny-cjk-3km', '云', 3, 14, start, rng),
    makeTextCase('tiny-cjk-5km', '云', 5, 14, start, rng),
    makeTextCase('narrow-I-4km', 'I', 4, 14, start, rng),
    makeTextCase('short-HI-4km', 'HI', 4, 14, start, rng),
    makeTextCase('short-HI-5km', 'HI', 5, 8, start, rng),
    makeTextCase('standard-CLOUD-11km', 'CLOUD', 11, 14, start, rng),
    makeTextCase('standard-CLOUD-8km', 'CLOUD', 8, 14, start, rng),
    makeTextCase('wide-banner-18km', 'CLOUD WINGS 2026', 18, 4, start, rng),
    makeTextCase('wide-banner-22km', 'CLOUD WINGS 2026', 22, 14, start, rng),
    makeTextCase('tall-multiline-4L', 'SKY\nCLO\nUD\n2026', 12, 14, start, rng),
    makeTextCase('tall-cjk-3L', '云\n端\n翼', 8, 14, start, rng),
    makeSvgCase('svg-heart-5km', SAMPLE_HEART_SVG, 5, 14, start, rng),
    makeSvgCase('svg-heart-12km', SAMPLE_HEART_SVG, 12, 8, start, rng),
  ];

  // Seeded randomized fuzz batch across spans, texts, brush widths, and map positions
  const randomTexts = [
    'A', 'CW', 'OK', 'FLY', 'CLOUD', 'LOVE CW', 'SKY\n2026', '云端\n飞翼',
    'HELLO\nWORLD\nCW', 'HAPPY\nNEW\nYEAR\n2026', 'CLOUD WINGS 2026', '大吉大利',
  ];
  const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  for (let i = 0; i < 36; i++) {
    const txt = randomTexts[Math.floor(rng() * randomTexts.length)];
    const spanKm = Math.round((3 + rng() * 19) * 2) / 2; // 3..22 km
    const brush = SKY_PAINT_WIDTH_PRESETS[Math.floor(rng() * SKY_PAINT_WIDTH_PRESETS.length)];
    const center: WorldCoord = {
      x: full.minX + 1200 + rng() * (full.maxX - full.minX - 2400),
      y: full.minY + 1200 + rng() * (full.maxY - full.minY - 2400),
    };
    cases.push(makeTextCase(`rand-${i}-${txt.replace(/\n/g, '/')}-${spanKm}km`, txt, spanKm, brush, center, rng));
  }
  return cases;
}

function createNoopAutopilotHost() {
  return {
    setPaintEnabled: () => {},
    setPaintColor: () => {},
    setPaintWidth: () => {},
    breakPaintStroke: () => {},
    samplePaintPoint: () => {},
    finishPaintStroke: () => {},
  };
}

describe('Skywriting Postcard & Video Framing Fuzz Invariants', () => {
  const corpus = buildFramingCorpus();

  it('1. Postcard Framing (Landscape 16:9 & Portrait 9:16): occupancy, centering, trail isolation, and stroke legibility', () => {
    const failures: string[] = [];
    let minOcc = Infinity;
    let maxOcc = 0;
    let minStroke = Infinity;

    for (const c of corpus) {
      for (const vp of POSTCARD_VIEWPORTS) {
        const tfNoTrail = computePostcardMapTransform(
          vp.x, vp.y, vp.w, vp.h, [], c.paintStrokes, []
        );
        const tfWithTrail = computePostcardMapTransform(
          vp.x, vp.y, vp.w, vp.h, c.decoyTrail, c.paintStrokes, ['se-enclave-1']
        );

        // Trail isolation: massive decoy trail must NEVER change postcard crop
        if (
          Math.abs(tfNoTrail.scale - tfWithTrail.scale) > 1e-6 ||
          Math.abs(tfNoTrail.offsetX - tfWithTrail.offsetX) > 1e-6 ||
          Math.abs(tfNoTrail.offsetY - tfWithTrail.offsetY) > 1e-6
        ) {
          failures.push(`${c.label} [${vp.label}]: decoy trail altered postcard framing!`);
        }

        const box = measureProjectedBox(c.paintStrokes, (wx, wy) => {
          const p = tfWithTrail.proj(wx, wy);
          return { x: p.px, y: p.py };
        });

        const occW = box.w / vp.w;
        const occH = box.h / vp.h;
        const limitingOcc = Math.max(occW, occH);
        minOcc = Math.min(minOcc, limitingOcc);
        maxOcc = Math.max(maxOcc, limitingOcc);

        if (limitingOcc < 0.55 || limitingOcc > 0.86) {
          failures.push(
            `${c.label} [${vp.label}]: limitingOcc=${limitingOcc.toFixed(3)} (occW=${occW.toFixed(3)}, occH=${occH.toFixed(3)}) outside [0.55..0.86]`
          );
        }

        // Must stay strictly inside map frame & clear bottom badge zone
        const padLeft = box.minX - vp.x;
        const padRight = vp.x + vp.w - box.maxX;
        const padTop = box.minY - vp.y;
        const padBottom = vp.y + vp.h - box.maxY;
        if (padLeft < 14 || padRight < 14 || padTop < 14 || padBottom < vp.badgeH - 2) {
          failures.push(
            `${c.label} [${vp.label}]: clipped or badge overlap (L=${padLeft.toFixed(1)}, R=${padRight.toFixed(1)}, T=${padTop.toFixed(1)}, B=${padBottom.toFixed(1)})`
          );
        }

        // Centering within safe region
        const safeCx = tfWithTrail.safeRect.x + tfWithTrail.safeRect.w * 0.5;
        const safeCy = tfWithTrail.safeRect.y + tfWithTrail.safeRect.h * 0.5;
        const dxFrac = Math.abs(box.cx - safeCx) / vp.w;
        const dyFrac = Math.abs(box.cy - safeCy) / vp.h;
        if (dxFrac > 0.05 || dyFrac > 0.05) {
          failures.push(
            `${c.label} [${vp.label}]: off-center (dx=${(dxFrac * 100).toFixed(1)}%, dy=${(dyFrac * 100).toFixed(1)}%)`
          );
        }

        // Readable stroke width
        const strokePx = computePostcardStrokeWidthPx(c.brushWidth, tfWithTrail.scale, vp.w, vp.h);
        minStroke = Math.min(minStroke, strokePx);
        if (strokePx < vp.minStrokePx || strokePx > vp.maxStrokePx) {
          failures.push(
            `${c.label} [${vp.label}]: strokePx=${strokePx.toFixed(2)} outside [${vp.minStrokePx}..${vp.maxStrokePx}]`
          );
        }
      }
    }

    if (failures.length > 0) {
      throw new Error(
        `Postcard framing failures (${failures.length}/${corpus.length * POSTCARD_VIEWPORTS.length} checks; occ range=[${minOcc.toFixed(3)}..${maxOcc.toFixed(3)}], minStroke=${minStroke.toFixed(2)}px):\n` +
          failures.slice(0, 18).join('\n')
      );
    }
    expect(failures).toEqual([]);
  });

  it('2. Panoramic & Video Camera Framing across desktop, narrow, and mobile viewports: occupancy, safe-area centering, and stroke width', () => {
    const failures: string[] = [];
    let minOcc = Infinity;
    let maxOcc = 0;
    let minLiveStroke = Infinity;
    let minRecStroke = Infinity;

    for (const c of corpus) {
      const autopilot = new SkywritingAutopilot(createNoopAutopilotHost(), {
        strokes: c.strokes,
        bounds: c.bounds,
        altitude: 'high',
      });
      const dummyFlight = createFlightState(
        'swallow-kite',
        { x: c.bounds.centerX, y: c.bounds.centerY },
        0,
        SKYWRITING_RULES
      );

      for (const vp of SCREEN_VIEWPORTS) {
        const ov = autopilot.computeCameraOverride('panoramic', true, dummyFlight, vp.w, vp.h);
        if (!ov) {
          failures.push(`${c.label} [${vp.label}]: panoramic override returned null`);
          continue;
        }
        const cam = new FlightCamera(ov.x, ov.y, vp.w, vp.h);
        cam.snapTo({ x: ov.x, y: ov.y, altitude: ALTITUDE_TIER_VALUES.high, zoomOverride: ov.zoom });

        const box = measureProjectedBox(c.paintStrokes, (wx, wy) => cam.worldToScreen(wx, wy));
        const occW = box.w / vp.w;
        const occH = box.h / vp.h;
        const limitingOcc = Math.max(occW, occH);
        minOcc = Math.min(minOcc, limitingOcc);
        maxOcc = Math.max(maxOcc, limitingOcc);

        if (limitingOcc < 0.55 || limitingOcc > 0.86) {
          failures.push(
            `${c.label} [${vp.label}]: pano limitingOcc=${limitingOcc.toFixed(3)} (zoom=${ov.zoom.toFixed(2)}, occW=${occW.toFixed(3)}, occH=${occH.toFixed(3)}) outside [0.55..0.86]`
          );
        }

        // Safe viewport margins (clear top & bottom HUD/watermark bar)
        const marginTop = box.minY;
        const marginBottom = vp.h - box.maxY;
        const marginLeft = box.minX;
        const marginRight = vp.w - box.maxX;
        if (marginLeft < vp.w * 0.04 || marginRight < vp.w * 0.04 || marginTop < vp.h * 0.05 || marginBottom < Math.min(64, vp.h * 0.09)) {
          failures.push(
            `${c.label} [${vp.label}]: pano edge/HUD intrusion (L=${marginLeft.toFixed(0)}, R=${marginRight.toFixed(0)}, T=${marginTop.toFixed(0)}, B=${marginBottom.toFixed(0)})`
          );
        }

        // Live screen & recorded video stroke width legibility
        const liveStroke = computeSkyCanvasStrokeWidthPx(c.brushWidth, ov.zoom);
        const rec = computeRecordedCanvasSize(vp.w, vp.h);
        const recStroke = liveStroke * rec.scale;
        minLiveStroke = Math.min(minLiveStroke, liveStroke);
        minRecStroke = Math.min(minRecStroke, recStroke);

        if (liveStroke < 3.0) {
          failures.push(`${c.label} [${vp.label}]: liveStroke=${liveStroke.toFixed(2)}px < 3.0px (zoom=${ov.zoom.toFixed(2)}, brush=${c.brushWidth})`);
        }
        if (recStroke < 2.2) {
          failures.push(`${c.label} [${vp.label}]: recStroke=${recStroke.toFixed(2)}px < 2.2px (zoom=${ov.zoom.toFixed(2)}, brush=${c.brushWidth}, recScale=${rec.scale.toFixed(2)})`);
        }
      }
    }

    if (failures.length > 0) {
      throw new Error(
        `Panoramic camera framing failures (${failures.length}/${corpus.length * SCREEN_VIEWPORTS.length} checks; occ=[${minOcc.toFixed(3)}..${maxOcc.toFixed(3)}], minLiveStroke=${minLiveStroke.toFixed(2)}px, minRecStroke=${minRecStroke.toFixed(2)}px):\n` +
          failures.slice(0, 18).join('\n')
      );
    }
    expect(failures).toEqual([]);
  });

  it('3. Smart & Follow Camera Modes: altitude preset (mid/high/stratosphere) NEVER zooms farther out than readable panoramic zoom', () => {
    const failures: string[] = [];
    const altitudes: SkywritingAltitudePreset[] = ['mid', 'high', 'stratosphere'];
    const modes: SkywritingCameraMode[] = ['smart', 'follow'];
    const sampleCases = corpus.slice(0, 12);

    for (const c of sampleCases) {
      for (const alt of altitudes) {
        const autopilot = new SkywritingAutopilot(createNoopAutopilotHost(), {
          strokes: c.strokes,
          bounds: c.bounds,
          altitude: alt,
        });
        const flight = createFlightState('swallow-kite', { x: c.bounds.centerX, y: c.bounds.centerY }, 0, SKYWRITING_RULES);
        flight.altitude01 = ALTITUDE_TIER_VALUES[alt];
        flight.altitudeTier = alt;

        for (const vp of SCREEN_VIEWPORTS) {
          const pano = autopilot.computeCameraOverride('panoramic', true, flight, vp.w, vp.h)!;
          const cam = new FlightCamera(flight.x, flight.y, vp.w, vp.h);

          for (const camMode of modes) {
            const ov = autopilot.computeCameraOverride(camMode, false, flight, vp.w, vp.h);
            const effectiveZoom = ov
              ? ov.zoom
              : cam.targetZoomForAltitude(flight.altitude01, 1.0, 0, 1);

            const minAllowedZoom = camMode === 'smart' ? pano.zoom * 1.02 : pano.zoom * 0.95;
            if (effectiveZoom < minAllowedZoom) {
              failures.push(
                `${c.label} [${vp.label}, ${camMode}, alt=${alt}]: zoom=${effectiveZoom.toFixed(2)} < minAllowed=${minAllowedZoom.toFixed(2)} (pano=${pano.zoom.toFixed(2)})`
              );
            }
          }
        }
      }
    }

    if (failures.length > 0) {
      throw new Error(
        `Smart/Follow altitude framing failures (${failures.length} violations):\n` +
          failures.slice(0, 18).join('\n')
      );
    }
    expect(failures).toEqual([]);
  });

  it('4. End-to-End Flight + Finale Hold Convergence: live camera stays readable in-flight and settles tightly on painted artwork', () => {
    const configs = [
      { label: 'HI-4km-follow-stratosphere', text: 'HI', spanKm: 4, cameraMode: 'follow' as const, altitude: 'stratosphere' as const, vw: 1280, vh: 800 },
      { label: 'CLOUD-11km-smart-high', text: 'CLOUD', spanKm: 11, cameraMode: 'smart' as const, altitude: 'high' as const, vw: 1920, vh: 1080 },
      { label: 'CJK-云-3km-smart-1080p', text: '云', spanKm: 3, cameraMode: 'smart' as const, altitude: 'stratosphere' as const, vw: 1920, vh: 1080 },
    ];
    const failures: string[] = [];

    for (const spec of configs) {
      const base = createDefaultSkywritingConfig();
      const proj = projectNormalizedStrokes(textToNormalizedStrokes(spec.text), {
        centerCoord: MAP_CONSTANTS.START_COORD,
        spanKm: spec.spanKm,
        colorMode: 'per_stroke',
        primaryColor: SKY_PAINT_PALETTE[1].color,
        primaryGlowColor: SKY_PAINT_PALETTE[1].glowColor,
        brushWidth: 14,
      });
      const config = {
        ...base,
        text: spec.text,
        sourceTitle: spec.text,
        spanKm: spec.spanKm,
        cameraMode: spec.cameraMode,
        altitude: spec.altitude,
        strokes: proj.strokes,
        bounds: proj.bounds,
      };

      const pose = computeSkywritingSpawnPose(config.strokes, config.centerCoord);
      const mods = aggregateModifiers(config.aircraftId, new Map());
      const flight = createFlightState(config.aircraftId, pose.coord, pose.heading, SKYWRITING_RULES);
      flight.altitude01 = ALTITUDE_TIER_VALUES[spec.altitude];
      flight.altitudeTier = spec.altitude;

      const dir = new WorldDirector(
        'skywriting', null, [], [], config.aircraftId, undefined, undefined, undefined, undefined, undefined, config
      );
      dir.initialize(pose.coord, mods);

      const cam = new FlightCamera(pose.coord.x, pose.coord.y, spec.vw, spec.vh);
      const initOv = dir.getCameraOverride(flight, spec.vw, spec.vh);
      cam.snapTo(
        initOv
          ? { x: initOv.x, y: initOv.y, altitude: flight.altitude01, zoomOverride: initOv.zoom }
          : { x: flight.x, y: flight.y, altitude: flight.altitude01 }
      );

      const refAutopilot = new SkywritingAutopilot(createNoopAutopilotHost(), {
        strokes: config.strokes,
        bounds: config.bounds,
        altitude: spec.altitude,
      });
      const refPano = refAutopilot.computeCameraOverride('panoramic', true, flight, spec.vw, spec.vh)!;
      let minInFlightZoom = Infinity;
      let midHoldZoomErr = 0;
      let checkedMidHold = false;

      let steps = 0;
      while (dir.outcome === 'in_progress' && steps < 9000) {
        const dt = 1 / 60;
        const input = dir.consumeAutopilotInput(dt, flight)!;
        const fe = stepFlightPhysics(flight, input, dir.weather, mods, dt);
        dir.update(dt, flight, fe, mods, new Map());
        if (!applySessionCameraOverride(cam, dir, flight, spec.vw, spec.vh, dt)) {
          cam.update(dt, { x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, altitude: flight.altitude01, speedRatio: 0.9 });
        }
        const swState = dir.getSkywritingState();
        if (swState?.phase === 'flying') {
          minInFlightZoom = Math.min(minInFlightZoom, cam.zoom);
        } else if (swState?.phase === 'holding_panoramic' && !checkedMidHold && swState.holdRemainingSec <= 1.15) {
          checkedMidHold = true;
          const targetOv = dir.getCameraOverride(flight, spec.vw, spec.vh);
          if (targetOv) midHoldZoomErr = Math.abs(cam.zoom - targetOv.zoom) / Math.max(0.01, targetOv.zoom);
        }
        steps++;
      }

      expect(dir.outcome).toBe('skywriting_complete');
      const painted = dir.exportPaintStrokes();
      expect(painted.length).toBeGreaterThanOrEqual(1);

      if (minInFlightZoom < refPano.zoom * 0.92) {
        failures.push(
          `${spec.label}: in-flight zoom dipped to ${minInFlightZoom.toFixed(2)} < ${(refPano.zoom * 0.92).toFixed(2)} (pano=${refPano.zoom.toFixed(2)})`
        );
      }
      if (!checkedMidHold || midHoldZoomErr > 0.06) {
        failures.push(
          `${spec.label}: finale camera converged too slowly (err=${(midHoldZoomErr * 100).toFixed(1)}% at 0.85s into hold)`
        );
      }

      const box = measureProjectedBox(painted, (wx, wy) => cam.worldToScreen(wx, wy));
      const limitingOcc = Math.max(box.w / spec.vw, box.h / spec.vh);
      if (limitingOcc < 0.55 || limitingOcc > 0.88) {
        failures.push(
          `${spec.label}: final video frame limitingOcc=${limitingOcc.toFixed(3)} (camZoom=${cam.zoom.toFixed(2)}, box=${box.w.toFixed(0)}x${box.h.toFixed(0)} in ${spec.vw}x${spec.vh}) outside [0.55..0.88]`
        );
      }
      if (box.minX < 16 || box.maxX > spec.vw - 16 || box.minY < 16 || box.maxY > spec.vh - 48) {
        failures.push(
          `${spec.label}: final video frame clipped/HUD overlap (minX=${box.minX.toFixed(0)}, maxX=${box.maxX.toFixed(0)}, minY=${box.minY.toFixed(0)}, maxY=${box.maxY.toFixed(0)})`
        );
      }

      // Also verify partial/early-finish postcard framing stays tightly fitted
      if (painted.length >= 2) {
        const partial = painted.slice(0, Math.max(1, Math.floor(painted.length / 2)));
        for (const vp of POSTCARD_VIEWPORTS) {
          const tf = computePostcardMapTransform(vp.x, vp.y, vp.w, vp.h, dir.trail, partial, []);
          const pBox = measureProjectedBox(partial, (wx, wy) => {
            const p = tf.proj(wx, wy);
            return { x: p.px, y: p.py };
          });
          const pOcc = Math.max(pBox.w / vp.w, pBox.h / vp.h);
          if (pOcc < 0.55 || pOcc > 0.86) {
            failures.push(`${spec.label} partial postcard [${vp.label}]: occ=${pOcc.toFixed(3)} outside [0.55..0.86]`);
          }
        }
      }
    }

    if (failures.length > 0) {
      throw new Error(`End-to-end finale camera convergence failures:\n${failures.join('\n')}`);
    }
    expect(failures).toEqual([]);
  });
});
