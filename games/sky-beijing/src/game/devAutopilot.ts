/**
 * Dev-only in-loop Autopilot for browser-agent testing and precision flight maneuvers.
 * Drives the aircraft through real `FlightInput` (`pointerTargetHeading`, `boost`,
 * `targetAltitude01`) at 60Hz so physics, VFX, and `SkyCanvas` contrails remain authentic.
 * Stripped automatically from production builds (`import.meta.env.DEV`).
 */

import type { WorldCoord } from '../types';
import type { FlightInput, FlightState } from './physics';

export interface AutopilotStroke {
  points: readonly WorldCoord[];
  color?: string;
  glowColor?: string;
  width?: number;
  boost?: boolean;
  /** If true, teleports to stroke start (shortcut). Default false: flies continuously like a real player. */
  repositionStart?: boolean;
  /** Pen-up approach distance (world px) behind stroke start so aircraft aligns heading before pen-down (default 65). */
  leadInPx?: number;
}

export interface FlyStrokesOptions {
  /** Whether to paint strokes with SkyCanvas (default true). */
  paint?: boolean;
  /** Default stroke color (overrides current brush if provided). */
  color?: string;
  /** Default stroke width. */
  width?: number;
  /** Waypoint arrival radius in coarse world px (default 14). */
  tolerancePx?: number;
  /** Optional target altitude01 to hold while flying. */
  altitude01?: number;
  /** Simulation sub-steps per animation frame (1 = real-time, up to 12 = fast-forward). Default 1. */
  speedMultiplier?: number;
  /** Max simulated seconds per stroke before aborting that stroke (default 45). */
  maxSecPerStroke?: number;
}

export interface AutopilotStatus {
  active: boolean;
  strokeIndex: number;
  totalStrokes: number;
  waypointIndex: number;
  totalWaypoints: number;
  simElapsedSec: number;
  speedMultiplier: number;
}

export interface AutopilotResult {
  completed: boolean;
  cancelled: boolean;
  strokesCompleted: number;
  simElapsedSec: number;
}

export interface AutopilotHost {
  getFlight: () => FlightState;
  teleportCoord: (x: number, y: number, heading?: number) => void;
  setPaintEnabled: (enabled: boolean) => void;
  setPaintColor: (color: string, glowColor?: string) => void;
  setPaintWidth: (width: number) => void;
  breakPaintStroke: () => void;
}

interface ActiveMission {
  strokes: readonly AutopilotStroke[];
  paint: boolean;
  defaultColor?: string;
  defaultWidth?: number;
  tolerancePx: number;
  altitude01?: number;
  speedMultiplier: number;
  maxSecPerStroke: number;
  strokeIdx: number;
  waypointIdx: number;
  strokeElapsedSec: number;
  totalSimSec: number;
  phase: 'init' | 'approach_lead' | 'approach_start' | 'draw';
  leadInPoint: WorldCoord | null;
  resolve: (res: AutopilotResult) => void;
}

export class DevAutopilot {
  private readonly host: AutopilotHost;
  private mission: ActiveMission | null = null;

  constructor(host: AutopilotHost) {
    this.host = host;
  }

  isActive(): boolean {
    return this.mission !== null;
  }

  getSpeedMultiplier(): number {
    return this.mission ? this.mission.speedMultiplier : 1;
  }

  getStatus(): AutopilotStatus {
    const m = this.mission;
    if (!m) {
      return {
        active: false,
        strokeIndex: 0,
        totalStrokes: 0,
        waypointIndex: 0,
        totalWaypoints: 0,
        simElapsedSec: 0,
        speedMultiplier: 1,
      };
    }
    const curStroke = m.strokes[m.strokeIdx];
    return {
      active: true,
      strokeIndex: m.strokeIdx,
      totalStrokes: m.strokes.length,
      waypointIndex: m.waypointIdx,
      totalWaypoints: curStroke ? curStroke.points.length : 0,
      simElapsedSec: Math.round(m.totalSimSec * 100) / 100,
      speedMultiplier: m.speedMultiplier,
    };
  }

  flyStrokes(strokes: readonly AutopilotStroke[], opts: FlyStrokesOptions = {}): Promise<AutopilotResult> {
    this.stop();
    const valid = strokes.filter((s) => s.points.length >= 2);
    if (valid.length === 0) {
      return Promise.resolve({ completed: true, cancelled: false, strokesCompleted: 0, simElapsedSec: 0 });
    }

    return new Promise<AutopilotResult>((resolve) => {
      this.mission = {
        strokes: valid,
        paint: opts.paint ?? true,
        defaultColor: opts.color,
        defaultWidth: opts.width,
        tolerancePx: Math.max(4, opts.tolerancePx ?? 14),
        altitude01: opts.altitude01,
        speedMultiplier: Math.max(1, Math.min(12, Math.round(opts.speedMultiplier ?? 1))),
        maxSecPerStroke: Math.max(5, opts.maxSecPerStroke ?? 45),
        strokeIdx: 0,
        waypointIdx: 1,
        strokeElapsedSec: 0,
        totalSimSec: 0,
        phase: 'init',
        leadInPoint: null,
        resolve,
      };
    });
  }

  flyPath(points: readonly WorldCoord[], opts: FlyStrokesOptions & { boost?: boolean; repositionStart?: boolean } = {}): Promise<AutopilotResult> {
    return this.flyStrokes(
      [{ points, color: opts.color, width: opts.width, boost: opts.boost, repositionStart: opts.repositionStart ?? false }],
      opts
    );
  }

  flyTo(x: number, y: number, opts: Omit<FlyStrokesOptions, 'paint'> & { paint?: boolean; boost?: boolean } = {}): Promise<AutopilotResult> {
    const f = this.host.getFlight();
    return this.flyPath([{ x: f.x, y: f.y }, { x, y }], {
      ...opts,
      paint: opts.paint ?? false,
      repositionStart: false,
    });
  }

  stop(): void {
    if (!this.mission) return;
    const m = this.mission;
    this.mission = null;
    this.host.setPaintEnabled(false);
    m.resolve({
      completed: false,
      cancelled: true,
      strokesCompleted: m.strokeIdx,
      simElapsedSec: Math.round(m.totalSimSec * 100) / 100,
    });
  }

  /**
   * Produces a real `FlightInput` for the current simulation step, or `null` when idle.
   * Called inside `GameController.stepGameplay` right before `stepFlightPhysics`.
   */
  consumeInput(dt: number): FlightInput | null {
    const m = this.mission;
    if (!m) return null;

    const stroke = m.strokes[m.strokeIdx];
    if (!stroke) {
      this.finishMission();
      return null;
    }

    if (m.phase === 'init') {
      this.beginStroke(m, stroke);
    }

    m.strokeElapsedSec += dt;
    m.totalSimSec += dt;

    const f = this.host.getFlight();

    // Pen-up approach phase 1: fly to lead-in point behind p0 so aircraft aligns heading naturally
    if (m.phase === 'approach_lead' && m.leadInPoint) {
      const dist = Math.hypot(m.leadInPoint.x - f.x, m.leadInPoint.y - f.y);
      if (dist <= Math.max(m.tolerancePx * 1.8, 22)) {
        m.phase = 'approach_start';
      } else {
        const h = Math.atan2(m.leadInPoint.y - f.y, m.leadInPoint.x - f.x);
        return {
          steer: 0,
          boost: true,
          climbAxis: 0,
          climbEdge: false,
          diveEdge: false,
          targetAltitude01: m.altitude01 ?? null,
          pointerTargetHeading: h,
        };
      }
    }

    // Pen-up approach phase 2: fly straight from lead-in into p0, then drop pen at p0
    if (m.phase === 'approach_start') {
      const p0 = stroke.points[0];
      const dist = Math.hypot(p0.x - f.x, p0.y - f.y);
      if (dist <= Math.max(m.tolerancePx * 1.15, 14) || m.strokeElapsedSec >= m.maxSecPerStroke * 0.6) {
        m.phase = 'draw';
        m.waypointIdx = 1;
        if (m.paint) this.host.setPaintEnabled(true);
      } else {
        const h = Math.atan2(p0.y - f.y, p0.x - f.x);
        return {
          steer: 0,
          boost: false,
          climbAxis: 0,
          climbEdge: false,
          diveEdge: false,
          targetAltitude01: m.altitude01 ?? null,
          pointerTargetHeading: h,
        };
      }
    }

    // Draw phase: fly through stroke waypoints with pen down
    while (m.waypointIdx < stroke.points.length) {
      const wp = stroke.points[m.waypointIdx];
      const dist = Math.hypot(wp.x - f.x, wp.y - f.y);
      const isLast = m.waypointIdx === stroke.points.length - 1;
      const tol = isLast ? m.tolerancePx : m.tolerancePx * 1.15;
      if (dist <= tol) {
        m.waypointIdx++;
      } else {
        break;
      }
    }

    if (m.waypointIdx >= stroke.points.length || m.strokeElapsedSec >= m.maxSecPerStroke) {
      this.host.setPaintEnabled(false);
      this.host.breakPaintStroke();
      m.strokeIdx++;
      m.phase = 'init';
      m.leadInPoint = null;
      m.strokeElapsedSec = 0;
      if (m.strokeIdx >= m.strokes.length) {
        this.finishMission();
        return null;
      }
      return {
        steer: 0,
        boost: false,
        climbAxis: 0,
        climbEdge: false,
        diveEdge: false,
        targetAltitude01: m.altitude01 ?? null,
        pointerTargetHeading: f.heading,
      };
    }

    const target = stroke.points[m.waypointIdx];
    const desiredHeading = Math.atan2(target.y - f.y, target.x - f.x);

    return {
      steer: 0,
      boost: stroke.boost ?? false,
      climbAxis: 0,
      climbEdge: false,
      diveEdge: false,
      targetAltitude01: m.altitude01 ?? null,
      pointerTargetHeading: desiredHeading,
    };
  }

  private beginStroke(m: ActiveMission, stroke: AutopilotStroke): void {
    const p0 = stroke.points[0];
    const p1 = stroke.points[1];
    const initHeading = Math.atan2(p1.y - p0.y, p1.x - p0.x);

    this.host.setPaintEnabled(false);
    this.host.breakPaintStroke();

    const color = stroke.color ?? m.defaultColor;
    if (color) this.host.setPaintColor(color, stroke.glowColor);
    const width = stroke.width ?? m.defaultWidth;
    if (width !== undefined) this.host.setPaintWidth(width);

    if (stroke.repositionStart === true) {
      this.host.teleportCoord(p0.x, p0.y, initHeading);
      m.waypointIdx = 1;
      m.phase = 'draw';
      m.leadInPoint = null;
      if (m.paint) this.host.setPaintEnabled(true);
    } else {
      const leadDist = Math.max(0, stroke.leadInPx ?? 65);
      if (leadDist > 0) {
        m.leadInPoint = {
          x: p0.x - Math.cos(initHeading) * leadDist,
          y: p0.y - Math.sin(initHeading) * leadDist,
        };
        m.phase = 'approach_lead';
      } else {
        m.leadInPoint = null;
        m.phase = 'approach_start';
      }
      m.waypointIdx = 0;
    }
    m.strokeElapsedSec = 0;
  }

  private finishMission(): void {
    const m = this.mission;
    if (!m) return;
    this.mission = null;
    this.host.setPaintEnabled(false);
    this.host.breakPaintStroke();
    m.resolve({
      completed: true,
      cancelled: false,
      strokesCompleted: m.strokes.length,
      simElapsedSec: Math.round(m.totalSimSec * 100) / 100,
    });
  }
}
