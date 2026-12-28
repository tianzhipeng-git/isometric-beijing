/**
 * Pure aerospace guidance & geometry helpers for `SkywritingAutopilot`:
 * - Compiled stroke arc-length lookup, smooth tangent & local curvature estimation
 * - Anti-loop-jump monotonic local arc-length projection
 * - Ray-box clamped tangent lead-in computation
 * - Exact 2D Dubins CSC (`LSL`, `RSR`, `LSR`, `RSL`) boundary-aware approach planning
 * - Curvature-feedforward + Stanley cross-track + critically damped yaw-rate control
 */

import {
  MAP_CONSTANTS,
  type SkywritingStroke,
  type WorldCoord,
} from '../types';
import { normalizeAngle } from './flightZones';
import { estimateFlightKinematics, type FlightState } from './physics';

export interface CompiledStroke {
  raw: SkywritingStroke;
  points: readonly WorldCoord[];
  cumLen: readonly number[];
  totalLen: number;
  startDir: WorldCoord;
  endDir: WorldCoord;
  startHeading: number;
  endHeading: number;
  isClosed: boolean;
}

export interface FlightTurnMetrics {
  speed: number;
  maxTurnRate: number;
  turnRadiusPx: number;
}

export interface DubinsPlan {
  s1: -1 | 1;
  s2: -1 | 1;
  radius: number;
  c1: WorldCoord;
  c2: WorldCoord;
  t1: WorldCoord;
  startHeading: number;
  tangentHeading: number;
  goalHeading: number;
  goalPos: WorldCoord;
  len1: number;
  len2: number;
  len3: number;
  totalLen: number;
}

export interface PathSample {
  point: WorldCoord;
  heading: number;
  curvature: number;
}

const TWO_PI = Math.PI * 2;
const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

function mod2Pi(a: number): number {
  const m = a % TWO_PI;
  return m < 0 ? m + TWO_PI : m;
}

export function unitDir(a: WorldCoord, b: WorldCoord): WorldCoord {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  return len > 1e-5 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

export function compileStroke(s: SkywritingStroke): CompiledStroke {
  const deduped: WorldCoord[] = [s.points[0]];
  for (let i = 1; i < s.points.length; i++) {
    const p = s.points[i];
    const prev = deduped[deduped.length - 1];
    if (Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-4) {
      deduped.push(p);
    }
  }
  if (deduped.length < 2) {
    deduped.push(s.points[s.points.length - 1]);
  }

  const cumLen: number[] = [0];
  let total = 0;
  for (let i = 1; i < deduped.length; i++) {
    total += Math.hypot(deduped[i].x - deduped[i - 1].x, deduped[i].y - deduped[i - 1].y);
    cumLen.push(total);
  }

  const startDir = unitDir(deduped[0], deduped[1]);
  const endDir = unitDir(deduped[deduped.length - 2], deduped[deduped.length - 1]);
  const endGap = Math.hypot(
    deduped[deduped.length - 1].x - deduped[0].x,
    deduped[deduped.length - 1].y - deduped[0].y
  );

  return {
    raw: s,
    points: deduped,
    cumLen,
    totalLen: Math.max(1, total),
    startDir,
    endDir,
    startHeading: Math.atan2(startDir.y, startDir.x),
    endHeading: Math.atan2(endDir.y, endDir.x),
    isClosed: endGap <= Math.max(14, total * 0.08),
  };
}

export function sampleAtArcLength(cs: CompiledStroke, s: number): WorldCoord {
  if (s <= 0) {
    const first = cs.points[0];
    return { x: first.x + cs.startDir.x * s, y: first.y + cs.startDir.y * s };
  }
  if (s >= cs.totalLen) {
    const extra = s - cs.totalLen;
    const last = cs.points[cs.points.length - 1];
    return { x: last.x + cs.endDir.x * extra, y: last.y + cs.endDir.y * extra };
  }
  const cum = cs.cumLen;
  let lo = 0;
  let hi = cum.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= s) lo = mid;
    else hi = mid;
  }
  const segLen = Math.max(1e-5, cum[lo + 1] - cum[lo]);
  const t = clamp((s - cum[lo]) / segLen, 0, 1);
  const a = cs.points[lo];
  const b = cs.points[lo + 1];
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function sampleTangentHeading(cs: CompiledStroke, s: number, halfWindow: number): number {
  const hw = Math.max(1.5, halfWindow);
  const a = sampleAtArcLength(cs, s - hw);
  const b = sampleAtArcLength(cs, s + hw);
  const dir = unitDir(a, b);
  return Math.atan2(dir.y, dir.x);
}

export function sampleStrokeCurvature(cs: CompiledStroke, s: number, span: number): number {
  const ds = Math.max(4, span);
  const hw = Math.max(2, ds * 0.45);
  const h0 = sampleTangentHeading(cs, s, hw);
  const h1 = sampleTangentHeading(cs, s + ds, hw);
  return normalizeAngle(h1 - h0) / ds;
}

/**
 * Samples peak absolute curvature over `[startS, startS + lookAheadPx]` to drive
 * aerobatic `precisionSpeedScale` throttle modulation before & during tight curves.
 */
export function sampleUpcomingPeakCurvature(
  cs: CompiledStroke,
  startS: number,
  lookAheadPx: number,
  curvSpan: number
): number {
  const samples = 4;
  let maxAbsK = 0;
  for (let i = 0; i <= samples; i++) {
    const s = startS + (lookAheadPx * i) / samples;
    if (s > cs.totalLen) break;
    const k = Math.abs(sampleStrokeCurvature(cs, s, curvSpan));
    if (k > maxAbsK) maxAbsK = k;
  }
  return maxAbsK;
}

/**
 * Computes optimal precision throttle scale in `[0.45, 1.0]` so the aircraft can carve
 * upcoming curvature `peakAbsCurvature` within ~80% of its physical `maxTurnRate`.
 */
export function computeCurvatureSpeedScale(
  peakAbsCurvature: number,
  fullCruiseSpeed: number,
  maxTurnRate: number
): number {
  if (peakAbsCurvature <= 1e-4) return 1.0;
  const idealSpeed = (0.8 * maxTurnRate) / peakAbsCurvature;
  return clamp(idealSpeed / Math.max(25, fullCruiseSpeed), 0.45, 1.0);
}

/**
 * Projects `(x, y)` onto `[curS, curS + maxAhead]` while rejecting anti-parallel segments
 * so self-approaching curves (`8, S, 3, 6, 9, O, ♥`) never teleport `drawArcS` across lobes.
 */
export function projectOntoStrokeLocal(
  cs: CompiledStroke,
  x: number,
  y: number,
  flightHeading: number,
  curS: number,
  maxAhead: number
): { arcS: number; point: WorldCoord; distSq: number } {
  const minS = clamp(curS, 0, cs.totalLen);
  const maxS = clamp(curS + Math.max(4, maxAhead), minS, cs.totalLen);
  const pts = cs.points;
  const cum = cs.cumLen;
  const hx = Math.cos(flightHeading);
  const hy = Math.sin(flightHeading);

  let bestS = minS;
  let bestPt = sampleAtArcLength(cs, minS);
  let bestDistSq = (x - bestPt.x) ** 2 + (y - bestPt.y) ** 2;

  for (let i = 0; i < pts.length - 1; i++) {
    const s0 = cum[i];
    const s1 = cum[i + 1];
    if (s1 < minS - 1e-4 || s0 > maxS + 1e-4) continue;
    const segLen = s1 - s0;
    if (segLen < 1e-5) continue;

    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const ux = dx / segLen;
    const uy = dy / segLen;

    // Anti-loop-jump guard: ignore forward segments running nearly opposite our current travel
    if (s0 > minS + 4 && ux * hx + uy * hy < -0.25) continue;

    const tMin = clamp((minS - s0) / segLen, 0, 1);
    const tMax = clamp((maxS - s0) / segLen, 0, 1);
    const rawT = ((x - a.x) * dx + (y - a.y) * dy) / (segLen * segLen);
    const t = clamp(rawT, tMin, tMax);
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const dSq = (x - px) ** 2 + (y - py) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestS = s0 + t * segLen;
      bestPt = { x: px, y: py };
    }
  }

  return { arcS: bestS, point: bestPt, distSq: bestDistSq };
}

/** Estimates effective steady-state speed, turn rate, and turning radius for the active craft & altitude. */
export function estimateFlightTurnMetrics(
  flight: FlightState,
  precisionSpeedScale = 1.0
): FlightTurnMetrics {
  const kin = estimateFlightKinematics(flight, null, precisionSpeedScale);
  const speed = Math.max(kin.cruiseSpeedPxPerSec, flight.speed * precisionSpeedScale, 25);
  const maxTurnRate = Math.max(0.6, kin.turnRateRadPerSec);
  const turnRadiusPx = Math.max(10, kin.turnRadiusPx);
  return { speed, maxTurnRate, turnRadiusPx };
}

/**
 * Ray-clamps `p0 - startDir * desiredDist` inside `FULL_WORLD_BOUNDS` (with margin)
 * so the lead-in point ALWAYS stays strictly on the true tangent runway line.
 */
export function computeTangentLeadInPoint(
  p0: WorldCoord,
  startDir: WorldCoord,
  desiredDist: number,
  borderMargin = 58
): { point: WorldCoord; actualDist: number } {
  const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  const minX = full.minX + borderMargin;
  const maxX = full.maxX - borderMargin;
  const minY = full.minY + borderMargin;
  const maxY = full.maxY - borderMargin;

  const rx = -startDir.x;
  const ry = -startDir.y;
  let dMax = desiredDist;

  if (rx > 1e-6) dMax = Math.min(dMax, (maxX - p0.x) / rx);
  else if (rx < -1e-6) dMax = Math.min(dMax, (minX - p0.x) / rx);
  if (ry > 1e-6) dMax = Math.min(dMax, (maxY - p0.y) / ry);
  else if (ry < -1e-6) dMax = Math.min(dMax, (minY - p0.y) / ry);

  const actualDist = Math.max(0, Math.min(desiredDist, dMax));
  return {
    point: {
      x: clamp(p0.x + rx * actualDist, minX, maxX),
      y: clamp(p0.y + ry * actualDist, minY, maxY),
    },
    actualDist,
  };
}

function dubinsCircleCenter(p: WorldCoord, heading: number, side: -1 | 1, radius: number): WorldCoord {
  return {
    x: p.x - side * radius * Math.sin(heading),
    y: p.y + side * radius * Math.cos(heading),
  };
}

function pointOnDubinsCircle(c: WorldCoord, heading: number, side: -1 | 1, radius: number): WorldCoord {
  return {
    x: c.x + side * radius * Math.sin(heading),
    y: c.y - side * radius * Math.cos(heading),
  };
}

function arcDelta(fromH: number, toH: number, side: -1 | 1): number {
  const d = side > 0 ? mod2Pi(toH - fromH) : mod2Pi(fromH - toH);
  return d > TWO_PI - 1e-5 ? 0 : d;
}

export function sampleDubinsPlan(plan: DubinsPlan, s: number): PathSample {
  if (s <= plan.len1) {
    const u = Math.max(0, s);
    const h = normalizeAngle(plan.startHeading + plan.s1 * (u / plan.radius));
    return {
      point: pointOnDubinsCircle(plan.c1, h, plan.s1, plan.radius),
      heading: h,
      curvature: plan.s1 / plan.radius,
    };
  }
  const sAfter1 = s - plan.len1;
  if (sAfter1 <= plan.len2) {
    return {
      point: {
        x: plan.t1.x + Math.cos(plan.tangentHeading) * sAfter1,
        y: plan.t1.y + Math.sin(plan.tangentHeading) * sAfter1,
      },
      heading: plan.tangentHeading,
      curvature: 0,
    };
  }
  const sAfter2 = sAfter1 - plan.len2;
  if (sAfter2 <= plan.len3) {
    const h = normalizeAngle(plan.tangentHeading + plan.s2 * (sAfter2 / plan.radius));
    return {
      point: pointOnDubinsCircle(plan.c2, h, plan.s2, plan.radius),
      heading: h,
      curvature: plan.s2 / plan.radius,
    };
  }
  const extra = sAfter2 - plan.len3;
  return {
    point: {
      x: plan.goalPos.x + Math.cos(plan.goalHeading) * extra,
      y: plan.goalPos.y + Math.sin(plan.goalHeading) * extra,
    },
    heading: plan.goalHeading,
    curvature: 0,
  };
}

function evaluateDubinsBoundaryPenalty(plan: DubinsPlan): number {
  const full = MAP_CONSTANTS.FULL_WORLD_BOUNDS;
  const margin = 42;
  const minX = full.minX + margin;
  const maxX = full.maxX - margin;
  const minY = full.minY + margin;
  const maxY = full.maxY - margin;
  let penalty = 0;
  const samples = 10;
  for (let i = 1; i < samples; i++) {
    const pt = sampleDubinsPlan(plan, (plan.totalLen * i) / samples).point;
    const outX = pt.x < minX ? minX - pt.x : pt.x > maxX ? pt.x - maxX : 0;
    const outY = pt.y < minY ? minY - pt.y : pt.y > maxY ? pt.y - maxY : 0;
    if (outX > 0 || outY > 0) {
      penalty += 4000 + (outX + outY) * 25;
    }
  }
  return penalty;
}

/**
 * Computes the shortest boundary-safe Dubins CSC path (`LSL`, `RSR`, `LSR`, `RSL`)
 * from `(startPos, startHeading)` to `(goalPos, goalHeading)` at turning radius `radius`.
 * `LSL` and `RSR` exist for EVERY pose pair in R^2, eliminating target-orbit deadlocks.
 */
export function planDubinsApproach(
  startPos: WorldCoord,
  startHeading: number,
  goalPos: WorldCoord,
  goalHeading: number,
  radius: number
): DubinsPlan {
  const R = Math.max(14, radius);
  const combos: readonly (readonly [-1 | 1, -1 | 1])[] = [
    [-1, -1],
    [1, 1],
    [-1, 1],
    [1, -1],
  ];

  let bestPlan: DubinsPlan | null = null;
  let bestScore = Infinity;

  for (const [s1, s2] of combos) {
    const c1 = dubinsCircleCenter(startPos, startHeading, s1, R);
    const c2 = dubinsCircleCenter(goalPos, goalHeading, s2, R);
    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    const dist = Math.hypot(dx, dy);

    let tangentHeading: number;
    let len2: number;

    if (s1 === s2) {
      tangentHeading = dist > 1e-4 ? Math.atan2(dy, dx) : startHeading;
      len2 = dist;
    } else {
      if (dist < 2 * R + 1e-3) continue;
      const phi = Math.atan2(dy, dx);
      const alpha = Math.asin(clamp((2 * R) / dist, 0, 1));
      tangentHeading = normalizeAngle(phi + s1 * alpha);
      len2 = Math.sqrt(Math.max(0, dist * dist - 4 * R * R));
    }

    const len1 = R * arcDelta(startHeading, tangentHeading, s1);
    const len3 = R * arcDelta(tangentHeading, goalHeading, s2);
    const totalLen = len1 + len2 + len3;
    const t1 = pointOnDubinsCircle(c1, tangentHeading, s1, R);

    const candidate: DubinsPlan = {
      s1,
      s2,
      radius: R,
      c1,
      c2,
      t1,
      startHeading,
      tangentHeading,
      goalHeading,
      goalPos,
      len1,
      len2,
      len3,
      totalLen,
    };

    const score = totalLen + evaluateDubinsBoundaryPenalty(candidate);
    if (score < bestScore) {
      bestScore = score;
      bestPlan = candidate;
    }
  }

  return bestPlan!;
}

/** Projects `(x, y)` monotonically onto a Dubins plan within `[curS, curS + maxAhead]`. */
export function projectOntoDubinsLocal(
  plan: DubinsPlan,
  x: number,
  y: number,
  curS: number,
  maxAhead: number
): { arcS: number; sample: PathSample; distSq: number } {
  const minS = clamp(curS, 0, plan.totalLen);
  const maxS = clamp(curS + Math.max(4, maxAhead), minS, plan.totalLen);
  const span = maxS - minS;
  const steps = Math.max(4, Math.min(18, Math.ceil(span / 2.2)));

  let bestS = minS;
  let bestSample = sampleDubinsPlan(plan, minS);
  let bestDistSq = (x - bestSample.point.x) ** 2 + (y - bestSample.point.y) ** 2;

  for (let i = 1; i <= steps; i++) {
    const s = minS + (span * i) / steps;
    const smp = sampleDubinsPlan(plan, s);
    const dSq = (x - smp.point.x) ** 2 + (y - smp.point.y) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestS = s;
      bestSample = smp;
    }
  }

  // Local 1D refinement around bestS
  const halfStep = span / steps;
  for (const offset of [-halfStep * 0.5, halfStep * 0.5]) {
    const s = clamp(bestS + offset, minS, maxS);
    const smp = sampleDubinsPlan(plan, s);
    const dSq = (x - smp.point.x) ** 2 + (y - smp.point.y) ** 2;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestS = s;
      bestSample = smp;
    }
  }

  return { arcS: bestS, sample: bestSample, distSq: bestDistSq };
}

/**
 * Curvature-feedforward + Stanley cross-track + critically damped yaw-rate controller.
 * Returns normalized `steer` in `[-1, 1]` tailored to the active craft's `turnAccel` & `maxTurnRate`.
 */
export function computePathTrackingSteer(params: {
  flight: FlightState;
  pathPoint: WorldCoord;
  pathHeading: number;
  curvature: number;
  maxTurnRate: number;
  crossTrackGain?: number;
}): number {
  const { flight, pathPoint, pathHeading, curvature, maxTurnRate } = params;
  const tx = Math.cos(pathHeading);
  const ty = Math.sin(pathHeading);

  // Signed lateral offset (+ right of path tangent, - left of path tangent)
  const crossTrackErr = (flight.x - pathPoint.x) * -ty + (flight.y - pathPoint.y) * tx;

  const vMag = Math.hypot(flight.vx, flight.vy);
  const speed = Math.max(30, vMag > 5 ? vMag : flight.speed);
  const course = vMag > 5 ? Math.atan2(flight.vy, flight.vx) : flight.heading;
  const slip = clamp(normalizeAngle(course - flight.heading), -0.35, 0.35);

  const kCt = params.crossTrackGain ?? 3.1;
  const interceptAngle = clamp(Math.atan2(kCt * crossTrackErr, speed), -1.12, 1.12);
  const desiredCourse = normalizeAngle(pathHeading - interceptAngle);
  // Gently compensate velocity-vector slip so painted ground track hugs curves cleanly
  const desiredHeading = normalizeAngle(desiredCourse - slip * 0.45);

  const omegaFF = clamp(curvature * speed, -maxTurnRate, maxTurnRate);
  const headingErr = normalizeAngle(desiredHeading - flight.heading);

  const turnAccel = Math.max(18, flight.effectiveStats.turnAccel);
  const kd = 0.22;
  // Critically damped proportional yaw gain bounded for discrete dt <= 1/30s stability
  const kp = clamp(0.26 * turnAccel * (1 + kd) * (1 + kd), 3.6, 5.4);

  const omegaCmd = omegaFF + kp * headingErr - kd * (flight.angularVelocity - omegaFF);
  return clamp(omegaCmd / Math.max(0.5, maxTurnRate), -1, 1);
}
