/**
 * Skywriting text layout, Beijing world-space spatial mapping, heading-aware
 * stroke ordering, and physics-accurate minimum turning-radius safety assessment.
 * Vectorization / SVG / raster image importers live in `skywritingImport.ts` & `skywritingSvg.ts`.
 */

import {
  MAP_CONSTANTS,
  SKY_PAINT_PALETTE,
  type AircraftId,
  type NormalizedStroke,
  type SkywritingAltitudePreset,
  type SkywritingBounds,
  type SkywritingColorMode,
  type SkywritingStroke,
  type TurnRadiusAssessment,
  type WorldCoord,
} from '../types';
import { estimateEffectiveTurnRadiusPx } from './physics';
import { isCjkChar, lookupVectorGlyph } from './skywritingFont';
import {
  importSkywritingFile,
  parseRasterImageFileToStrokes,
  parseSvgToNormalizedStrokes,
  rasterImageDataToNormalizedStrokes,
  rasterizeGlyphToNormalizedStrokes,
  resamplePolyline,
  simplifyPolyline,
} from './skywritingImport';

export {
  importSkywritingFile,
  parseRasterImageFileToStrokes,
  parseSvgToNormalizedStrokes,
  rasterImageDataToNormalizedStrokes,
  simplifyPolyline,
};

const PX_PER_KM = 1000 / MAP_CONSTANTS.METERS_PER_COARSE_PX; // 80 coarse px / km
export const MAX_SKYWRITING_SPAN_KM = 24;
/** World-edge safety margin so lead-in & 180° turnaround maneuvers stay inside SOFT_WORLD_BOUNDS. */
export const SKYWRITING_WORLD_MARGIN_PX = 420;
const MIN_PROJECTED_STROKE_PX = 6;
const MAX_SPLIT_OUTPUT_STROKES = 800;
const MAX_PROJECTED_STROKES = 140;
const MAX_PROJECTED_POINTS = 3600;

function resolveGlow(color: string, explicit?: string): string {
  if (explicit) return explicit;
  const hit = SKY_PAINT_PALETTE.find((p) => p.color.toLowerCase() === color.toLowerCase());
  return hit ? hit.glowColor : `${color}88`;
}

function polylineLength(pts: readonly WorldCoord[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

function dedupePolyline(pts: readonly WorldCoord[], eps = 1e-4): WorldCoord[] {
  if (pts.length === 0) return [];
  const out: WorldCoord[] = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 1; i < pts.length; i++) {
    const prev = out[out.length - 1];
    const p = pts[i];
    if (Number.isFinite(p.x) && Number.isFinite(p.y) && Math.hypot(p.x - prev.x, p.y - prev.y) > eps) {
      out.push({ x: p.x, y: p.y });
    }
  }
  return out;
}

function unitDir(a: WorldCoord, b: WorldCoord): WorldCoord {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return len > 1e-5 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

export function textToNormalizedStrokes(rawText: string): NormalizedStroke[] {
  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, idx, arr) => l.trim().length > 0 || (arr.length === 1 && idx === 0));

  if (lines.length === 0) return [];

  const letterGap = 0.24;
  const spaceWidth = 0.5;
  const lineHeight = 1.42;
  const laidOutLines: { width: number; strokes: NormalizedStroke[] }[] = [];

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const chars = Array.from(lines[lineIdx]);
    let cursorX = 0;
    const lineStrokes: NormalizedStroke[] = [];

    for (const ch of chars) {
      if (ch === ' ' || ch === '\t') {
        cursorX += spaceWidth;
        continue;
      }
      const vec = lookupVectorGlyph(ch);
      if (vec) {
        for (const st of vec.strokes) {
          if (st.length < 2) continue;
          lineStrokes.push({
            lineIndex: lineIdx,
            points: st.map(([gx, gy]) => ({ x: cursorX + gx, y: lineIdx * lineHeight + gy })),
          });
        }
        cursorX += vec.width + letterGap;
      } else {
        const fallback = rasterizeGlyphToNormalizedStrokes(ch);
        if (fallback) {
          for (const st of fallback.strokes) {
            lineStrokes.push({
              lineIndex: lineIdx,
              points: st.map((p) => ({
                x: cursorX + p.x * fallback.width,
                y: lineIdx * lineHeight + p.y,
              })),
            });
          }
          cursorX += fallback.width + letterGap;
        } else {
          cursorX += 0.65;
        }
      }
    }
    laidOutLines.push({ width: Math.max(0, cursorX - letterGap), strokes: lineStrokes });
  }

  const maxLineW = laidOutLines.reduce((m, l) => Math.max(m, l.width), 0);
  const all: NormalizedStroke[] = [];
  for (const line of laidOutLines) {
    const offsetX = (maxLineW - line.width) * 0.5;
    for (const s of line.strokes) {
      all.push({ ...s, points: s.points.map((p) => ({ x: p.x + offsetX, y: p.y })) });
    }
  }
  return all;
}

export function recommendSpanKmForText(text: string): number {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  let maxVisualWeight = 1;
  for (const l of lines) {
    let w = 0;
    for (const ch of Array.from(l)) {
      w += isCjkChar(ch) ? 2.5 : ch === ' ' ? 0.6 : 1.45;
    }
    if (w > maxVisualWeight) maxVisualWeight = w;
  }
  const raw = Math.max(
    5.5,
    Math.min(MAX_SKYWRITING_SPAN_KM, maxVisualWeight + (Math.max(1, lines.length) - 1) * 2.0)
  );
  return Math.round(raw * 2) / 2;
}

/**
 * Splits polylines at sharp vertices (turn angle > maxCornerDeg) into separate strokes so
 * fixed-wing aircraft lift smoke cleanly at corners instead of looping over sharp vertices.
 * Deduplicates zero-length vertices and avoids shattering strokes into degenerate micro-stubs.
 */
export function splitStrokesAtSharpCorners(
  strokes: readonly NormalizedStroke[],
  maxCornerDeg = 46,
  minStubLen = 0,
  maxOutputStrokes = MAX_SPLIT_OUTPUT_STROKES
): NormalizedStroke[] {
  const minCos = Math.cos((maxCornerDeg * Math.PI) / 180);
  const out: NormalizedStroke[] = [];

  for (const s of strokes) {
    if (out.length >= maxOutputStrokes) break;
    const pts = dedupePolyline(s.points, 1e-5);
    if (pts.length < 2) continue;
    if (pts.length === 2) {
      out.push({ ...s, points: pts });
      continue;
    }

    const segments: WorldCoord[][] = [];
    let current: WorldCoord[] = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = current[current.length - 1];
      const b = pts[i];
      const c = pts[i + 1];
      const ux = b.x - a.x;
      const uy = b.y - a.y;
      const vx = c.x - b.x;
      const vy = c.y - b.y;
      const lu = Math.hypot(ux, uy);
      const lv = Math.hypot(vx, vy);
      current.push(b);

      if (lu > 1e-5 && lv > 1e-5) {
        const cosTheta = (ux * vx + uy * vy) / (lu * lv);
        if (cosTheta < minCos) {
          segments.push(current);
          current = [b];
          if (segments.length >= maxOutputStrokes) break;
        }
      }
    }
    current.push(pts[pts.length - 1]);
    if (current.length >= 2) segments.push(current);

    if (minStubLen <= 0 || segments.length <= 1) {
      for (const seg of segments) {
        if (seg.length >= 2 && out.length < maxOutputStrokes) out.push({ ...s, points: seg });
      }
      continue;
    }

    // Absorb tiny corner stubs (< minStubLen) rather than emitting unflyable micro-strokes
    for (const seg of segments) {
      if (polylineLength(seg) >= minStubLen && out.length < maxOutputStrokes) {
        out.push({ ...s, points: seg });
      }
    }
  }
  return out;
}

function strokeTransitionCost(
  prevEnd: WorldCoord,
  exitDir: WorldCoord,
  start: WorldCoord,
  entryDir: WorldCoord
): number {
  const dx = start.x - prevEnd.x;
  const dy = start.y - prevEnd.y;
  const dist = Math.hypot(dx, dy);
  const alignDot = exitDir.x * entryDir.x + exitDir.y * entryDir.y;
  const headingCost = (1 - alignDot) * 0.5 * 140;

  if (dist <= 1e-3) {
    return headingCost + (1 - alignDot) * 0.5 * 120;
  }
  const tx = dx / dist;
  const ty = dy / dist;
  const depTurn = (1 - (exitDir.x * tx + exitDir.y * ty)) * 0.5 * 85;
  const arrTurn = (1 - (tx * entryDir.x + ty * entryDir.y)) * 0.5 * 85;
  const closePenalty = dist < 16 ? (1 - alignDot) * 0.5 * 120 * (1 - dist / 16) : 0;
  return dist + headingCost + depTurn + arrTurn + closePenalty;
}

/** O(K) spatial-bucketed greedy stroke ordering for large inputs (>250 strokes). */
function optimizeLargeStrokeOrder(strokes: readonly SkywritingStroke[]): SkywritingStroke[] {
  const n = strokes.length;
  const items = strokes.map((s) => ({ ...s, points: [...s.points] }));
  const used = new Uint8Array(n);
  const activePool: number[] = [];
  for (let i = 1; i < n; i++) activePool.push(i);

  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const s of items) {
    const p0 = s.points[0]; const p1 = s.points[s.points.length - 1];
    if (p0.x < minX) minX = p0.x; if (p0.x > maxX) maxX = p0.x;
    if (p0.y < minY) minY = p0.y; if (p0.y > maxY) maxY = p0.y;
    if (p1.x < minX) minX = p1.x; if (p1.x > maxX) maxX = p1.x;
    if (p1.y < minY) minY = p1.y; if (p1.y > maxY) maxY = p1.y;
  }
  const span = Math.max(64, maxX - minX, maxY - minY);
  const cellSize = Math.max(32, span / Math.max(4, Math.sqrt(n)));
  const grid = new Map<number, number[]>();
  const cKey = (cx: number, cy: number) => ((cx + 32768) << 16) ^ (cy + 32768);
  const addCell = (pt: WorldCoord, idx: number) => {
    const k = cKey(Math.floor(pt.x / cellSize), Math.floor(pt.y / cellSize));
    let list = grid.get(k);
    if (!list) { list = []; grid.set(k, list); }
    list.push(idx);
  };
  for (let i = 1; i < n; i++) {
    const pts = items[i].points;
    addCell(pts[0], i);
    addCell(pts[pts.length - 1], i);
  }

  used[0] = 1;
  const ordered: SkywritingStroke[] = [items[0]];
  const candidates: number[] = [];

  while (ordered.length < n) {
    const prevPts = ordered[ordered.length - 1].points;
    const prevEnd = prevPts[prevPts.length - 1];
    const exitDir = unitDir(prevPts[prevPts.length - 2], prevEnd);
    const cx = Math.floor(prevEnd.x / cellSize);
    const cy = Math.floor(prevEnd.y / cellSize);

    candidates.length = 0;
    for (let r = 0; r <= 3 && candidates.length < 36; r++) {
      for (let dy = -r; dy <= r && candidates.length < 36; dy++) {
        for (let dx = -r; dx <= r && candidates.length < 36; dx++) {
          if (r > 0 && Math.abs(dx) < r && Math.abs(dy) < r) continue;
          const bucket = grid.get(cKey(cx + dx, cy + dy));
          if (!bucket) continue;
          for (const idx of bucket) {
            if (!used[idx]) {
              candidates.push(idx);
              if (candidates.length >= 36) break;
            }
          }
        }
      }
    }

    if (candidates.length === 0) {
      // Compact stale entries and sample up to 36 remaining strokes
      let write = 0;
      for (let i = 0; i < activePool.length; i++) {
        if (!used[activePool[i]]) activePool[write++] = activePool[i];
      }
      activePool.length = write;
      const stride = Math.max(1, Math.floor(activePool.length / 36));
      for (let i = 0; i < activePool.length && candidates.length < 36; i += stride) {
        candidates.push(activePool[i]);
      }
    }

    let bestIdx = candidates[0];
    let bestCost = Infinity;
    let reverseBest = false;
    for (const idx of candidates) {
      const pts = items[idx].points;
      const fwdCost = strokeTransitionCost(prevEnd, exitDir, pts[0], unitDir(pts[0], pts[1]));
      if (fwdCost < bestCost) { bestCost = fwdCost; bestIdx = idx; reverseBest = false; }
      const last = pts[pts.length - 1];
      const revCost = strokeTransitionCost(prevEnd, exitDir, last, unitDir(last, pts[pts.length - 2]));
      if (revCost < bestCost) { bestCost = revCost; bestIdx = idx; reverseBest = true; }
    }

    used[bestIdx] = 1;
    const picked = items[bestIdx];
    if (reverseBest) picked.points.reverse();
    ordered.push(picked);
  }
  return ordered;
}

/**
 * Heading-aware greedy stroke ordering: balances Euclidean transit distance with
 * exit-to-entry heading alignment and departure/arrival turn penalties so sharp
 * corner splits at `dist = 0` do not force repeated 180° in-place reversal loops.
 */
export function optimizeStrokeOrder(strokes: readonly SkywritingStroke[]): SkywritingStroke[] {
  if (strokes.length <= 1) return strokes.map((s) => ({ ...s, points: [...s.points] }));
  if (strokes.length > 250) return optimizeLargeStrokeOrder(strokes);

  const remaining = strokes.map((s) => ({ ...s, points: [...s.points] }));
  const ordered: SkywritingStroke[] = [remaining.shift()!];

  while (remaining.length > 0) {
    const prevPts = ordered[ordered.length - 1].points;
    const prevEnd = prevPts[prevPts.length - 1];
    const exitDir = unitDir(prevPts[prevPts.length - 2], prevEnd);
    let bestIdx = 0;
    let bestCost = Infinity;
    let reverseBest = false;

    for (let i = 0; i < remaining.length; i++) {
      const pts = remaining[i].points;
      const fwdDir = unitDir(pts[0], pts[1]);
      const fwdCost = strokeTransitionCost(prevEnd, exitDir, pts[0], fwdDir);
      if (fwdCost < bestCost) {
        bestCost = fwdCost;
        bestIdx = i;
        reverseBest = false;
      }

      const last = pts[pts.length - 1];
      const revDir = unitDir(last, pts[pts.length - 2]);
      const revCost = strokeTransitionCost(prevEnd, exitDir, last, revDir);
      if (revCost < bestCost) {
        bestCost = revCost;
        bestIdx = i;
        reverseBest = true;
      }
    }

    const picked = remaining.splice(bestIdx, 1)[0];
    if (reverseBest) picked.points.reverse();
    ordered.push(picked);
  }
  return ordered;
}

export function computeSkywritingBounds(
  strokes: readonly SkywritingStroke[],
  fallbackCenter: WorldCoord = MAP_CONSTANTS.START_COORD
): SkywritingBounds {
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) {
    return {
      minX: fallbackCenter.x - 160, maxX: fallbackCenter.x + 160,
      minY: fallbackCenter.y - 100, maxY: fallbackCenter.y + 100,
      centerX: fallbackCenter.x, centerY: fallbackCenter.y, width: 320, height: 200,
    };
  }
  return {
    minX, maxX, minY, maxY,
    centerX: (minX + maxX) * 0.5, centerY: (minY + maxY) * 0.5,
    width: Math.max(80, maxX - minX), height: Math.max(80, maxY - minY),
  };
}

export interface ProjectStrokesOptions {
  centerCoord: WorldCoord;
  spanKm: number;
  colorMode: SkywritingColorMode;
  primaryColor: string;
  primaryGlowColor?: string;
  brushWidth: number;
  optimizeOrder?: boolean;
}

export function projectNormalizedStrokes(
  normalized: readonly NormalizedStroke[],
  opts: ProjectStrokesOptions
): { strokes: SkywritingStroke[]; bounds: SkywritingBounds } {
  // Compute source bounding box from cleaned input before corner splitting
  const cleanedInput: NormalizedStroke[] = [];
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  for (const s of normalized) {
    const pts = dedupePolyline(s.points, 1e-5);
    if (pts.length < 2) continue;
    cleanedInput.push({ ...s, points: pts });
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (cleanedInput.length === 0 || !Number.isFinite(minX)) {
    return { strokes: [], bounds: computeSkywritingBounds([], opts.centerCoord) };
  }

  const rawW = Math.max(1e-3, maxX - minX);
  const rawH = Math.max(1e-3, maxY - minY);
  const targetSpanPx = Math.max(160, Math.min(MAX_SKYWRITING_SPAN_KM * PX_PER_KM, opts.spanKm * PX_PER_KM));
  const scale = targetSpanPx / Math.max(rawW, rawH);

  // Split at sharp corners while filtering corner micro-stubs smaller than MIN_PROJECTED_STROKE_PX
  const minNormStub = MIN_PROJECTED_STROKE_PX / Math.max(1e-4, scale);
  let valid = splitStrokesAtSharpCorners(cleanedInput, 46, minNormStub);
  if (valid.length === 0) valid = splitStrokesAtSharpCorners(cleanedInput, 46, 0);
  if (valid.length > MAX_PROJECTED_STROKES) {
    valid = valid
      .map((s) => ({ s, len: polylineLength(s.points) }))
      .sort((a, b) => b.len - a.len)
      .slice(0, MAX_PROJECTED_STROKES)
      .map((x) => x.s);
  }

  const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  const margin = SKYWRITING_WORLD_MARGIN_PX;
  const halfW = (rawW * scale) * 0.5;
  const halfH = (rawH * scale) * 0.5;
  const minCx = Math.min((full.minX + full.maxX) * 0.5, full.minX + margin + halfW);
  const maxCx = Math.max((full.minX + full.maxX) * 0.5, full.maxX - margin - halfW);
  const minCy = Math.min((full.minY + full.maxY) * 0.5, full.minY + margin + halfH);
  const maxCy = Math.max((full.minY + full.maxY) * 0.5, full.maxY - margin - halfH);
  const clampedCx = Math.max(minCx, Math.min(maxCx, opts.centerCoord.x));
  const clampedCy = Math.max(minCy, Math.min(maxCy, opts.centerCoord.y));
  const srcCx = (minX + maxX) * 0.5;
  const srcCy = (minY + maxY) * 0.5;

  const mappedList: { pts: WorldCoord[]; len: number; color: string; glowColor: string; lineIndex?: number }[] = [];
  let totalMappedLen = 0;
  for (let idx = 0; idx < valid.length; idx++) {
    const s = valid[idx];
    let color = opts.primaryColor;
    let glowColor = resolveGlow(opts.primaryColor, opts.primaryGlowColor);

    if (opts.colorMode === 'source_colors' && s.color) {
      color = s.color;
      glowColor = resolveGlow(s.color, s.glowColor);
    } else if (opts.colorMode === 'per_line') {
      const pal = SKY_PAINT_PALETTE[(s.lineIndex ?? idx) % SKY_PAINT_PALETTE.length];
      color = pal.color; glowColor = pal.glowColor;
    } else if (opts.colorMode === 'per_stroke') {
      const pal = SKY_PAINT_PALETTE[idx % SKY_PAINT_PALETTE.length];
      color = pal.color; glowColor = pal.glowColor;
    }

    const mapped = dedupePolyline(
      s.points.map((p) => ({
        x: clampedCx + (p.x - srcCx) * scale,
        y: clampedCy + (p.y - srcCy) * scale,
      })),
      1e-3
    );
    if (mapped.length < 2) continue;
    const len = polylineLength(mapped);
    if (len < MIN_PROJECTED_STROKE_PX && valid.length > 1) continue;
    totalMappedLen += len;
    mappedList.push({ pts: mapped, len, color, glowColor, lineIndex: s.lineIndex });
  }

  const baseStep = Math.max(18, Math.min(48, targetSpanPx * 0.05));
  const budgetDenom = Math.max(64, MAX_PROJECTED_POINTS - mappedList.length * 4);
  const resampleStep = Math.max(baseStep, totalMappedLen / budgetDenom);

  const projected: SkywritingStroke[] = [];
  for (const item of mappedList) {
    const resampled = resamplePolyline(item.pts, resampleStep);
    if (resampled.length < 2 || polylineLength(resampled) < MIN_PROJECTED_STROKE_PX) continue;
    projected.push({ points: resampled, color: item.color, glowColor: item.glowColor, width: opts.brushWidth, lineIndex: item.lineIndex });
  }

  const finalStrokes = opts.optimizeOrder !== false ? optimizeStrokeOrder(projected) : projected;
  return {
    strokes: finalStrokes,
    bounds: computeSkywritingBounds(finalStrokes, { x: clampedCx, y: clampedCy }),
  };
}

/**
 * Computes physics-accurate steady-state turn radius (coarse px) for any of the 8 aircraft
 * at any altitude tier using the shared flight kinematics model in `physics.ts`.
 */
export function estimateSteadyStateTurnRadiusPx(
  aircraftId: AircraftId,
  altitude: SkywritingAltitudePreset
): number {
  return estimateEffectiveTurnRadiusPx(aircraftId, altitude);
}

export function evaluateTurnRadiusSafety(
  strokes: readonly SkywritingStroke[],
  aircraftId: AircraftId,
  altitude: SkywritingAltitudePreset,
  currentSpanKm: number
): TurnRadiusAssessment {
  const turnRadiusPx = estimateSteadyStateTurnRadiusPx(aircraftId, altitude);
  const turnRadiusMeters = Math.round(turnRadiusPx * MAP_CONSTANTS.METERS_PER_COARSE_PX);

  let minFeatureRadiusPx = Infinity;
  let tightCornersCount = 0;

  for (const s of strokes) {
    const pts = s.points;
    for (let i = 1; i < pts.length - 1; i++) {
      const a = pts[i - 1]; const b = pts[i]; const c = pts[i + 1];
      const ab = Math.hypot(b.x - a.x, b.y - a.y);
      const bc = Math.hypot(c.x - b.x, c.y - b.y);
      const ac = Math.hypot(c.x - a.x, c.y - a.y);
      if (ab < 1e-3 || bc < 1e-3) continue;
      const cross = Math.abs((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
      if (cross < 1e-3) continue;
      const radius = (ab * bc * ac) / (2 * cross);
      if (radius < minFeatureRadiusPx) minFeatureRadiusPx = radius;
      if (radius < turnRadiusPx * 1.2) tightCornersCount++;
    }
  }

  if (!Number.isFinite(minFeatureRadiusPx)) minFeatureRadiusPx = turnRadiusPx * 4;
  const warning = minFeatureRadiusPx < turnRadiusPx * 1.2;
  const ratio = warning ? (turnRadiusPx * 1.28) / Math.max(4, minFeatureRadiusPx) : 1;
  const recommendedSpanKm = Math.min(
    MAX_SKYWRITING_SPAN_KM,
    Math.max(currentSpanKm, Math.ceil(currentSpanKm * ratio * 2) / 2)
  );

  return {
    turnRadiusPx: Math.round(turnRadiusPx * 10) / 10,
    turnRadiusMeters,
    minFeatureRadiusPx: Math.round(minFeatureRadiusPx * 10) / 10,
    tightCornersCount,
    warning,
    recommendedSpanKm,
  };
}
