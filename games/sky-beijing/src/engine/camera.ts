import { ALTITUDE_TIER_META } from '../types';
import { type Rect, WORLD_SIZE } from './dzi';

export interface CameraTarget {
  /** Aircraft world X in coarse pixel coordinates (0..17408). */
  x: number;
  /** Aircraft world Y in coarse pixel coordinates (0..17408). */
  y: number;
  /** World-space velocity X (world px / sec) for smooth lookahead. */
  vx?: number;
  /** World-space velocity Y (world px / sec) for smooth lookahead. */
  vy?: number;
  /** Continuous normalized altitude: 0.04 (Ultra-Low) .. 1.35 (Stratosphere). */
  altitude: number;
  /** Normalized speed factor (0..2.4) for dynamic speed zoom-out & lookahead stretch. */
  speedRatio?: number;
  /** Extra 0..1 boost/surge/Mach intensity for forward stretch & FOV pull-out. */
  boostIntensity?: number;
  /** Aircraft-specific camera punch multiplier (default 1.0). */
  cameraPunch?: number;
  /** Continuous 0..1 high-frequency micro-rumble (boost / Mach / barrel ram / power dive). */
  rumble?: number;
  /** Normalized turn/bank input (-1..1) for dynamic banking camera roll. */
  bank?: number;
  /** Optional explicit zoom override (CSS px per world px). */
  zoomOverride?: number;
}

export interface FlightCameraConfig {
  /** Zoom at ultra_low (normAlt 0.04), CSS px per coarse world px. */
  ultraLowAltZoom: number;
  /** Zoom at low (normAlt 0.15), CSS px per coarse world px. */
  lowAltZoom: number;
  /** Zoom at mid (normAlt 0.50), CSS px per coarse world px. */
  midAltZoom: number;
  /** Zoom at high (normAlt 0.92), CSS px per coarse world px. */
  highAltZoom: number;
  /** Zoom at stratosphere (normAlt 1.35), CSS px per coarse world px. */
  stratosphereAltZoom: number;
  /** Maximum zoom allowed (8.5 ≈ 1:1 native fine-5th-ring pixel art). */
  maxZoom: number;
  /** Minimum zoom allowed (supports panoramic Stratosphere view of all Greater Beijing). */
  minZoom: number;
  /** Base lookahead lead time in seconds. */
  lookaheadSec: number;
  /** Base maximum lookahead offset as a fraction of min(viewportW, viewportH). */
  maxLookaheadViewportFrac: number;
  /** Maximum camera roll angle in radians (crisp while communicating G-force). */
  maxRollRad: number;
  /** Exponential damping rates (higher = snappier). */
  positionDamping: number;
  leadDamping: number;
  zoomDamping: number;
  rollDamping: number;
  /** Maximum shake displacement in CSS pixels at trauma = 1. */
  maxShakePx: number;
  /** Trauma decay rate per second. */
  shakeDecay: number;
  /** World boundary margin in world pixels across the full 17408×17408 Beijing canvas. */
  worldPadding: number;
}

export const DEFAULT_CAMERA_CONFIG: FlightCameraConfig = {
  ultraLowAltZoom: ALTITUDE_TIER_META.ultra_low.baseZoom,
  lowAltZoom: ALTITUDE_TIER_META.low.baseZoom,
  midAltZoom: ALTITUDE_TIER_META.mid.baseZoom,
  highAltZoom: ALTITUDE_TIER_META.high.baseZoom,
  stratosphereAltZoom: ALTITUDE_TIER_META.stratosphere.baseZoom,
  maxZoom: 8.5,
  minZoom: 0.18,
  lookaheadSec: 0.48,
  maxLookaheadViewportFrac: 0.2,
  maxRollRad: 0.078,
  positionDamping: 8.8,
  leadDamping: 5.5,
  zoomDamping: 7.2,
  rollDamping: 7.4,
  maxShakePx: 18,
  shakeDecay: 2.4,
  worldPadding: 64,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function expFactor(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * Math.max(0, dt));
}

interface MonotoneSpline {
  readonly xs: readonly number[];
  readonly ys: readonly number[];
  readonly ms: readonly number[];
}

/** Builds a C1-continuous, strictly monotonic Fritsch-Carlson cubic Hermite spline. */
function buildMonotoneSpline(xs: readonly number[], ys: readonly number[]): MonotoneSpline {
  const n = xs.length;
  const ds: number[] = [];
  const hs: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const h = xs[i + 1] - xs[i];
    hs.push(h);
    ds.push((ys[i + 1] - ys[i]) / h);
  }
  const ms = new Array<number>(n).fill(0);
  ms[0] = ds[0];
  ms[n - 1] = ds[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (ds[i - 1] * ds[i] <= 0) {
      ms[i] = 0;
    } else {
      const w1 = 2 * hs[i] + hs[i - 1];
      const w2 = hs[i] + 2 * hs[i - 1];
      ms[i] = (w1 + w2) / (w1 / ds[i - 1] + w2 / ds[i]);
    }
  }
  return { xs, ys, ms };
}

function evalMonotoneSpline(sp: MonotoneSpline, x: number): number {
  const { xs, ys, ms } = sp;
  const last = xs.length - 1;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[last]) return ys[last];
  let i = 0;
  while (i < last - 1 && x > xs[i + 1]) i++;
  const h = xs[i + 1] - xs[i];
  const t = (x - xs[i]) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * ys[i] +
    (t3 - 2 * t2 + t) * h * ms[i] +
    (-2 * t3 + 3 * t2) * ys[i + 1] +
    (t3 - t2) * h * ms[i + 1]
  );
}

export class FlightCamera {
  x: number;
  y: number;
  zoom: number;
  roll = 0;
  viewportWidth: number;
  viewportHeight: number;

  private leadX = 0;
  private leadY = 0;
  private shakeTrauma = 0;
  private shakeTime = 0;
  private rumbleTime = 0;
  private shakeOffsetX = 0;
  private shakeOffsetY = 0;
  private punchX = 0;
  private punchY = 0;
  private zoomPunch = 0;
  private lastVx = 0;
  private lastVy = 0;
  private readonly cfg: FlightCameraConfig;
  private readonly logZoomSpline: MonotoneSpline;

  constructor(
    initialX = 7283.3,
    initialY = 10427.4,
    viewportWidth = 1280,
    viewportHeight = 720,
    config: Partial<FlightCameraConfig> = {}
  ) {
    this.cfg = { ...DEFAULT_CAMERA_CONFIG, ...config };
    this.logZoomSpline = buildMonotoneSpline(
      [
        ALTITUDE_TIER_META.ultra_low.normAlt,
        ALTITUDE_TIER_META.low.normAlt,
        ALTITUDE_TIER_META.mid.normAlt,
        ALTITUDE_TIER_META.high.normAlt,
        ALTITUDE_TIER_META.stratosphere.normAlt,
      ],
      [
        Math.log(this.cfg.ultraLowAltZoom),
        Math.log(this.cfg.lowAltZoom),
        Math.log(this.cfg.midAltZoom),
        Math.log(this.cfg.highAltZoom),
        Math.log(this.cfg.stratosphereAltZoom),
      ]
    );
    this.x = clamp(initialX, this.cfg.worldPadding, WORLD_SIZE - this.cfg.worldPadding);
    this.y = clamp(initialY, this.cfg.worldPadding, WORLD_SIZE - this.cfg.worldPadding);
    this.zoom = this.cfg.midAltZoom;
    this.viewportWidth = Math.max(1, viewportWidth);
    this.viewportHeight = Math.max(1, viewportHeight);
  }

  setViewport(width: number, height: number): void {
    this.viewportWidth = Math.max(1, width);
    this.viewportHeight = Math.max(1, height);
  }

  /**
   * Computes desired zoom across continuous altitude [0.04..1.35] via a single C1-smooth
   * monotone cubic spline in log-zoom — zero slope kinks across band thresholds.
   */
  targetZoomForAltitude(
    altitude: number,
    speedRatio = 0,
    boostIntensity = 0,
    cameraPunch = 1
  ): number {
    const baseZoom = Math.exp(evalMonotoneSpline(this.logZoomSpline, altitude));
    const sr = clamp(speedRatio, 0, 2.4);
    const punchScale = clamp(cameraPunch, 0.65, 1.5);
    const cruisePull = Math.min(0.08, sr * 0.1);
    const highSpeedSurge = Math.max(0, sr - 0.6) * 0.17 + clamp(boostIntensity, 0, 1) * 0.14;
    const totalPullback = clamp((cruisePull + highSpeedSurge) * punchScale, 0, 0.35);
    const zoomWithPunch = baseZoom * (1 - totalPullback) * (1 + this.zoomPunch);
    return clamp(zoomWithPunch, this.cfg.minZoom, this.cfg.maxZoom);
  }

  /** Immediately snaps camera to a target without smoothing (e.g. run start / teleport). */
  snapTo(target: CameraTarget): void {
    this.x = clamp(target.x, this.cfg.worldPadding, WORLD_SIZE - this.cfg.worldPadding);
    this.y = clamp(target.y, this.cfg.worldPadding, WORLD_SIZE - this.cfg.worldPadding);
    this.leadX = 0;
    this.leadY = 0;
    this.zoomPunch = 0;
    this.zoom = clamp(
      target.zoomOverride ??
        this.targetZoomForAltitude(
          target.altitude,
          target.speedRatio ?? 0,
          target.boostIntensity ?? 0,
          target.cameraPunch ?? 1
        ),
      this.cfg.minZoom,
      this.cfg.maxZoom
    );
    this.roll = 0;
    this.shakeTrauma = 0;
    this.shakeOffsetX = 0;
    this.shakeOffsetY = 0;
    this.punchX = 0;
    this.punchY = 0;
    this.lastVx = target.vx ?? 0;
    this.lastVy = target.vy ?? 0;
  }

  /** Adds screen shake trauma in [0..1] (e.g. 0.06 boost ignition, 0.7 thunder crack). */
  addTrauma(amount: number): void {
    this.shakeTrauma = clamp(this.shakeTrauma + Math.max(0, amount), 0, 1);
  }

  /** Applies a decaying directional screen-space punch in CSS px (e.g. ignition recoil or hit kick). */
  addPunch(dxPx: number, dyPx: number): void {
    this.punchX = clamp(this.punchX + dxPx, -28, 28);
    this.punchY = clamp(this.punchY + dyPx, -28, 28);
  }

  /** Applies a decaying zoom impulse (negative = FOV kick-out on Mach/Boost, positive = impact punch). */
  addZoomPunch(delta: number): void {
    this.zoomPunch = clamp(this.zoomPunch + delta, -0.18, 0.14);
  }

  /** Advances camera smoothing, velocity lookahead, banking roll, rumble, and screen shake. */
  update(dt: number, target: CameraTarget): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    const vx = target.vx ?? 0;
    const vy = target.vy ?? 0;
    this.lastVx = vx;
    this.lastVy = vy;

    const speedRatio = clamp(target.speedRatio ?? 0, 0, 2.4);
    const boostIntensity = clamp(target.boostIntensity ?? Math.max(0, (speedRatio - 0.72) / 0.72), 0, 1);
    const cameraPunch = clamp(target.cameraPunch ?? 1, 0.65, 1.5);
    const autoRumble = clamp((speedRatio - 1.08) / 0.85, 0, 0.42);
    const rumble = clamp(Math.max(target.rumble ?? 0, autoRumble), 0, 1);

    const punchDecay = expFactor(9.5, safeDt);
    this.zoomPunch = lerp(this.zoomPunch, 0, expFactor(6.5, safeDt));
    this.punchX = lerp(this.punchX, 0, punchDecay);
    this.punchY = lerp(this.punchY, 0, punchDecay);

    const desiredZoom = clamp(
      target.zoomOverride ??
        this.targetZoomForAltitude(target.altitude, speedRatio, boostIntensity, cameraPunch),
      this.cfg.minZoom,
      this.cfg.maxZoom
    );
    const zBlend = expFactor(this.cfg.zoomDamping + boostIntensity * 2.2, safeDt);
    this.zoom = Math.exp(lerp(Math.log(this.zoom), Math.log(desiredZoom), zBlend));

    const surgeStretch = 1 + Math.max(0, speedRatio - 0.5) * 0.6 + boostIntensity * 0.52;
    const maxViewportFrac = clamp(
      this.cfg.maxLookaheadViewportFrac +
        (Math.max(0, speedRatio - 0.55) * 0.07 + boostIntensity * 0.07) * cameraPunch,
      this.cfg.maxLookaheadViewportFrac,
      0.33
    );
    const maxWorldLead =
      (Math.min(this.viewportWidth, this.viewportHeight) * maxViewportFrac) /
      Math.max(this.cfg.minZoom, this.zoom);
    let targetLeadX = vx * this.cfg.lookaheadSec * surgeStretch;
    let targetLeadY = vy * this.cfg.lookaheadSec * surgeStretch;
    const leadMag = Math.hypot(targetLeadX, targetLeadY);
    if (leadMag > maxWorldLead && leadMag > 1e-6) {
      const scale = maxWorldLead / leadMag;
      targetLeadX *= scale;
      targetLeadY *= scale;
    }

    const lBlend = expFactor(this.cfg.leadDamping, safeDt);
    this.leadX = lerp(this.leadX, targetLeadX, lBlend);
    this.leadY = lerp(this.leadY, targetLeadY, lBlend);

    const desiredX = clamp(
      target.x + this.leadX,
      this.cfg.worldPadding,
      WORLD_SIZE - this.cfg.worldPadding
    );
    const desiredY = clamp(
      target.y + this.leadY,
      this.cfg.worldPadding,
      WORLD_SIZE - this.cfg.worldPadding
    );
    const pBlend = expFactor(this.cfg.positionDamping, safeDt);
    this.x = lerp(this.x, desiredX, pBlend);
    this.y = lerp(this.y, desiredY, pBlend);

    const rollBoost = 0.85 + Math.min(0.45, speedRatio * 0.3);
    const desiredRoll = clamp(target.bank ?? 0, -1, 1) * this.cfg.maxRollRad * rollBoost;
    this.roll = lerp(this.roll, desiredRoll, expFactor(this.cfg.rollDamping, safeDt));

    let shakeX = this.punchX;
    let shakeY = this.punchY;

    if (this.shakeTrauma > 0) {
      this.shakeTime += safeDt * 46;
      const shakePower = this.shakeTrauma * this.shakeTrauma * this.cfg.maxShakePx;
      shakeX += Math.sin(this.shakeTime * 1.7 + 0.4) * shakePower;
      shakeY += Math.cos(this.shakeTime * 2.3 + 1.1) * shakePower;
      this.shakeTrauma = Math.max(0, this.shakeTrauma - this.cfg.shakeDecay * safeDt);
    }

    if (rumble > 0.01) {
      this.rumbleTime += safeDt * 72;
      const amp = rumble * 1.15 * cameraPunch;
      shakeX += Math.sin(this.rumbleTime * 2.1) * amp;
      shakeY += Math.cos(this.rumbleTime * 2.9 + 0.7) * amp;
    }

    this.shakeOffsetX = shakeX;
    this.shakeOffsetY = shakeY;
  }

  getVelocity(): { vx: number; vy: number } {
    return { vx: this.lastVx, vy: this.lastVy };
  }

  getShakeOffset(): { x: number; y: number } {
    return { x: this.shakeOffsetX, y: this.shakeOffsetY };
  }

  /** Projects a coarse world coordinate to CSS screen pixels. */
  worldToScreen(worldX: number, worldY: number): { x: number; y: number } {
    const dx = (worldX - this.x) * this.zoom;
    const dy = (worldY - this.y) * this.zoom;
    const cos = Math.cos(-this.roll);
    const sin = Math.sin(-this.roll);
    return {
      x: this.viewportWidth * 0.5 + this.shakeOffsetX + dx * cos - dy * sin,
      y: this.viewportHeight * 0.5 + this.shakeOffsetY + dx * sin + dy * cos,
    };
  }

  /** Projects a CSS screen pixel coordinate back to coarse world coordinates. */
  screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    const rx = screenX - this.viewportWidth * 0.5 - this.shakeOffsetX;
    const ry = screenY - this.viewportHeight * 0.5 - this.shakeOffsetY;
    const cos = Math.cos(this.roll);
    const sin = Math.sin(this.roll);
    return {
      x: this.x + (rx * cos - ry * sin) / this.zoom,
      y: this.y + (rx * sin + ry * cos) / this.zoom,
    };
  }

  /** Axis-aligned world bounding box covering all 4 screen corners. */
  getVisibleWorldBounds(): Rect {
    const c0 = this.screenToWorld(0, 0);
    const c1 = this.screenToWorld(this.viewportWidth, 0);
    const c2 = this.screenToWorld(this.viewportWidth, this.viewportHeight);
    const c3 = this.screenToWorld(0, this.viewportHeight);

    const minX = Math.min(c0.x, c1.x, c2.x, c3.x);
    const maxX = Math.max(c0.x, c1.x, c2.x, c3.x);
    const minY = Math.min(c0.y, c1.y, c2.y, c3.y);
    const maxY = Math.max(c0.y, c1.y, c2.y, c3.y);
    return [minX, minY, maxX - minX, maxY - minY];
  }

  /**
   * Applies the camera world->screen transform directly to a Canvas2D context.
   * After calling this, coordinates passed to Canvas2D are in coarse world pixels.
   */
  applyWorldTransform(ctx: CanvasRenderingContext2D, dpr = 1): void {
    const cx = (this.viewportWidth * 0.5 + this.shakeOffsetX) * dpr;
    const cy = (this.viewportHeight * 0.5 + this.shakeOffsetY) * dpr;
    const scale = this.zoom * dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(cx, cy);
    if (Math.abs(this.roll) > 1e-5) {
      ctx.rotate(-this.roll);
    }
    ctx.scale(scale, scale);
    ctx.translate(-this.x, -this.y);
  }
}
