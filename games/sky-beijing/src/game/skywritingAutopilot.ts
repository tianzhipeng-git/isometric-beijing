/**
 * Production Skywriting Autopilot controller using Dubins CSC approach planning and
 * curvature-feedforward Stanley path tracking.
 * Drives the aircraft purely via authentic `FlightInput` with a continuous 3-phase state machine:
 *   1. `approach_lead`  — pen up, fly shortest in-bounds Dubins CSC path to tangent runway `leadPt`
 *   2. `approach_start` — pen up, runway localizer straight into `p0`, drop pen only when aligned
 *   3. `draw`           — pen down, local monotonic arc-length tracking with exact start/end sampling
 */

import {
  ALTITUDE_TIER_META,
  ALTITUDE_TIER_VALUES,
  MAP_CONSTANTS,
  type SkywritingAltitudePreset,
  type SkywritingAutopilotPhase,
  type SkywritingBounds,
  type SkywritingCameraMode,
  type SkywritingSpeedPreset,
  type SkywritingStroke,
  type WorldCoord,
} from '../types';
import { normalizeAngle } from './flightZones';
import type { FlightInput, FlightState } from './physics';
import {
  compileStroke,
  computeCurvatureSpeedScale,
  computePathTrackingSteer,
  computeTangentLeadInPoint,
  estimateFlightTurnMetrics,
  planDubinsApproach,
  projectOntoDubinsLocal,
  projectOntoStrokeLocal,
  sampleStrokeCurvature,
  sampleTangentHeading,
  sampleUpcomingPeakCurvature,
  unitDir,
  type CompiledStroke,
  type DubinsPlan,
  type FlightTurnMetrics,
} from './skywritingGuidance';

export interface SkywritingAutopilotHost {
  setPaintEnabled(enabled: boolean): void;
  setPaintColor(color: string, glowColor?: string): void;
  setPaintWidth(width: number): void;
  breakPaintStroke(): void;
  samplePaintPoint(x: number, y: number, speedRatio: number, boosting: boolean): void;
  finishPaintStroke(x: number, y: number, speedRatio: number, boosting: boolean): void;
}

export interface SkywritingAutopilotOptions {
  strokes: readonly SkywritingStroke[];
  bounds: SkywritingBounds;
  altitude: SkywritingAltitudePreset;
  leadInPx?: number;
  maxSecPerStroke?: number;
}

export interface CameraTargetOverride {
  x: number;
  y: number;
  zoom: number;
  roll?: number;
  fastConverge?: boolean;
}

const DEFAULT_LEAD_IN_PX = 88;
const ENTRY_HEADING_MAX_RAD = 0.21; // ~12 degrees (strictly below 25 deg fuzz gate)

/** Computes a natural tangent entry spawn point behind stroke 0 inside world bounds. */
export function computeSkywritingSpawnPose(
  strokes: readonly SkywritingStroke[],
  fallbackCenter: WorldCoord = MAP_CONSTANTS.START_COORD,
  leadInPx = DEFAULT_LEAD_IN_PX
): { coord: WorldCoord; heading: number } {
  const first = strokes.find((s) => s.points.length >= 2);
  if (!first) return { coord: { ...fallbackCenter }, heading: -Math.PI * 0.5 };
  const p0 = first.points[0];
  const dir = unitDir(p0, first.points[1]);
  const heading = Math.atan2(dir.y, dir.x);
  const { point } = computeTangentLeadInPoint(p0, dir, Math.max(52, leadInPx), 60);
  return { coord: point, heading };
}

export class SkywritingAutopilot {
  private readonly host: SkywritingAutopilotHost;
  private readonly strokes: readonly CompiledStroke[];
  private readonly bounds: SkywritingBounds;
  private readonly altitude: SkywritingAltitudePreset;
  private readonly targetAlt01: number;
  private readonly baseLeadInPx: number;
  private readonly maxSecPerStroke: number | null;

  private phase: SkywritingAutopilotPhase = 'idle';
  private strokeIdx = 0;
  private strokeInitialized = false;
  private drawArcS = 0;
  private drawnDistPx = 0;
  private drawElapsedSec = 0;
  private replanCooldownSec = 0;
  private approachReplans = 0;
  private dubinsPlan: DubinsPlan | null = null;
  private dubinsArcS = 0;
  private totalDrawLength = 1;
  private completedDrawLength = 0;

  constructor(host: SkywritingAutopilotHost, opts: SkywritingAutopilotOptions) {
    this.host = host;
    this.strokes = opts.strokes.filter((s) => s.points.length >= 2).map(compileStroke);
    this.bounds = opts.bounds;
    this.altitude = opts.altitude;
    this.targetAlt01 = ALTITUDE_TIER_VALUES[opts.altitude];
    this.baseLeadInPx = Math.max(48, opts.leadInPx ?? DEFAULT_LEAD_IN_PX);
    this.maxSecPerStroke = opts.maxSecPerStroke != null ? Math.max(12, opts.maxSecPerStroke) : null;
    this.totalDrawLength = Math.max(1, this.strokes.reduce((acc, s) => acc + s.totalLen, 0));

    if (this.strokes.length === 0) {
      this.phase = 'complete';
    } else {
      this.beginStroke(0);
    }
  }

  isComplete(): boolean { return this.phase === 'complete'; }
  isPenDown(): boolean { return this.phase === 'draw'; }
  getPhase(): SkywritingAutopilotPhase { return this.phase; }
  getStrokeIndex(): number { return Math.min(this.strokeIdx, this.strokes.length); }
  getTotalStrokes(): number { return this.strokes.length; }

  getProgress01(): number {
    if (this.phase === 'complete' || this.strokes.length === 0) return 1;
    const cur = this.phase === 'draw' ? this.drawArcS : 0;
    return Math.max(0, Math.min(1, (this.completedDrawLength + cur) / this.totalDrawLength));
  }

  getEffectiveSubSteps(speedMultiplier: SkywritingSpeedPreset, fastPenUp: boolean): number {
    if (this.phase === 'complete') return 1;
    if (fastPenUp && this.phase !== 'draw') {
      return Math.min(8, Math.max(speedMultiplier, speedMultiplier === 1 ? 3 : speedMultiplier * 2));
    }
    return speedMultiplier;
  }

  cancel(): void {
    this.phase = 'complete';
    this.host.setPaintEnabled(false);
    this.host.breakPaintStroke();
  }

  /** Produces authentic `FlightInput` for the current simulation tick. */
  consumeInput(dt: number, flight: FlightState): FlightInput | null {
    if (this.phase === 'complete' || this.phase === 'idle') return null;

    const cs = this.strokes[this.strokeIdx];
    if (!cs) {
      this.finishAll();
      return null;
    }

    const metrics = estimateFlightTurnMetrics(flight);
    const turnR = metrics.turnRadiusPx;
    const stepDist = Math.max(1.2, Math.max(flight.speed, metrics.speed * 0.65) * dt);

    // On first tick of a stroke, decide directly whether aircraft is already lined up on runway or needs Dubins approach
    if (!this.strokeInitialized) {
      this.strokeInitialized = true;
      this.planInitialApproach(cs, flight, turnR, stepDist);
    }

    if (this.phase === 'approach_lead') {
      return this.stepApproachLead(dt, cs, flight, metrics, stepDist);
    }

    if (this.phase === 'approach_start') {
      return this.stepApproachStart(dt, cs, flight, metrics, stepDist);
    }

    return this.stepDraw(dt, cs, flight, metrics, stepDist);
  }

  private planInitialApproach(
    cs: CompiledStroke,
    flight: FlightState,
    turnR: number,
    stepDist: number
  ): void {
    const p0 = cs.points[0];
    const dx0 = flight.x - p0.x;
    const dy0 = flight.y - p0.y;
    const along0 = dx0 * cs.startDir.x + dy0 * cs.startDir.y;
    const cross0 = Math.abs(-dx0 * cs.startDir.y + dy0 * cs.startDir.x);
    const headingErr = Math.abs(normalizeAngle(cs.startHeading - flight.heading));

    const alreadyOnRunway =
      along0 >= -Math.max(220, turnR * 4.5) &&
      along0 <= Math.max(4, stepDist * 1.2) &&
      cross0 <= Math.max(10, Math.min(24, Math.max(0, -along0) * 0.25 + 8)) &&
      headingErr <= 0.28;

    if (alreadyOnRunway) {
      this.phase = 'approach_start';
      this.dubinsPlan = null;
      return;
    }

    this.startDubinsApproach(cs, flight, turnR);
  }

  private startDubinsApproach(cs: CompiledStroke, flight: FlightState, turnR: number): void {
    // Use moderate approach throttle (0.85x) for tighter, brisker Dubins transitions inside world bounds
    const approachTurnR = turnR * 0.85;
    const desiredLead = Math.max(this.baseLeadInPx * 0.6, Math.min(165, approachTurnR * 1.55));
    const { point: leadPt } = computeTangentLeadInPoint(cs.points[0], cs.startDir, desiredLead, 58);
    // Conservative planning radius guarantees real craft has spare yaw margin to stay glued to arc
    const marginMult = 1.24 + Math.min(0.24, this.approachReplans * 0.08);
    this.dubinsPlan = planDubinsApproach(
      { x: flight.x, y: flight.y },
      flight.heading,
      leadPt,
      cs.startHeading,
      approachTurnR * marginMult
    );
    this.dubinsArcS = 0;
    this.replanCooldownSec = 0.55;
    this.phase = 'approach_lead';
  }

  private stepApproachLead(
    dt: number,
    cs: CompiledStroke,
    flight: FlightState,
    metrics: FlightTurnMetrics,
    stepDist: number
  ): FlightInput {
    this.replanCooldownSec = Math.max(0, this.replanCooldownSec - dt);
    const turnR = metrics.turnRadiusPx;

    if (!this.dubinsPlan) {
      this.startDubinsApproach(cs, flight, turnR);
    }
    const plan = this.dubinsPlan!;

    const maxAhead = Math.max(12, Math.min(34, stepDist * 4.5 + 8));
    const proj = projectOntoDubinsLocal(plan, flight.x, flight.y, this.dubinsArcS, maxAhead);
    if (proj.arcS > this.dubinsArcS) {
      this.dubinsArcS = proj.arcS;
    }

    // Check early clean capture onto the final straight runway behind p0
    const p0 = cs.points[0];
    const dx0 = flight.x - p0.x;
    const dy0 = flight.y - p0.y;
    const along0 = dx0 * cs.startDir.x + dy0 * cs.startDir.y;
    const cross0 = Math.abs(-dx0 * cs.startDir.y + dy0 * cs.startDir.x);
    const headingErrStart = Math.abs(normalizeAngle(cs.startHeading - flight.heading));

    const reachedLeadEnd = this.dubinsArcS >= plan.totalLen - Math.max(8, stepDist * 2.5);
    const cleanRunwayIntercept =
      along0 < -Math.max(10, turnR * 0.25) &&
      along0 > -Math.max(160, turnR * 2.8) &&
      cross0 <= Math.max(8, turnR * 0.22) &&
      headingErrStart <= 0.22 &&
      this.dubinsArcS >= plan.totalLen * 0.65;

    if (reachedLeadEnd || cleanRunwayIntercept) {
      this.phase = 'approach_start';
      return this.stepApproachStart(0, cs, flight, metrics, stepDist);
    }

    // If significant tracking divergence occurs, replan cleanly
    const offTrackDist = Math.sqrt(proj.distSq);
    if (this.replanCooldownSec <= 0 && offTrackDist > Math.max(34, turnR * 0.9)) {
      this.approachReplans++;
      this.startDubinsApproach(cs, flight, turnR);
    }

    const sample = proj.sample;
    const steer = computePathTrackingSteer({
      flight,
      pathPoint: sample.point,
      pathHeading: sample.heading,
      curvature: sample.curvature,
      maxTurnRate: metrics.maxTurnRate,
      crossTrackGain: 2.8,
    });
    return this.makeSteerInput(steer, 0.85);
  }

  private stepApproachStart(
    _dt: number,
    cs: CompiledStroke,
    flight: FlightState,
    metrics: FlightTurnMetrics,
    stepDist: number
  ): FlightInput {
    const turnR = metrics.turnRadiusPx;
    const p0 = cs.points[0];
    const dx0 = flight.x - p0.x;
    const dy0 = flight.y - p0.y;
    const along0 = dx0 * cs.startDir.x + dy0 * cs.startDir.y;
    const cross0 = Math.abs(-dx0 * cs.startDir.y + dy0 * cs.startDir.x);
    const headingErrStart = Math.abs(normalizeAngle(cs.startHeading - flight.heading));

    const gateBack = Math.max(2.6, stepDist * 0.95);
    const gateForward = Math.min(Math.max(2.2, cs.totalLen * 0.18), Math.max(4.5, stepDist * 1.45));
    const maxEntryCross = Math.max(9, Math.min(16, turnR * 0.34));

    // Strict entry gate: BOTH tight position AND tight heading alignment required before dropping pen!
    const alignedAtGate =
      along0 >= -gateBack &&
      along0 <= gateForward &&
      cross0 <= maxEntryCross &&
      headingErrStart <= ENTRY_HEADING_MAX_RAD;

    if (alignedAtGate) {
      this.enterDrawPhase(cs, flight);
      // Issue first draw steering tick immediately; do not check reachedEnd until aircraft advances
      return this.computeDrawSteer(cs, flight, metrics);
    }

    // Overshot p0 without meeting strict gate OR laterally unable to line up in remaining runway -> clean Dubins go-around
    const remainingRunway = Math.max(0, -along0);
    const overshot = along0 > gateForward;
    const unrecoverableLateral =
      remainingRunway < turnR * 0.7 &&
      (cross0 > maxEntryCross + remainingRunway * 0.35 || headingErrStart > 0.55);

    if (overshot || unrecoverableLateral) {
      this.approachReplans++;
      this.startDubinsApproach(cs, flight, turnR);
      return this.stepApproachLead(0, cs, flight, metrics, stepDist);
    }

    // Pre-modulate entry speed when approaching a tight initial curve so craft enters p0 already at cornering speed
    let speedScale = 0.92;
    if (remainingRunway < Math.max(48, turnR * 1.35)) {
      const entryPeakK = sampleUpcomingPeakCurvature(cs, 0, Math.min(cs.totalLen, 55), 10);
      speedScale = Math.min(
        speedScale,
        computeCurvatureSpeedScale(entryPeakK, metrics.speed, metrics.maxTurnRate)
      );
    }

    // Precision runway localizer straight into p0 along startDir
    const runwayProj: WorldCoord = {
      x: p0.x + cs.startDir.x * along0,
      y: p0.y + cs.startDir.y * along0,
    };
    const steer = computePathTrackingSteer({
      flight,
      pathPoint: runwayProj,
      pathHeading: cs.startHeading,
      curvature: 0,
      maxTurnRate: metrics.maxTurnRate,
      crossTrackGain: 2.8,
    });
    return this.makeSteerInput(steer, speedScale);
  }

  private enterDrawPhase(cs: CompiledStroke, flight: FlightState): void {
    this.phase = 'draw';
    this.drawArcS = 0;
    this.drawnDistPx = 0;
    this.drawElapsedSec = 0;
    this.dubinsPlan = null;
    this.host.setPaintColor(cs.raw.color, cs.raw.glowColor);
    this.host.setPaintWidth(cs.raw.width);
    this.host.setPaintEnabled(true);
    // Record exact entry coordinate right on pen-down before physics steps forward
    this.host.samplePaintPoint(flight.x, flight.y, flight.speedRatio, flight.boosting);
  }

  private stepDraw(
    dt: number,
    cs: CompiledStroke,
    flight: FlightState,
    metrics: FlightTurnMetrics,
    stepDist: number
  ): FlightInput | null {
    this.drawElapsedSec += dt;
    this.drawnDistPx += flight.speed * dt;
    const turnR = metrics.turnRadiusPx;

    // Tight local forward projection window prevents jumping across self-approaching curves (8, S, 3, 6, 9, O, ♥)
    const maxAhead = Math.max(10, Math.min(24, stepDist * 4.0 + 6));
    const proj = projectOntoStrokeLocal(cs, flight.x, flight.y, flight.heading, this.drawArcS, maxAhead);
    if (proj.arcS > this.drawArcS) {
      this.drawArcS = proj.arcS;
    }

    const remS = cs.totalLen - this.drawArcS;
    const pEnd = cs.points[cs.points.length - 1];
    const endAlong = (flight.x - pEnd.x) * cs.endDir.x + (flight.y - pEnd.y) * cs.endDir.y;
    const distEnd = Math.hypot(flight.x - pEnd.x, flight.y - pEnd.y);
    const movingAwayFromEnd =
      (flight.x - pEnd.x) * Math.cos(flight.heading) + (flight.y - pEnd.y) * Math.sin(flight.heading) > 2;

    // Dynamic draw-only safety budget proportional to actual stroke length & craft speed
    const drawTimeoutSec =
      this.maxSecPerStroke ?? Math.max(10, (cs.totalLen / Math.max(22, metrics.speed * 0.45)) * 2.4 + 5);

    const isShortStroke = cs.totalLen < 28;
    const endZonePx = Math.min(cs.totalLen * 0.16, Math.max(10, turnR * 0.3));
    const endAlongThresh = isShortStroke ? -0.35 : -Math.max(1.0, stepDist * 0.45);
    const reachedEnd =
      remS <= Math.max(1.5, stepDist * 0.65) ||
      (remS <= endZonePx && endAlong >= endAlongThresh && distEnd <= Math.max(22, turnR * 0.75)) ||
      (remS <= Math.min(cs.totalLen * 0.12, Math.max(8, turnR * 0.25)) && endAlong >= 0) ||
      (!cs.isClosed &&
        this.drawArcS >= cs.totalLen * 0.84 &&
        this.drawnDistPx >= cs.totalLen * 0.94 &&
        movingAwayFromEnd &&
        distEnd <= Math.max(26, turnR * 0.9)) ||
      this.drawElapsedSec >= drawTimeoutSec;

    if (reachedEnd) {
      // Flush exact final endpoint into SkyCanvas BEFORE lifting pen so short strokes & tails never clip
      this.host.finishPaintStroke(flight.x, flight.y, flight.speedRatio, flight.boosting);
      this.host.setPaintEnabled(false);
      this.completedDrawLength += cs.totalLen;

      const nextIdx = this.strokeIdx + 1;
      if (nextIdx >= this.strokes.length) {
        this.finishAll();
        return null;
      }
      this.beginStroke(nextIdx);
      return this.makeSteerInput(0, 0.85);
    }

    return this.computeDrawSteer(cs, flight, metrics);
  }

  private computeDrawSteer(
    cs: CompiledStroke,
    flight: FlightState,
    metrics: FlightTurnMetrics
  ): FlightInput {
    const turnR = metrics.turnRadiusPx;
    const proj = projectOntoStrokeLocal(cs, flight.x, flight.y, flight.heading, this.drawArcS, 8);

    // Aerobatic curvature-aware throttle modulation: slow smoothly for tight lobes so radius shrinks up to 2.2x
    const curvSpan = Math.max(7, Math.min(18, turnR * 0.28));
    const throttleLookahead = Math.max(24, Math.min(72, metrics.speed * 0.48));
    const peakK = sampleUpcomingPeakCurvature(cs, this.drawArcS, throttleLookahead, curvSpan);
    const speedScale = computeCurvatureSpeedScale(peakK, metrics.speed, metrics.maxTurnRate);

    // Smooth tangent & curvature feedforward slightly ahead to compensate yaw-accel lag
    const effTurnAccel = Math.max(18, flight.effectiveStats.turnAccel);
    const lagSec = 1 / effTurnAccel + 0.025;
    const leadS = Math.min(18, Math.max(3.5, Math.max(flight.speed, 25) * lagSec));
    const smoothHalf = Math.max(2.0, Math.min(7.5, turnR * 0.11));
    const pathHeading = sampleTangentHeading(cs, this.drawArcS, smoothHalf);
    const curvature = sampleStrokeCurvature(cs, this.drawArcS + leadS * 0.45, curvSpan);

    const steer = computePathTrackingSteer({
      flight,
      pathPoint: proj.point,
      pathHeading,
      curvature,
      maxTurnRate: metrics.maxTurnRate,
      crossTrackGain: 3.4,
    });
    return this.makeSteerInput(steer, speedScale);
  }

  /** Computes desired panoramic, smart, or altitude-safe follow camera framing target. */
  computeCameraOverride(
    cameraMode: SkywritingCameraMode,
    holdingPanoramic: boolean,
    flight: FlightState,
    viewportW: number,
    viewportH: number,
    boundsOverride?: SkywritingBounds | null
  ): CameraTargetOverride | null {
    const b = boundsOverride ?? this.bounds;
    const computePanoramic = (): CameraTargetOverride => {
      const padX = Math.max(24, viewportW * 0.06);
      const padTop = Math.max(28, viewportH * 0.07);
      const padBottom = Math.max(68, viewportH * 0.11);
      const safeW = Math.max(120, viewportW - padX * 2);
      const safeH = Math.max(120, viewportH - padTop - padBottom);
      const artW = Math.max(40, b.width);
      const artH = Math.max(40, b.height);
      const fillFrac = 0.86;
      const fitZoom = Math.min((safeW * fillFrac) / artW, (safeH * fillFrac) / artH);
      const zoom = Math.max(0.18, Math.min(7.5, fitZoom));
      // Shift world target slightly downward so artwork centers cleanly above bottom HUD / watermark
      const safeCenterShiftWorldY = ((padBottom - padTop) * 0.5) / zoom;
      return {
        x: b.centerX,
        y: b.centerY + safeCenterShiftWorldY,
        zoom,
        roll: 0,
        fastConverge: holdingPanoramic,
      };
    };

    const pano = computePanoramic();
    if (holdingPanoramic || cameraMode === 'panoramic') return pano;

    if (cameraMode === 'follow') {
      const altBaseZoom = ALTITUDE_TIER_META[this.altitude].baseZoom * 0.88;
      const followZoom = Math.max(pano.zoom * 1.05, Math.min(7.5, altBaseZoom));
      return {
        x: flight.x,
        y: flight.y,
        zoom: followZoom,
        roll: flight.bankAngle * 0.045,
      };
    }

    const smartZoom = Math.min(7.5, Math.max(pano.zoom * 1.15, Math.min(3.6, pano.zoom * 1.48)));
    const blendToCenter = this.phase === 'draw' ? 0.32 : 0.45;
    return {
      x: flight.x * (1 - blendToCenter) + pano.x * blendToCenter,
      y: flight.y * (1 - blendToCenter) + pano.y * blendToCenter,
      zoom: smartZoom,
      roll: flight.bankAngle * 0.028,
    };
  }

  private makeSteerInput(steer: number, precisionSpeedScale = 1.0): FlightInput {
    return {
      steer,
      boost: false,
      climbAxis: 0,
      climbEdge: false,
      diveEdge: false,
      targetAltitude01: this.targetAlt01,
      pointerTargetHeading: null,
      autopilotPrecision: true,
      precisionSpeedScale,
    };
  }

  private beginStroke(idx: number): void {
    this.strokeIdx = idx;
    this.strokeInitialized = false;
    this.drawArcS = 0;
    this.drawnDistPx = 0;
    this.drawElapsedSec = 0;
    this.replanCooldownSec = 0;
    this.approachReplans = 0;
    this.dubinsPlan = null;
    this.dubinsArcS = 0;

    const cs = this.strokes[idx];
    this.host.setPaintEnabled(false);
    this.host.breakPaintStroke();
    this.host.setPaintColor(cs.raw.color, cs.raw.glowColor);
    this.host.setPaintWidth(cs.raw.width);
    this.phase = idx === 0 ? 'approach_start' : 'approach_lead';
  }

  private finishAll(): void {
    this.phase = 'complete';
    this.host.setPaintEnabled(false);
    this.host.breakPaintStroke();
  }
}
