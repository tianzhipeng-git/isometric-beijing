/**
 * Persistent world-space Sky-Canvas Contrail Painting for Free Flight.
 * Records silky-smooth, memory-bounded calligraphic brushstrokes along the aircraft's
 * Beijing flight path for live rendering (`@vfx-artist`) and Postcard export (`@audio-postcard`).
 */

import {
  SKY_PAINT_PALETTE,
  type PaintPoint,
  type PaintStroke,
  type SkyPaintState,
} from '../types';

export const SKY_PAINT_WIDTH_PRESETS = [4, 8, 14, 22] as const;

const MIN_WIDTH = 2;
const MAX_WIDTH = 32;
/** Minimum world-space spacing (coarse px) between consecutive sampled points. */
const BASE_SAMPLE_DIST_PX = 4.5;
/** Tighter sampling threshold when curving sharply so turns remain buttery smooth. */
const CURVE_SAMPLE_DIST_PX = 2.8;
/** Jump distance above which a stroke automatically breaks (e.g. landmark teleport). */
const TELEPORT_BREAK_DIST_PX = 220;
/** Total points cap across all strokes before old strokes are gently decimated. */
const MAX_TOTAL_POINTS = 12000;

function resolveGlowColor(color: string, explicitGlow?: string): string {
  if (explicitGlow) return explicitGlow;
  const preset = SKY_PAINT_PALETTE.find(
    (p) => p.color.toLowerCase() === color.toLowerCase()
  );
  return preset ? preset.glowColor : `${color}88`;
}

export class SkyCanvas {
  private enabled = false;
  private color: string = SKY_PAINT_PALETTE[0].color;
  private glowColor: string = SKY_PAINT_PALETTE[0].glowColor;
  private width: number = SKY_PAINT_WIDTH_PRESETS[1];
  private strokes: PaintStroke[] = [];
  private activeStroke: PaintStroke | null = null;
  private nextStrokeId = 1;
  private totalPoints = 0;

  isEnabled(): boolean {
    return this.enabled;
  }

  toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.breakStroke();
    }
  }

  setColor(color: string, glowColor?: string): void {
    const nextGlow = resolveGlowColor(color, glowColor);
    if (this.color === color && this.glowColor === nextGlow) return;
    this.color = color;
    this.glowColor = nextGlow;
    if (this.activeStroke) {
      this.breakStroke();
    }
  }

  setWidth(width: number): void {
    const clamped = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(width)));
    if (this.width === clamped) return;
    this.width = clamped;
    if (this.activeStroke) {
      this.breakStroke();
    }
  }

  /** Lifts the brush cleanly (e.g. on teleport or brush switch) without creating a straight artifact line. */
  breakStroke(): void {
    if (!this.activeStroke) return;
    if (this.activeStroke.points.length < 2) {
      // Discard single-point dot strokes if the player toggled off immediately
      const idx = this.strokes.indexOf(this.activeStroke);
      if (idx >= 0) {
        this.totalPoints = Math.max(0, this.totalPoints - this.activeStroke.points.length);
        this.strokes.splice(idx, 1);
      }
    }
    this.activeStroke = null;
  }

  /**
   * Flushes the final stroke coordinate (bypassing sampling deadzone so short strokes
   * and final tails are never dropped) and cleanly lifts the brush.
   */
  finishStroke(x: number, y: number, speedRatio = 1, boosting = false): void {
    if (this.activeStroke) {
      const dynamicWidth =
        this.width * (boosting ? 1.28 : 0.9 + Math.min(0.28, Math.max(0, speedRatio) * 0.16));
      const pts = this.activeStroke.points;
      const last = pts[pts.length - 1];
      const distSq = (x - last.x) ** 2 + (y - last.y) ** 2;
      const minSq = pts.length < 2 ? 1e-4 : 0.25;
      if (distSq >= minSq && distSq <= TELEPORT_BREAK_DIST_PX * TELEPORT_BREAK_DIST_PX) {
        pts.push({ x, y, width: dynamicWidth });
        this.totalPoints += 1;
        this.enforceMemoryBudget();
      }
    }
    this.breakStroke();
  }

  /**
   * Samples the aircraft's current world-space coordinate into the active paint stroke
   * using adaptive distance & curvature decimation (or immediate recording when `force` is true).
   */
  sample(x: number, y: number, speedRatio = 1, boosting = false, force = false): boolean {
    if (!this.enabled) {
      if (this.activeStroke) this.breakStroke();
      return false;
    }

    const dynamicWidth =
      this.width * (boosting ? 1.28 : 0.9 + Math.min(0.28, Math.max(0, speedRatio) * 0.16));

    if (!this.activeStroke) {
      this.startNewStroke(x, y, dynamicWidth);
      return true;
    }

    const pts = this.activeStroke.points;
    const last = pts[pts.length - 1];
    const dx = x - last.x;
    const dy = y - last.y;
    const distSq = dx * dx + dy * dy;

    if (distSq > TELEPORT_BREAK_DIST_PX * TELEPORT_BREAK_DIST_PX) {
      this.breakStroke();
      this.startNewStroke(x, y, dynamicWidth);
      return true;
    }

    if (force) {
      if (distSq < 0.25) return false;
      pts.push({ x, y, width: dynamicWidth });
      this.totalPoints += 1;
      this.enforceMemoryBudget();
      return true;
    }

    let minDist = BASE_SAMPLE_DIST_PX;
    if (pts.length >= 2) {
      const prev = pts[pts.length - 2];
      const pdx = last.x - prev.x;
      const pdy = last.y - prev.y;
      const pLen = Math.hypot(pdx, pdy);
      const cLen = Math.sqrt(distSq);
      if (pLen > 1e-4 && cLen > 1e-4) {
        const cosTheta = (pdx * dx + pdy * dy) / (pLen * cLen);
        if (cosTheta < 0.96) {
          minDist = CURVE_SAMPLE_DIST_PX;
        }
      }
    }

    if (distSq < minDist * minDist) return false;

    pts.push({ x, y, width: dynamicWidth });
    this.totalPoints += 1;
    this.enforceMemoryBudget();
    return true;
  }

  /** Removes the most recent stroke (including an active stroke in progress). */
  undo(): boolean {
    if (this.strokes.length === 0) return false;
    const removed = this.strokes.pop()!;
    if (removed === this.activeStroke) {
      this.activeStroke = null;
    }
    this.totalPoints = Math.max(0, this.totalPoints - removed.points.length);
    return true;
  }

  /** Clears all recorded brushstrokes while keeping current brush color/width settings. */
  clear(): void {
    this.strokes = [];
    this.activeStroke = null;
    this.totalPoints = 0;
  }

  getState(): SkyPaintState {
    return {
      enabled: this.enabled,
      color: this.color,
      glowColor: this.glowColor,
      width: this.width,
      strokeCount: this.strokes.length,
      pointCount: this.totalPoints,
      canUndo: this.strokes.length > 0,
    };
  }

  /** Live read-only access to all recorded strokes for `@vfx-artist` real-time rendering. */
  getStrokes(): readonly PaintStroke[] {
    return this.strokes;
  }

  /** Deep-cloned stroke snapshot for `FlightPostcardData.paintStrokes` export. */
  exportStrokes(): PaintStroke[] {
    return this.strokes
      .filter((s) => s.points.length >= 2)
      .map((s) => ({
        id: s.id,
        color: s.color,
        glowColor: s.glowColor,
        width: s.width,
        points: s.points.map((pt): PaintPoint => ({ x: pt.x, y: pt.y, width: pt.width })),
      }));
  }

  private startNewStroke(x: number, y: number, pointWidth: number): void {
    const stroke: PaintStroke = {
      id: this.nextStrokeId++,
      color: this.color,
      glowColor: this.glowColor,
      width: this.width,
      points: [{ x, y, width: pointWidth }],
    };
    this.strokes.push(stroke);
    this.activeStroke = stroke;
    this.totalPoints += 1;
    this.enforceMemoryBudget();
  }

  /** Gently decimates oldest strokes if total points exceed MAX_TOTAL_POINTS so artwork stays intact & fast. */
  private enforceMemoryBudget(): void {
    if (this.totalPoints <= MAX_TOTAL_POINTS) return;
    for (const stroke of this.strokes) {
      if (this.totalPoints <= MAX_TOTAL_POINTS) break;
      if (stroke === this.activeStroke || stroke.points.length <= 24) continue;
      const oldLen = stroke.points.length;
      const reduced: PaintPoint[] = [stroke.points[0]];
      for (let i = 2; i < oldLen - 1; i += 2) {
        reduced.push(stroke.points[i]);
      }
      reduced.push(stroke.points[oldLen - 1]);
      stroke.points = reduced;
      this.totalPoints -= oldLen - reduced.length;
    }
    // Fallback if a single active stroke alone exceeds budget
    if (this.totalPoints > MAX_TOTAL_POINTS && this.activeStroke && this.activeStroke.points.length > 64) {
      const pts = this.activeStroke.points;
      const oldLen = pts.length;
      const reduced: PaintPoint[] = [pts[0]];
      for (let i = 2; i < oldLen - 1; i += 2) {
        reduced.push(pts[i]);
      }
      reduced.push(pts[oldLen - 1]);
      this.activeStroke.points = reduced;
      this.totalPoints -= oldLen - reduced.length;
    }
  }
}
