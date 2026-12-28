/**
 * Geometric-fidelity, pen-discipline, arc-length, and path-layout evaluators
 * for the Skywriting end-to-end physics/autopilot fuzz suite.
 */

import {
  MAP_CONSTANTS,
  type NormalizedStroke,
  type PaintStroke,
  type SkywritingStroke,
  type WorldCoord,
} from '../types';

export type FuzzFailureCategory =
  | 'incomplete_or_timeout'
  | 'non_finite'
  | 'stray_pen'
  | 'stroke_count_mismatch'
  | 'degenerate_or_teleport_stroke'
  | 'hairball_or_arc_length'
  | 'geometric_deviation'
  | 'entry_exit_overshoot'
  | 'path_layout'
  | 'speed_inconsistency';

export interface FuzzFailure {
  category: FuzzFailureCategory;
  detail: string;
}

export interface SimulationTelemetry {
  completed: boolean;
  simSteps: number;
  maxSteps: number;
  totalSimSec: number;
  maxStrokeSec: number;
  strayPenTicks: number;
  penDownEntries: number;
  nonFiniteErrors: string[];
  /** Painted strokes paired with planned stroke index at the tick they started. */
  paintedStrokeOwners: number[];
  /** Entry heading error (degrees) at each pen-down event vs planned stroke start direction. */
  entryHeadingErrorsDeg: number[];
}

export interface DrawingQualityThresholds {
  /** Max allowed bidirectional Chamfer distance (px). */
  maxChamferPx: number;
  /** Max allowed 95th-percentile deviation (px) in either direction. */
  maxP95Px: number;
  /** Max allowed worst-case point-to-polyline deviation (px). */
  maxDeviationPx: number;
  /** Max allowed entry/exit endpoint alignment error (px). */
  maxEndpointErrorPx: number;
  /** Min/max global painted-to-planned arc-length ratio. */
  minLengthRatio: number;
  maxLengthRatio: number;
  /** Max allowed single-stroke painted-to-planned arc-length ratio (hairball detector). */
  maxPerStrokeLengthRatio: number;
  /** Max allowed segment jump inside a single painted stroke (px). */
  maxInternalJumpPx: number;
}

export interface DrawingQualityReport {
  plannedStrokeCount: number;
  paintedStrokeCount: number;
  plannedLen: number;
  paintedLen: number;
  totalLengthRatio: number;
  maxPerStrokeLengthRatio: number;
  minPerStrokeLengthRatio: number;
  plannedToPaintedMean: number;
  plannedToPaintedP95: number;
  plannedToPaintedMax: number;
  paintedToPlannedMean: number;
  paintedToPlannedP95: number;
  paintedToPlannedMax: number;
  bidirectionalChamfer: number;
  maxEntryErrorPx: number;
  maxExitErrorPx: number;
  maxEntryHeadingErrDeg: number;
  maxInternalJumpPx: number;
  emptyPaintedStrokes: number;
  failures: FuzzFailure[];
}

export function polylineLength(pts: readonly { x: number; y: number }[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

export function resampleDense(
  pts: readonly { x: number; y: number }[],
  stepPx = 6
): WorldCoord[] {
  if (pts.length === 0) return [];
  if (pts.length === 1) return [{ x: pts[0].x, y: pts[0].y }];
  const out: WorldCoord[] = [{ x: pts[0].x, y: pts[0].y }];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d <= 1e-6) continue;
    const steps = Math.max(1, Math.ceil(d / stepPx));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

function pointToSegDistSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) return (px - ax) ** 2 + (py - ay) ** 2;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

export function pointToPolylinesDist(
  p: WorldCoord,
  polylines: readonly (readonly { x: number; y: number }[])[]
): number {
  let bestSq = Infinity;
  for (const pts of polylines) {
    if (pts.length === 0) continue;
    if (pts.length === 1) {
      const dSq = (p.x - pts[0].x) ** 2 + (p.y - pts[0].y) ** 2;
      if (dSq < bestSq) bestSq = dSq;
      continue;
    }
    for (let i = 1; i < pts.length; i++) {
      const dSq = pointToSegDistSq(p.x, p.y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
      if (dSq < bestSq) bestSq = dSq;
    }
  }
  return Math.sqrt(bestSq);
}

function computeDistanceStats(
  fromPolylines: readonly (readonly { x: number; y: number }[])[],
  toPolylines: readonly (readonly { x: number; y: number }[])[],
  sampleStepPx = 6
): { mean: number; p95: number; max: number } {
  const samples: WorldCoord[] = [];
  for (const pl of fromPolylines) {
    for (const p of resampleDense(pl, sampleStepPx)) samples.push(p);
  }
  if (samples.length === 0) return { mean: 0, p95: 0, max: 0 };
  if (toPolylines.length === 0) return { mean: Infinity, p95: Infinity, max: Infinity };

  const dists: number[] = new Array(samples.length);
  let sum = 0;
  let max = 0;
  for (let i = 0; i < samples.length; i++) {
    const d = pointToPolylinesDist(samples[i], toPolylines);
    dists[i] = d;
    sum += d;
    if (d > max) max = d;
  }
  dists.sort((a, b) => a - b);
  const p95 = dists[Math.min(dists.length - 1, Math.floor(dists.length * 0.95))];
  return { mean: sum / samples.length, p95, max };
}

export function computePolylineSetChamfer(
  a: readonly (readonly { x: number; y: number }[])[],
  b: readonly (readonly { x: number; y: number }[])[],
  sampleStepPx = 8
): { chamfer: number; maxDist: number } {
  if (a.length === 0 && b.length === 0) return { chamfer: 0, maxDist: 0 };
  if (a.length === 0 || b.length === 0) return { chamfer: Infinity, maxDist: Infinity };
  const ab = computeDistanceStats(a, b, sampleStepPx);
  const ba = computeDistanceStats(b, a, sampleStepPx);
  return {
    chamfer: (ab.mean + ba.mean) * 0.5,
    maxDist: Math.max(ab.max, ba.max),
  };
}

/**
 * Derives physically grounded geometric tolerances relative to canvas span and aircraft turning radius.
 * Generous enough for genuine fixed-wing kinematics, tight enough to fail chaotic/messy drawings.
 */
export function buildQualityThresholds(
  spanPx: number,
  turnRadiusPx: number
): DrawingQualityThresholds {
  const scaleRef = Math.max(spanPx * 0.03, turnRadiusPx * 0.55);
  return {
    maxChamferPx: Math.max(12, Math.min(34, scaleRef * 0.85)),
    maxP95Px: Math.max(22, Math.min(62, scaleRef * 1.65)),
    maxDeviationPx: Math.max(36, Math.min(96, scaleRef * 2.5)),
    maxEndpointErrorPx: Math.max(28, Math.min(72, Math.max(spanPx * 0.05, turnRadiusPx * 1.2))),
    minLengthRatio: 0.78,
    maxLengthRatio: 1.28,
    maxPerStrokeLengthRatio: 1.55,
    maxInternalJumpPx: 85,
  };
}

export function evaluateDrawingQuality(
  planned: readonly SkywritingStroke[],
  paintedRaw: readonly PaintStroke[],
  telemetry: SimulationTelemetry,
  thresholds: DrawingQualityThresholds
): DrawingQualityReport {
  const failures: FuzzFailure[] = [];

  if (telemetry.nonFiniteErrors.length > 0) {
    failures.push({
      category: 'non_finite',
      detail: telemetry.nonFiniteErrors.slice(0, 3).join('; '),
    });
  }
  if (!telemetry.completed) {
    failures.push({
      category: 'incomplete_or_timeout',
      detail: `did not complete within ${telemetry.maxSteps} steps (${telemetry.totalSimSec.toFixed(1)}s, maxStroke=${telemetry.maxStrokeSec.toFixed(1)}s)`,
    });
  }
  if (telemetry.strayPenTicks > 0) {
    failures.push({
      category: 'stray_pen',
      detail: `pen remained down during non-draw phase for ${telemetry.strayPenTicks} ticks`,
    });
  }

  let emptyPaintedStrokes = 0;
  let maxInternalJumpPx = 0;
  const paintedValid: PaintStroke[] = [];
  for (const s of paintedRaw) {
    if (s.points.length < 2) {
      emptyPaintedStrokes++;
      continue;
    }
    paintedValid.push(s);
    for (let i = 1; i < s.points.length; i++) {
      const jump = Math.hypot(s.points[i].x - s.points[i - 1].x, s.points[i].y - s.points[i - 1].y);
      if (jump > maxInternalJumpPx) maxInternalJumpPx = jump;
    }
  }

  if (emptyPaintedStrokes > 0) {
    failures.push({
      category: 'degenerate_or_teleport_stroke',
      detail: `${emptyPaintedStrokes} empty/1-point painted stroke(s)`,
    });
  }
  if (maxInternalJumpPx > thresholds.maxInternalJumpPx) {
    failures.push({
      category: 'degenerate_or_teleport_stroke',
      detail: `internal stroke jump ${maxInternalJumpPx.toFixed(1)}px > ${thresholds.maxInternalJumpPx}px`,
    });
  }

  const plannedPolys = planned.map((s) => s.points);
  const paintedPolys = paintedValid.map((s) => s.points);
  const plannedLen = plannedPolys.reduce((acc, p) => acc + polylineLength(p), 0);
  const paintedLen = paintedPolys.reduce((acc, p) => acc + polylineLength(p), 0);
  const totalLengthRatio = plannedLen > 1e-3 ? paintedLen / plannedLen : 0;

  // Stroke count correspondence: must not drop strokes (e.g. closed loops or short dots) or split wildly
  if (planned.length > 0) {
    const missing = Math.max(0, planned.length - paintedValid.length);
    const extra = Math.max(0, paintedValid.length - planned.length);
    const allowedExtra = Math.max(1, Math.floor(planned.length * 0.15));
    if (missing > 0 || extra > allowedExtra) {
      failures.push({
        category: 'stroke_count_mismatch',
        detail: `planned=${planned.length} strokes, painted=${paintedValid.length} (missing=${missing}, extra=${extra})`,
      });
    }
  }

  // Per-stroke arc-length ratio & entry/exit alignment using owner mapping when available
  let maxPerStrokeLengthRatio = 0;
  let minPerStrokeLengthRatio = Infinity;
  let maxEntryErrorPx = 0;
  let maxExitErrorPx = 0;

  const groupedByOwner = new Map<number, PaintStroke[]>();
  for (let i = 0; i < paintedRaw.length; i++) {
    const st = paintedRaw[i];
    if (st.points.length < 2) continue;
    const owner = telemetry.paintedStrokeOwners[i] ?? i;
    const bucket = groupedByOwner.get(owner);
    if (bucket) bucket.push(st);
    else groupedByOwner.set(owner, [st]);
  }

  for (let idx = 0; idx < planned.length; idx++) {
    const pPts = planned[idx].points;
    const pLen = Math.max(1, polylineLength(pPts));
    const owned = groupedByOwner.get(idx) ?? [];
    const ownedLen = owned.reduce((acc, s) => acc + polylineLength(s.points), 0);
    const ratio = ownedLen / pLen;
    if (ratio > maxPerStrokeLengthRatio) maxPerStrokeLengthRatio = ratio;
    if (ratio < minPerStrokeLengthRatio) minPerStrokeLengthRatio = ratio;

    if (owned.length > 0) {
      const firstPt = owned[0].points[0];
      const lastStroke = owned[owned.length - 1];
      const lastPt = lastStroke.points[lastStroke.points.length - 1];
      const entryErr = Math.hypot(firstPt.x - pPts[0].x, firstPt.y - pPts[0].y);
      const exitErr = Math.hypot(
        lastPt.x - pPts[pPts.length - 1].x,
        lastPt.y - pPts[pPts.length - 1].y
      );
      if (entryErr > maxEntryErrorPx) maxEntryErrorPx = entryErr;
      if (exitErr > maxExitErrorPx) maxExitErrorPx = exitErr;
    } else {
      // Unpainted stroke has worst-case missing error equal to its own length
      maxEntryErrorPx = Math.max(maxEntryErrorPx, pLen);
      maxExitErrorPx = Math.max(maxExitErrorPx, pLen);
    }
  }
  if (!Number.isFinite(minPerStrokeLengthRatio)) minPerStrokeLengthRatio = 0;

  if (planned.length > 0) {
    if (totalLengthRatio < thresholds.minLengthRatio || totalLengthRatio > thresholds.maxLengthRatio) {
      failures.push({
        category: 'hairball_or_arc_length',
        detail: `total arc-length ratio ${totalLengthRatio.toFixed(2)} outside [${thresholds.minLengthRatio}, ${thresholds.maxLengthRatio}] (planned=${plannedLen.toFixed(0)}px, painted=${paintedLen.toFixed(0)}px)`,
      });
    } else if (maxPerStrokeLengthRatio > thresholds.maxPerStrokeLengthRatio) {
      failures.push({
        category: 'hairball_or_arc_length',
        detail: `per-stroke arc-length ratio ${maxPerStrokeLengthRatio.toFixed(2)} > ${thresholds.maxPerStrokeLengthRatio} (circling/hairball on stroke)`,
      });
    } else if (minPerStrokeLengthRatio < 0.72) {
      failures.push({
        category: 'hairball_or_arc_length',
        detail: `truncated stroke: min per-stroke arc-length ratio ${minPerStrokeLengthRatio.toFixed(2)} < 0.72`,
      });
    }
  }

  const p2a = computeDistanceStats(plannedPolys, paintedPolys, 6);
  const a2p = computeDistanceStats(paintedPolys, plannedPolys, 6);
  const bidirectionalChamfer = (p2a.mean + a2p.mean) * 0.5;

  if (
    planned.length > 0 &&
    (bidirectionalChamfer > thresholds.maxChamferPx ||
      p2a.p95 > thresholds.maxP95Px ||
      a2p.p95 > thresholds.maxP95Px ||
      p2a.max > thresholds.maxDeviationPx ||
      a2p.max > thresholds.maxDeviationPx)
  ) {
    failures.push({
      category: 'geometric_deviation',
      detail: `chamfer=${bidirectionalChamfer.toFixed(1)}px (lim ${thresholds.maxChamferPx.toFixed(0)}), p2a[p95=${p2a.p95.toFixed(1)},max=${p2a.max.toFixed(1)}], a2p[p95=${a2p.p95.toFixed(1)},max=${a2p.max.toFixed(1)}]`,
    });
  }

  const maxEntryHeadingErrDeg = telemetry.entryHeadingErrorsDeg.reduce(
    (m, v) => Math.max(m, v),
    0
  );

  if (
    planned.length > 0 &&
    (maxEntryErrorPx > thresholds.maxEndpointErrorPx ||
      maxExitErrorPx > thresholds.maxEndpointErrorPx ||
      maxEntryHeadingErrDeg > 25)
  ) {
    failures.push({
      category: 'entry_exit_overshoot',
      detail: `entryErr=${maxEntryErrorPx.toFixed(1)}px, exitErr=${maxExitErrorPx.toFixed(1)}px (lim ${thresholds.maxEndpointErrorPx.toFixed(0)}px), entryHeadingErr=${maxEntryHeadingErrDeg.toFixed(1)}deg`,
    });
  }

  return {
    plannedStrokeCount: planned.length,
    paintedStrokeCount: paintedValid.length,
    plannedLen,
    paintedLen,
    totalLengthRatio,
    maxPerStrokeLengthRatio,
    minPerStrokeLengthRatio,
    plannedToPaintedMean: p2a.mean,
    plannedToPaintedP95: p2a.p95,
    plannedToPaintedMax: p2a.max,
    paintedToPlannedMean: a2p.mean,
    paintedToPlannedP95: a2p.p95,
    paintedToPlannedMax: a2p.max,
    bidirectionalChamfer,
    maxEntryErrorPx,
    maxExitErrorPx,
    maxEntryHeadingErrDeg,
    maxInternalJumpPx,
    emptyPaintedStrokes,
    failures,
  };
}

/** Checks path projection invariants: world bounds, finiteness, aspect preservation, non-degenerate strokes. */
export function evaluatePathLayoutQuality(
  normalized: readonly NormalizedStroke[],
  projected: readonly SkywritingStroke[]
): FuzzFailure[] {
  const failures: FuzzFailure[] = [];
  const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;

  let normMinX = Infinity; let normMaxX = -Infinity;
  let normMinY = Infinity; let normMaxY = -Infinity;
  let hasValidInput = false;

  for (const s of normalized) {
    if (s.points.length < 2) continue;
    let len = 0;
    for (let i = 1; i < s.points.length; i++) {
      len += Math.hypot(s.points[i].x - s.points[i - 1].x, s.points[i].y - s.points[i - 1].y);
    }
    if (len > 1e-4) hasValidInput = true;
    for (const p of s.points) {
      if (p.x < normMinX) normMinX = p.x;
      if (p.x > normMaxX) normMaxX = p.x;
      if (p.y < normMinY) normMinY = p.y;
      if (p.y > normMaxY) normMaxY = p.y;
    }
  }

  if (hasValidInput && projected.length === 0) {
    failures.push({ category: 'path_layout', detail: 'non-empty input produced 0 projected strokes' });
    return failures;
  }

  let projMinX = Infinity; let projMaxX = -Infinity;
  let projMinY = Infinity; let projMaxY = -Infinity;

  for (let i = 0; i < projected.length; i++) {
    const pts = projected[i].points;
    if (pts.length < 2) {
      failures.push({ category: 'path_layout', detail: `projected stroke[${i}] has < 2 points (${pts.length})` });
      continue;
    }
    const startSeg = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    if (!Number.isFinite(startSeg) || startSeg < 1e-4) {
      failures.push({ category: 'path_layout', detail: `projected stroke[${i}] has degenerate start segment (${startSeg})` });
    }
    let totalSegLen = 0;
    for (let j = 1; j < pts.length; j++) {
      const seg = Math.hypot(pts[j].x - pts[j - 1].x, pts[j].y - pts[j - 1].y);
      totalSegLen += seg;
      if (seg < 1e-4) {
        failures.push({ category: 'path_layout', detail: `projected stroke[${i}] has duplicate vertex at index ${j}` });
        break;
      }
    }
    if (totalSegLen < 5) {
      failures.push({ category: 'path_layout', detail: `projected stroke[${i}] is micro-stub (${totalSegLen.toFixed(1)}px < 5px)` });
    }
    for (const p of pts) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) {
        failures.push({ category: 'path_layout', detail: `projected stroke[${i}] has non-finite coord` });
        break;
      }
      if (p.x < full.minX || p.x > full.maxX || p.y < full.minY || p.y > full.maxY) {
        failures.push({
          category: 'path_layout',
          detail: `projected point (${p.x.toFixed(0)},${p.y.toFixed(0)}) outside FULL_WORLD_BOUNDS`,
        });
        break;
      }
      if (p.x < projMinX) projMinX = p.x;
      if (p.x > projMaxX) projMaxX = p.x;
      if (p.y < projMinY) projMinY = p.y;
      if (p.y > projMaxY) projMaxY = p.y;
    }
  }

  const normW = normMaxX - normMinX;
  const normH = normMaxY - normMinY;
  const projW = projMaxX - projMinX;
  const projH = projMaxY - projMinY;
  if (normW > 0.05 && normH > 0.05 && projW > 1 && projH > 1) {
    const normAspect = normW / normH;
    const projAspect = projW / projH;
    const ratio = normAspect / projAspect;
    if (ratio < 0.85 || ratio > 1.18) {
      failures.push({
        category: 'path_layout',
        detail: `aspect distortion: norm=${normAspect.toFixed(2)} vs proj=${projAspect.toFixed(2)}`,
      });
    }
  }

  return failures;
}
