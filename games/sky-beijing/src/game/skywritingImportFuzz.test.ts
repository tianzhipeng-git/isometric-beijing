/**
 * Adversarial Import Performance, Budget & Quality Fuzz Suite for 天际彩绘 (`skywriting`).
 * Guards raster & SVG import + projection + turn-radius safety + autopilot flight against:
 *   - Main-thread freezes / O(N^2)-O(N^3) blowups on photos, clouds, UI screenshots, noise, huge SVGs
 *   - Stroke/point budget explosions, NaN/Infinity coordinates, and degenerate micro-stubs
 *   - Quality regressions on clean line-art drawings (cross, circle, box, star)
 */

import { describe, expect, it } from 'vitest';
import { MAP_CONSTANTS, SKY_PAINT_PALETTE, type NormalizedStroke, type WorldCoord } from '../types';
import { SKYWRITING_RULES } from './modes/registry';
import { aggregateModifiers, createFlightState, stepFlightPhysics } from './physics';
import { computeSkywritingSpawnPose } from './skywritingAutopilot';
import { findNonFiniteFlightFields } from './devDiagnostics';
import { computePolylineSetChamfer, polylineLength } from './skywritingFuzzMetrics';
import {
  evaluateTurnRadiusSafety,
  importSkywritingFile,
  optimizeStrokeOrder,
  parseSvgToNormalizedStrokes,
  projectNormalizedStrokes,
  rasterImageDataToNormalizedStrokes,
} from './skywritingPath';
import { WorldDirector, createSeededRng } from './worldDirector';

const MAX_CASE_MS = 200;
const MAX_IMPORT_STROKES = 80;
const MAX_IMPORT_POINTS = 2400;
const MAX_PROJECTED_STROKES = 140;
const MAX_PROJECTED_POINTS = 3600;

function countPoints(strokes: readonly { points: readonly WorldCoord[] }[]): number {
  let total = 0;
  for (const s of strokes) total += s.points.length;
  return total;
}

function assertFiniteBoundedStrokes(
  label: string,
  strokes: readonly NormalizedStroke[],
  elapsedMs: number,
  maxMs = MAX_CASE_MS
): void {
  expect(elapsedMs, `${label}: import took ${elapsedMs.toFixed(1)}ms (> ${maxMs}ms)`).toBeLessThan(maxMs);
  expect(strokes.length, `${label}: stroke count ${strokes.length} > ${MAX_IMPORT_STROKES}`).toBeLessThanOrEqual(
    MAX_IMPORT_STROKES
  );
  const pts = countPoints(strokes);
  expect(pts, `${label}: point count ${pts} > ${MAX_IMPORT_POINTS}`).toBeLessThanOrEqual(MAX_IMPORT_POINTS);

  for (const s of strokes) {
    expect(s.points.length, `${label}: degenerate <2-point stroke`).toBeGreaterThanOrEqual(2);
    for (const p of s.points) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y), `${label}: non-finite point`).toBe(true);
    }
  }
}

function projectAndVerifyPlan(label: string, normalized: readonly NormalizedStroke[]) {
  const t0 = performance.now();
  const projected = projectNormalizedStrokes(normalized, {
    centerCoord: MAP_CONSTANTS.START_COORD,
    spanKm: 10,
    colorMode: 'source_colors',
    primaryColor: SKY_PAINT_PALETTE[1].color,
    brushWidth: 14,
  });
  const safety = evaluateTurnRadiusSafety(projected.strokes, 'swallow-kite', 'high', 10);
  const planMs = performance.now() - t0;

  expect(planMs, `${label}: plan build took ${planMs.toFixed(1)}ms (> ${MAX_CASE_MS}ms)`).toBeLessThan(MAX_CASE_MS);
  expect(
    projected.strokes.length,
    `${label}: projected strokes ${projected.strokes.length} > ${MAX_PROJECTED_STROKES}`
  ).toBeLessThanOrEqual(MAX_PROJECTED_STROKES);
  expect(
    countPoints(projected.strokes),
    `${label}: projected points > ${MAX_PROJECTED_POINTS}`
  ).toBeLessThanOrEqual(MAX_PROJECTED_POINTS);

  const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  for (const s of projected.strokes) {
    expect(s.points.length, `${label}: projected stroke < 2 pts`).toBeGreaterThanOrEqual(2);
    expect(polylineLength(s.points), `${label}: micro-stub stroke`).toBeGreaterThanOrEqual(5.5);
    for (const p of s.points) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y), `${label}: non-finite projected point`).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(full.minX);
      expect(p.x).toBeLessThanOrEqual(full.maxX);
      expect(p.y).toBeGreaterThanOrEqual(full.minY);
      expect(p.y).toBeLessThanOrEqual(full.maxY);
    }
  }

  expect(Number.isFinite(safety.turnRadiusPx)).toBe(true);
  expect(Number.isFinite(safety.turnRadiusMeters)).toBe(true);
  expect(Number.isFinite(safety.recommendedSpanKm)).toBe(true);
  return { projected, safety, planMs };
}

function makeSolidImage(w: number, h: number, r: number, g: number, b: number, a: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a;
  }
  return data;
}

function makeRandomNoiseImage(w: number, h: number, seed: number, saltPepper: boolean): Uint8ClampedArray {
  const rng = createSeededRng(seed);
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (saltPepper) {
      const v = rng() > 0.5 ? 255 : 0;
      data[o] = v; data[o + 1] = v; data[o + 2] = v; data[o + 3] = 255;
    } else {
      data[o] = Math.floor(rng() * 256);
      data[o + 1] = Math.floor(rng() * 256);
      data[o + 2] = Math.floor(rng() * 256);
      data[o + 3] = 255;
    }
  }
  return data;
}

/** Mimics a blurry cloudy sky screenshot (smooth low-contrast blobs spanning ~55% Otsu foreground). */
function makeBlurryCloudScreenshot(w: number, h: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const ny = y / h;
      const wave =
        Math.sin(nx * 5.2 + ny * 2.1) * 0.45 +
        Math.cos(nx * 11.3 - ny * 7.4) * 0.25 +
        Math.sin((nx + ny) * 18.0) * 0.15 +
        Math.cos(nx * 29.0 + ny * 23.0) * 0.15;
      const base = 141 + wave * 21;
      const o = (y * w + x) * 4;
      data[o] = Math.max(0, Math.min(255, Math.round(base - 14)));
      data[o + 1] = Math.max(0, Math.min(255, Math.round(base - 2)));
      data[o + 2] = Math.max(0, Math.min(255, Math.round(base + 24)));
      data[o + 3] = 255;
    }
  }
  return data;
}

/** Mimics dense dark-mode or light-mode desktop UI screenshots with grids, text rows, gradients, borders, photo panel. */
function makeDenseUiScreenshot(w: number, h: number, darkMode: boolean): Uint8ClampedArray {
  const bg = darkMode ? [22, 26, 36] : [244, 246, 250];
  const card = darkMode ? [34, 41, 56] : [255, 255, 255];
  const border = darkMode ? [78, 92, 118] : [188, 198, 214];
  const ink = darkMode ? [224, 232, 246] : [28, 34, 48];
  const data = makeSolidImage(w, h, bg[0], bg[1], bg[2], 255);

  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const o = (y * w + x) * 4;
    data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = 255;
  };
  const fillRect = (x0: number, y0: number, rw: number, rh: number, c: readonly number[]) => {
    for (let y = y0; y < y0 + rh; y++) for (let x = x0; x < x0 + rw; x++) setPx(x, y, c[0], c[1], c[2]);
  };
  const strokeRect = (x0: number, y0: number, rw: number, rh: number, c: readonly number[]) => {
    for (let x = x0; x < x0 + rw; x++) { setPx(x, y0, c[0], c[1], c[2]); setPx(x, y0 + rh - 1, c[0], c[1], c[2]); }
    for (let y = y0; y < y0 + rh; y++) { setPx(x0, y, c[0], c[1], c[2]); setPx(x0 + rw - 1, y, c[0], c[1], c[2]); }
  };

  // Top nav bar with gradient
  const navH = Math.max(12, Math.floor(h * 0.1));
  for (let y = 0; y < navH; y++) {
    for (let x = 0; x < w; x++) {
      const t = x / Math.max(1, w - 1);
      setPx(x, y, Math.round(bg[0] + t * 50), Math.round(bg[1] + t * 30), Math.round(bg[2] + (1 - t) * 40));
    }
  }

  // 3x3 card grid with dense synthetic text bars
  const cols = 3;
  const rows = 3;
  const pad = Math.max(4, Math.floor(w * 0.03));
  const cw = Math.floor((w - pad * (cols + 1)) / cols);
  const ch = Math.floor((h - navH - pad * (rows + 1)) / rows);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = pad + c * (cw + pad);
      const cy = navH + pad + r * (ch + pad);
      fillRect(cx, cy, cw, ch, card);
      strokeRect(cx, cy, cw, ch, border);
      // Photo gradient box in first column, dense text bars in others
      if (c === 0) {
        for (let py = 4; py < ch - 4; py++) {
          for (let px = 4; px < cw - 4; px++) {
            const v = Math.round(128 + 90 * Math.sin(px * 0.17 + py * 0.11));
            setPx(cx + px, cy + py, v, (v + 60) & 255, (255 - v) & 255);
          }
        }
      } else {
        for (let ty = 6; ty < ch - 6; ty += 5) {
          for (let tx = 6; tx < cw - 8; tx += 4) {
            if (((tx + ty + r * 7 + c * 13) % 5) !== 0) {
              setPx(cx + tx, cy + ty, ink[0], ink[1], ink[2]);
              setPx(cx + tx + 1, cy + ty, ink[0], ink[1], ink[2]);
              setPx(cx + tx, cy + ty + 1, ink[0], ink[1], ink[2]);
            }
          }
        }
      }
    }
  }
  return data;
}

function drawThickSegment(
  data: Uint8ClampedArray, w: number, h: number,
  x0: number, y0: number, x1: number, y1: number,
  radius: number, rgb: readonly [number, number, number]
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2));
  const r2 = radius * radius;
  for (let s = 0; s <= steps; s++) {
    const cx = x0 + ((x1 - x0) * s) / steps;
    const cy = y0 + ((y1 - y0) * s) / steps;
    for (let dy = -Math.ceil(radius); dy <= Math.ceil(radius); dy++) {
      for (let dx = -Math.ceil(radius); dx <= Math.ceil(radius); dx++) {
        if (dx * dx + dy * dy > r2) continue;
        const px = Math.round(cx + dx);
        const py = Math.round(cy + dy);
        if (px < 0 || px >= w || py < 0 || py >= h) continue;
        const o = (py * w + px) * 4;
        data[o] = rgb[0]; data[o + 1] = rgb[1]; data[o + 2] = rgb[2]; data[o + 3] = 255;
      }
    }
  }
}

describe('Skywriting Adversarial Import Performance, Budget & Quality Fuzz Suite', () => {
  it('1. Adversarial & Realistic Raster Inputs stay strictly within runtime & stroke/point budgets', () => {
    const rasterCases: { label: string; w: number; h: number; data: Uint8ClampedArray }[] = [
      { label: 'blurry-cloud-256x188', w: 256, h: 188, data: makeBlurryCloudScreenshot(256, 188) },
      { label: 'random-noise-220x160', w: 220, h: 160, data: makeRandomNoiseImage(220, 160, 101, false) },
      { label: 'salt-pepper-220x160', w: 220, h: 160, data: makeRandomNoiseImage(220, 160, 202, true) },
      { label: 'ui-dark-640x400', w: 640, h: 400, data: makeDenseUiScreenshot(640, 400, true) },
      { label: 'ui-light-640x400', w: 640, h: 400, data: makeDenseUiScreenshot(640, 400, false) },
      { label: 'huge-2560x1600', w: 2560, h: 1600, data: makeDenseUiScreenshot(2560, 1600, true) },
      { label: 'extreme-aspect-4000x20', w: 4000, h: 20, data: makeDenseUiScreenshot(4000, 20, false) },
      { label: 'tiny-1x1', w: 1, h: 1, data: makeSolidImage(1, 1, 0, 0, 0, 255) },
      { label: 'solid-black-128x128', w: 128, h: 128, data: makeSolidImage(128, 128, 0, 0, 0, 255) },
      { label: 'solid-white-128x128', w: 128, h: 128, data: makeSolidImage(128, 128, 255, 255, 255, 255) },
      { label: 'transparent-128x128', w: 128, h: 128, data: makeSolidImage(128, 128, 0, 0, 0, 0) },
      {
        label: 'checkerboard-200x200',
        w: 200,
        h: 200,
        data: (() => {
          const d = new Uint8ClampedArray(200 * 200 * 4);
          for (let y = 0; y < 200; y++) {
            for (let x = 0; x < 200; x++) {
              const v = ((x + y) & 1) ? 255 : 0;
              const o = (y * 200 + x) * 4;
              d[o] = v; d[o + 1] = v; d[o + 2] = v; d[o + 3] = 255;
            }
          }
          return d;
        })(),
      },
    ];

    for (const c of rasterCases) {
      const t0 = performance.now();
      const strokes = rasterImageDataToNormalizedStrokes(c.data, c.w, c.h);
      const elapsedMs = performance.now() - t0;
      assertFiniteBoundedStrokes(c.label, strokes, elapsedMs);

      if (c.label.startsWith('solid-') || c.label.startsWith('transparent-') || c.label === 'tiny-1x1') {
        expect(strokes.length, `${c.label}: uniform/empty image should produce 0 strokes`).toBe(0);
      }
      if (strokes.length > 0) {
        projectAndVerifyPlan(c.label, strokes);
      }
    }
  });

  it('2. Adversarial SVG Inputs stay strictly within runtime & stroke/point budgets', () => {
    const manyPaths = `<svg viewBox="0 0 1000 1000">${Array.from(
      { length: 3200 },
      (_, i) =>
        `<path d="M ${(i * 17) % 980} ${Math.floor(i / 40) * 12} L ${((i * 17) % 980) + 15} ${Math.floor(i / 40) * 12 + 8}" stroke="#FF5E9C"/>`
    ).join('')}</svg>`;

    const hugeSinglePath = `<svg viewBox="0 0 2000 2000"><path d="M 10 10 ${Array.from(
      { length: 16000 },
      (_, i) => `L ${(i * 7) % 1990} ${Math.floor(i / 10)}`
    ).join(' ')}" stroke="#38B8FF"/></svg>`;

    const giantCoords = `<svg viewBox="0 0 100 100"><path d="M -1e7 -1e7 L 1e7 1e7 C 2e7 -1e7 1e7 2e7 0 0" stroke="#F5C445"/></svg>`;
    const zeroViewBox = `<svg viewBox="0 0 0 0"><circle cx="0" cy="0" r="0"/><rect x="0" y="0" width="0" height="0"/><path d="M 0 0 L 10 0 L 10 10 Z"/></svg>`;
    const deepNestedG = `<svg viewBox="0 0 200 200">${'<g stroke="#68E4CD">'.repeat(500)}<path d="M 10 10 L 190 190"/>${'</g>'.repeat(500)}</svg>`;
    const malformedSvg = `<svg viewBox="0 0 100 100"><path d="M 10 10 C 20 30 NaN 40 L 50"/><rect x="abc" y="def" width="50"`;
    const multiMbSvg = `<svg viewBox="0 0 500 500">${'<path d="M 10 10 L 490 490"/>'.repeat(90000)}</svg>`;
    expect(multiMbSvg.length).toBeGreaterThan(2_500_000);

    const svgCases: { label: string; svg: string; expectNonEmpty?: boolean }[] = [
      { label: 'svg-3200-paths', svg: manyPaths, expectNonEmpty: true },
      { label: 'svg-16000-cmds', svg: hugeSinglePath, expectNonEmpty: true },
      { label: 'svg-giant-coords', svg: giantCoords, expectNonEmpty: true },
      { label: 'svg-zero-viewbox', svg: zeroViewBox, expectNonEmpty: true },
      { label: 'svg-deep-500-g', svg: deepNestedG, expectNonEmpty: true },
      { label: 'svg-malformed-truncated', svg: malformedSvg, expectNonEmpty: false },
      { label: 'svg-multi-mb', svg: multiMbSvg, expectNonEmpty: false },
    ];

    for (const c of svgCases) {
      const t0 = performance.now();
      const strokes = parseSvgToNormalizedStrokes(c.svg);
      const elapsedMs = performance.now() - t0;
      assertFiniteBoundedStrokes(c.label, strokes, elapsedMs);
      if (c.expectNonEmpty) {
        expect(strokes.length, `${c.label}: expected non-empty strokes`).toBeGreaterThan(0);
      }
      if (strokes.length > 0) {
        projectAndVerifyPlan(c.label, strokes);
      }
    }
  });

  it('3. Clean Line-Art Shapes (Cross, Circle, Box, Star) preserve faithful geometry & vivid colors', () => {
    const size = 96;

    // 3a. Cross (+) on white background
    const crossImg = makeSolidImage(size, size, 255, 255, 255, 255);
    drawThickSegment(crossImg, size, size, 16, 48, 80, 48, 2.5, [20, 20, 20]);
    drawThickSegment(crossImg, size, size, 48, 16, 48, 80, 2.5, [20, 20, 20]);
    const crossStrokes = rasterImageDataToNormalizedStrokes(crossImg, size, size);
    expect(crossStrokes.length).toBeGreaterThanOrEqual(2);
    expect(crossStrokes.length).toBeLessThanOrEqual(6);
    const crossRef: WorldCoord[][] = [
      [{ x: 16, y: 48 }, { x: 80, y: 48 }],
      [{ x: 48, y: 16 }, { x: 48, y: 80 }],
    ];
    const crossDiff = computePolylineSetChamfer(crossRef, crossStrokes.map((s) => s.points), 2);
    expect(crossDiff.chamfer, `cross chamfer=${crossDiff.chamfer.toFixed(2)}`).toBeLessThan(4.5);

    // 3b. Circle (O) on white background
    const circleImg = makeSolidImage(size, size, 255, 255, 255, 255);
    const circleRefPts: WorldCoord[] = [];
    for (let i = 0; i <= 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      circleRefPts.push({ x: 48 + Math.cos(a) * 30, y: 48 + Math.sin(a) * 30 });
    }
    for (let i = 1; i < circleRefPts.length; i++) {
      drawThickSegment(
        circleImg, size, size,
        circleRefPts[i - 1].x, circleRefPts[i - 1].y,
        circleRefPts[i].x, circleRefPts[i].y,
        2.4, [18, 18, 18]
      );
    }
    const circleStrokes = rasterImageDataToNormalizedStrokes(circleImg, size, size);
    expect(circleStrokes.length).toBeGreaterThanOrEqual(1);
    expect(circleStrokes.length).toBeLessThanOrEqual(4);
    const circleDiff = computePolylineSetChamfer([circleRefPts], circleStrokes.map((s) => s.points), 2);
    expect(circleDiff.chamfer, `circle chamfer=${circleDiff.chamfer.toFixed(2)}`).toBeLessThan(4.5);

    // 3c. Box on dark background (inverted light ink)
    const boxImg = makeSolidImage(size, size, 16, 20, 28, 255);
    const boxPts: WorldCoord[] = [
      { x: 20, y: 20 }, { x: 76, y: 20 }, { x: 76, y: 76 }, { x: 20, y: 76 }, { x: 20, y: 20 },
    ];
    for (let i = 1; i < boxPts.length; i++) {
      drawThickSegment(boxImg, size, size, boxPts[i - 1].x, boxPts[i - 1].y, boxPts[i].x, boxPts[i].y, 2.4, [240, 240, 240]);
    }
    const boxStrokes = rasterImageDataToNormalizedStrokes(boxImg, size, size);
    expect(boxStrokes.length).toBeGreaterThanOrEqual(1);
    expect(boxStrokes.length).toBeLessThanOrEqual(8);
    const boxDiff = computePolylineSetChamfer([boxPts], boxStrokes.map((s) => s.points), 2);
    expect(boxDiff.chamfer, `box chamfer=${boxDiff.chamfer.toFixed(2)}`).toBeLessThan(5.0);

    // 3d. Vivid crimson 5-point Star on white background
    const starImg = makeSolidImage(size, size, 255, 255, 255, 255);
    const starPts: WorldCoord[] = [];
    for (let i = 0; i <= 10; i++) {
      const a = -Math.PI * 0.5 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? 34 : 15;
      starPts.push({ x: 48 + Math.cos(a) * r, y: 48 + Math.sin(a) * r });
    }
    for (let i = 1; i < starPts.length; i++) {
      drawThickSegment(starImg, size, size, starPts[i - 1].x, starPts[i - 1].y, starPts[i].x, starPts[i].y, 2.3, [230, 42, 68]);
    }
    const starStrokes = rasterImageDataToNormalizedStrokes(starImg, size, size);
    expect(starStrokes.length).toBeGreaterThanOrEqual(1);
    expect(starStrokes.length).toBeLessThanOrEqual(12);
    expect(starStrokes.some((s) => Boolean(s.color)), 'vivid star should keep ink color').toBe(true);
    const starDiff = computePolylineSetChamfer([starPts], starStrokes.map((s) => s.points), 2);
    expect(starDiff.chamfer, `star chamfer=${starDiff.chamfer.toFixed(2)}`).toBeLessThan(5.5);
  });

  it('4. Path optimizer scales cleanly on huge inputs & simplified complex image passes real Autopilot flight', () => {
    // 4a. Direct large-input guard for optimizeStrokeOrder
    const hugeList = Array.from({ length: 1200 }, (_, i) => ({
      points: [
        { x: 7000 + (i % 40) * 15, y: 10000 + Math.floor(i / 40) * 15 },
        { x: 7010 + (i % 40) * 15, y: 10000 + Math.floor(i / 40) * 15 },
      ],
      color: '#F5C445',
      glowColor: '#F5C44588',
      width: 12,
    }));
    const t0 = performance.now();
    const ordered = optimizeStrokeOrder(hugeList);
    const optMs = performance.now() - t0;
    expect(optMs, `optimizeStrokeOrder(1200) took ${optMs.toFixed(1)}ms`).toBeLessThan(120);
    expect(ordered.length).toBe(hugeList.length);

    // 4b. Complex UI screenshot -> vectorize -> project -> actual SkywritingAutopilot flight check
    const uiData = makeDenseUiScreenshot(320, 240, true);
    const norm = rasterImageDataToNormalizedStrokes(uiData, 320, 240);
    expect(norm.length).toBeGreaterThan(0);
    const { projected } = projectAndVerifyPlan('ui-autopilot-flight', norm);
    // Fly the top 10 strokes with real physics + SkywritingAutopilot to verify clean flyability
    const sampledStrokes = projected.strokes.slice(0, 10);
    expect(sampledStrokes.length).toBeGreaterThan(0);

    const config = {
      sourceKind: 'image' as const,
      text: '',
      sourceTitle: 'ui-screenshot',
      colorMode: 'single' as const,
      primaryColor: SKY_PAINT_PALETTE[1].color,
      primaryGlowColor: SKY_PAINT_PALETTE[1].glowColor,
      brushWidth: 14,
      centerCoord: MAP_CONSTANTS.START_COORD,
      landmarkId: null,
      spanKm: 10,
      aircraftId: 'swallow-kite' as const,
      altitude: 'high' as const,
      weather: 'night' as const,
      cameraMode: 'smart' as const,
      speedMultiplier: 4 as const,
      fastPenUp: true,
      autoRecord: false,
      strokes: sampledStrokes,
      bounds: projected.bounds,
    };

    const pose = computeSkywritingSpawnPose(config.strokes, config.centerCoord);
    const mods = aggregateModifiers(config.aircraftId, new Map());
    const flight = createFlightState(config.aircraftId, pose.coord, pose.heading, SKYWRITING_RULES);
    const dir = new WorldDirector(
      'skywriting', null, [], [], config.aircraftId,
      undefined, undefined, undefined, undefined, undefined, config
    );
    dir.initialize(pose.coord, mods);

    let steps = 0;
    while (dir.outcome === 'in_progress' && steps < 18000) {
      const dt = 1 / 60;
      const input = dir.consumeAutopilotInput(dt, flight);
      if (!input) break;
      const fe = stepFlightPhysics(flight, input, dir.weather, mods, dt);
      dir.update(dt, flight, fe, mods, new Map());
      expect(findNonFiniteFlightFields(flight)).toEqual([]);
      steps++;
    }
    expect(dir.outcome).toBe('skywriting_complete');
    expect(dir.exportPaintStrokes().length).toBeGreaterThanOrEqual(Math.max(1, sampledStrokes.length - 1));
  });

  it('5. File-upload guardrails reject empty/oversize/unsupported files and report simplification notice', async () => {
    const emptyFile = new File([], 'empty.svg', { type: 'image/svg+xml' });
    const resEmpty = await importSkywritingFile(emptyFile);
    expect(resEmpty.ok).toBe(false);

    const badExt = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const resBad = await importSkywritingFile(badExt);
    expect(resBad.ok).toBe(false);

    const hugeSvg = new File(['x'.repeat(2 * 1024 * 1024 + 64)], 'huge.svg', { type: 'image/svg+xml' });
    const resHugeSvg = await importSkywritingFile(hugeSvg);
    expect(resHugeSvg.ok).toBe(false);
    if (!resHugeSvg.ok) expect(resHugeSvg.error).toContain('2 MB');

    const fakeHugeImg = {
      name: 'huge.png',
      type: 'image/png',
      size: 16 * 1024 * 1024,
    } as unknown as File;
    const resHugeImg = await importSkywritingFile(fakeHugeImg);
    expect(resHugeImg.ok).toBe(false);
    if (!resHugeImg.ok) expect(resHugeImg.error).toContain('15 MB');

    const complexSvgContent = `<svg viewBox="0 0 500 500">${Array.from(
      { length: 200 },
      (_, i) => `<line x1="${(i * 7) % 450}" y1="${i * 2}" x2="${((i * 7) % 450) + 30}" y2="${i * 2 + 10}"/>`
    ).join('')}</svg>`;
    const complexFile = new File([complexSvgContent], 'complex.svg', { type: 'image/svg+xml' });
    const resComplex = await importSkywritingFile(complexFile);
    expect(resComplex.ok).toBe(true);
    if (resComplex.ok) {
      expect(resComplex.strokes.length).toBeLessThanOrEqual(MAX_IMPORT_STROKES);
      expect(resComplex.notice).toContain('自动精简');
    }
  });
});
