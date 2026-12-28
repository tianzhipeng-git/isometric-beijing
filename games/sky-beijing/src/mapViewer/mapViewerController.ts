import { preloadCraftSprite } from '../art/imageSprites';
import { drawAircraft } from '../art/pixelSprites';
import { FlightCamera } from '../engine/camera';
import { WORLD_SIZE } from '../engine/dzi';
import { MapRenderer } from '../engine/mapRenderer';
import { getActiveQualityProfile } from '../engine/mobileProfile';
import { TileCache } from '../engine/tileCache';
import { drawEnhancedAircraft } from '../game/aircraftRenderer';
import type { FlightRules } from '../game/modes/types';
import {
  createEmptyModifiers,
  createFlightState,
  stepFlightPhysics,
  type FlightInput,
  type FlightState,
} from '../game/physics';
import { MAP_CONSTANTS, type WeatherState } from '../types';

export type MapViewerMode = 'pan' | 'kite';

const MIN_PAN_ZOOM = 0.06;
const MAX_PAN_ZOOM = 8.5;
const WORLD_PADDING = 64;

const KITE_RULES: FlightRules = {
  invulnerable: true,
  infiniteBoost: true,
  zeroSkillCooldown: true,
  unlockAllAltitudes: true,
  calmAirspace: true,
  allowBrake: true,
};

const CALM_WEATHER: WeatherState = {
  phase: 'noon',
  nextPhase: 'noon',
  blend: 0,
  windX: 0,
  windY: 0,
  gustStrength: 0,
  lightningFlash: 0,
  cycleLoop: 0,
};

const EMPTY_MODS = createEmptyModifiers();

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function expBlend(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * Math.max(0, dt));
}

export interface MapViewerCallbacks {
  onModeChange?: (mode: MapViewerMode) => void;
  onDraggingChange?: (dragging: boolean) => void;
}

export class MapViewerController {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly callbacks: MapViewerCallbacks;
  private readonly camera: FlightCamera;
  private readonly mapRenderer: MapRenderer;

  private mode: MapViewerMode = 'pan';
  private flight: FlightState;
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private elapsedSec = 0;
  private dpr = 1;
  private destroyed = false;

  // Pan mode state
  private targetPanX: number;
  private targetPanY: number;
  private targetPanZoom: number;
  private activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist = 0;
  private pinchStartZoom = 1;
  private pinchAnchorWorld: { x: number; y: number } | null = null;
  private isDragging = false;

  // Kite pointer-steer state (dragging in kite mode steers toward pointer)
  private kitePointerId: number | null = null;
  private kitePointerScreen = { x: 0, y: 0 };

  // Keyboard state
  private keysDown = new Set<string>();

  constructor(canvas: HTMLCanvasElement, callbacks: MapViewerCallbacks = {}) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    this.ctx = ctx;
    this.callbacks = callbacks;

    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.camera = new FlightCamera(
      MAP_CONSTANTS.START_COORD.x,
      MAP_CONSTANTS.START_COORD.y,
      width,
      height,
      { minZoom: MIN_PAN_ZOOM, maxZoom: MAX_PAN_ZOOM, worldPadding: WORLD_PADDING }
    );
    this.camera.zoom = 1.15;
    this.targetPanX = this.camera.x;
    this.targetPanY = this.camera.y;
    this.targetPanZoom = this.camera.zoom;

    this.mapRenderer = new MapRenderer(new TileCache(), undefined, undefined, undefined, true);
    this.mapRenderer.setQualityProfile(getActiveQualityProfile());
    void this.mapRenderer.loadManifest();
    void preloadCraftSprite('swallow-kite');

    this.flight = createFlightState(
      'swallow-kite',
      { x: this.camera.x, y: this.camera.y },
      -Math.PI * 0.5,
      KITE_RULES
    );

    this.resize();
    this.bindEvents();
    this.installDevDebug();
  }

  start(): void {
    if (this.rafId !== null || this.destroyed) return;
    this.lastFrameMs = performance.now();
    const tick = (now: number) => {
      if (this.destroyed) return;
      const dt = Math.min(0.05, Math.max(0, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.elapsedSec += dt;
      this.update(dt);
      this.render();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  getMode(): MapViewerMode {
    return this.mode;
  }

  setMode(nextMode: MapViewerMode): void {
    if (this.mode === nextMode) return;
    this.activePointers.clear();
    this.pinchAnchorWorld = null;
    this.kitePointerId = null;
    this.setDragging(false);

    if (nextMode === 'kite') {
      const alt = this.altitudeForZoom(this.camera.zoom);
      this.flight = createFlightState(
        'swallow-kite',
        { x: this.camera.x, y: this.camera.y },
        this.flight.heading,
        KITE_RULES
      );
      this.flight.altitude01 = alt;
      this.flight.targetAltitude01 = null;
      this.camera.snapTo({
        x: this.flight.x,
        y: this.flight.y,
        vx: this.flight.vx,
        vy: this.flight.vy,
        altitude: this.flight.altitude01,
        speedRatio: this.flight.speedRatio,
        cameraPunch: this.flight.cameraPunch,
      });
    } else {
      this.camera.roll = 0;
      this.targetPanX = this.camera.x;
      this.targetPanY = this.camera.y;
      this.targetPanZoom = clamp(this.camera.zoom, MIN_PAN_ZOOM, MAX_PAN_ZOOM);
    }

    this.mode = nextMode;
    this.callbacks.onModeChange?.(nextMode);
  }

  toggleMode(): void {
    this.setMode(this.mode === 'pan' ? 'kite' : 'pan');
  }

  destroy(): void {
    this.destroyed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindEvents();
    this.mapRenderer.dispose();
    if (import.meta.env.DEV) {
      delete (window as Window & { __MAP_VIEWER_DEBUG__?: unknown }).__MAP_VIEWER_DEBUG__;
    }
  }

  private altitudeForZoom(zoom: number): number {
    // Invert monotonically decreasing camera.targetZoomForAltitude(alt) via binary search
    let lo = 0.04;
    let hi = 1.35;
    for (let i = 0; i < 16; i += 1) {
      const mid = (lo + hi) * 0.5;
      if (this.camera.targetZoomForAltitude(mid, 1, 0, this.flight.cameraPunch) > zoom) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return (lo + hi) * 0.5;
  }

  private setDragging(dragging: boolean): void {
    if (this.isDragging === dragging) return;
    this.isDragging = dragging;
    this.callbacks.onDraggingChange?.(dragging);
  }

  private update(dt: number): void {
    if (this.mode === 'pan') {
      this.updatePanMode(dt);
    } else {
      this.updateKiteMode(dt);
    }

    if (import.meta.env.DEV) {
      if (!Number.isFinite(this.camera.x) || !Number.isFinite(this.camera.y) || !Number.isFinite(this.camera.zoom)) {
        throw new Error(`MapViewer non-finite camera state: (${this.camera.x}, ${this.camera.y}, z=${this.camera.zoom})`);
      }
    }
  }

  private updatePanMode(dt: number): void {
    let moveX = 0;
    let moveY = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) moveX -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) moveX += 1;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) moveY -= 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) moveY += 1;

    if (moveX !== 0 || moveY !== 0) {
      const len = Math.hypot(moveX, moveY);
      const speedWorld = (560 / Math.max(MIN_PAN_ZOOM, this.camera.zoom)) * dt;
      this.targetPanX = clamp(
        this.targetPanX + (moveX / len) * speedWorld,
        WORLD_PADDING,
        WORLD_SIZE - WORLD_PADDING
      );
      this.targetPanY = clamp(
        this.targetPanY + (moveY / len) * speedWorld,
        WORLD_PADDING,
        WORLD_SIZE - WORLD_PADDING
      );
    }

    let zoomDir = 0;
    if (this.keysDown.has('Equal') || this.keysDown.has('NumpadAdd')) zoomDir += 1;
    if (this.keysDown.has('Minus') || this.keysDown.has('NumpadSubtract')) zoomDir -= 1;
    if (zoomDir !== 0) {
      this.targetPanZoom = clamp(
        this.targetPanZoom * Math.exp(zoomDir * 1.45 * dt),
        MIN_PAN_ZOOM,
        MAX_PAN_ZOOM
      );
    }

    const blend = this.isDragging ? 1 : expBlend(14, dt);
    this.camera.x = this.camera.x + (this.targetPanX - this.camera.x) * blend;
    this.camera.y = this.camera.y + (this.targetPanY - this.camera.y) * blend;
    this.camera.zoom = Math.exp(
      Math.log(this.camera.zoom) + (Math.log(this.targetPanZoom) - Math.log(this.camera.zoom)) * expBlend(16, dt)
    );
    this.camera.roll = this.camera.roll * (1 - expBlend(14, dt));
  }

  private updateKiteMode(dt: number): void {
    let steer = 0;
    if (this.keysDown.has('KeyA') || this.keysDown.has('ArrowLeft')) steer -= 1;
    if (this.keysDown.has('KeyD') || this.keysDown.has('ArrowRight')) steer += 1;

    let climbAxis = 0;
    if (this.keysDown.has('KeyW') || this.keysDown.has('ArrowUp')) climbAxis += 1;
    if (this.keysDown.has('KeyS') || this.keysDown.has('ArrowDown')) climbAxis -= 1;

    let pointerTargetHeading: number | null = null;
    if (steer === 0 && this.kitePointerId !== null) {
      const worldPt = this.camera.screenToWorld(this.kitePointerScreen.x, this.kitePointerScreen.y);
      const dx = worldPt.x - this.flight.x;
      const dy = worldPt.y - this.flight.y;
      if (dx * dx + dy * dy > 16) {
        pointerTargetHeading = Math.atan2(dy, dx);
      }
    }

    const input: FlightInput = {
      steer,
      boost: this.keysDown.has('Space'),
      climbAxis,
      climbEdge: false,
      diveEdge: false,
      pointerTargetHeading,
    };

    stepFlightPhysics(this.flight, input, CALM_WEATHER, EMPTY_MODS, dt);

    if (import.meta.env.DEV) {
      if (!Number.isFinite(this.flight.x) || !Number.isFinite(this.flight.y)) {
        throw new Error(`MapViewer non-finite kite state: (${this.flight.x}, ${this.flight.y})`);
      }
    }

    this.camera.update(dt, {
      x: this.flight.x,
      y: this.flight.y,
      vx: this.flight.vx,
      vy: this.flight.vy,
      altitude: this.flight.altitude01,
      speedRatio: this.flight.speedRatio,
      boostIntensity: this.flight.boosting ? 0.65 : 0,
      cameraPunch: this.flight.cameraPunch,
      bank: this.flight.bankAngle,
    });
  }

  private render(): void {
    const ctx = this.ctx;
    const alt = this.mode === 'kite' ? this.flight.altitude01 : this.altitudeForZoom(this.camera.zoom);

    this.mapRenderer.render(ctx, this.camera, {
      altitude: alt,
      elapsedTime: this.elapsedSec,
      atmosphere: 'noon',
      dpr: this.dpr,
    });

    if (this.mode === 'kite') {
      const scr = this.camera.worldToScreen(this.flight.x, this.flight.y);
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      drawEnhancedAircraft(ctx, {
        aircraftId: 'swallow-kite',
        skinId: this.flight.skinId,
        flightModel: this.flight.flightModel,
        x: scr.x,
        y: scr.y,
        heading: this.flight.heading - this.camera.roll,
        bank: this.flight.bankAngle,
        altitude01: this.flight.altitude01,
        pitchAngle: this.flight.pitchAngle,
        altVelocity: this.flight.altVelocity,
        time: this.elapsedSec,
        boosting: this.flight.boosting,
        airbraking: this.flight.airbrakeActive,
        diveSurging: false,
        shields: 0,
        rank: 1,
        scale: 1.16,
        shadowAlphaMul: 1,
        fallbackDraw: () =>
          drawAircraft(ctx, {
            aircraftId: 'swallow-kite',
            skinId: this.flight.skinId,
            x: scr.x,
            y: scr.y,
            heading: this.flight.heading - this.camera.roll,
            bank: this.flight.bankAngle,
            altitude01: this.flight.altitude01,
            time: this.elapsedSec,
            boosting: this.flight.boosting,
            scale: 1.16,
            shadowAlphaMul: 1,
          }),
      });
      ctx.restore();
    }
  }

  private zoomAtScreenPoint(screenX: number, screenY: number, zoomFactor: number): void {
    const before = this.camera.screenToWorld(screenX, screenY);
    const nextZoom = clamp(this.targetPanZoom * zoomFactor, MIN_PAN_ZOOM, MAX_PAN_ZOOM);
    this.targetPanZoom = nextZoom;
    this.camera.zoom = nextZoom;
    const after = this.camera.screenToWorld(screenX, screenY);
    const nextX = clamp(this.camera.x + (before.x - after.x), WORLD_PADDING, WORLD_SIZE - WORLD_PADDING);
    const nextY = clamp(this.camera.y + (before.y - after.y), WORLD_PADDING, WORLD_SIZE - WORLD_PADDING);
    this.camera.x = nextX;
    this.camera.y = nextY;
    this.targetPanX = nextX;
    this.targetPanY = nextY;
  }

  private readonly handleResize = (): void => {
    this.resize();
  };

  private resize(): void {
    const profile = getActiveQualityProfile();
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    this.dpr = Math.min(profile.dprCap, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.camera.setViewport(width, height);
  }

  private readonly handleWheel = (e: WheelEvent): void => {
    e.preventDefault();
    const normDelta = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
    if (this.mode === 'pan') {
      const factor = Math.exp(-clamp(normDelta, -240, 240) * 0.0022);
      this.zoomAtScreenPoint(e.clientX, e.clientY, factor);
    } else {
      const deltaAlt = clamp(normDelta, -240, 240) * 0.0009;
      const base = this.flight.targetAltitude01 ?? this.flight.altitude01;
      this.flight.targetAltitude01 = clamp(base + deltaAlt, 0.04, 1.35);
    }
  };

  private readonly handleDoubleClick = (e: MouseEvent): void => {
    if (this.mode !== 'pan') return;
    this.zoomAtScreenPoint(e.clientX, e.clientY, 1.8);
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    this.canvas.setPointerCapture(e.pointerId);

    if (this.mode === 'kite') {
      this.kitePointerId = e.pointerId;
      this.kitePointerScreen = { x: e.clientX, y: e.clientY };
      return;
    }

    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.activePointers.size === 1) {
      this.setDragging(true);
    } else if (this.activePointers.size === 2) {
      const [p1, p2] = Array.from(this.activePointers.values());
      this.pinchStartDist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      this.pinchStartZoom = this.camera.zoom;
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;
      this.pinchAnchorWorld = this.camera.screenToWorld(midX, midY);
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (this.mode === 'kite') {
      if (this.kitePointerId === e.pointerId) {
        this.kitePointerScreen = { x: e.clientX, y: e.clientY };
      }
      return;
    }

    const prev = this.activePointers.get(e.pointerId);
    if (!prev) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size === 1) {
      const dx = (e.clientX - prev.x) / this.camera.zoom;
      const dy = (e.clientY - prev.y) / this.camera.zoom;
      this.targetPanX = clamp(this.targetPanX - dx, WORLD_PADDING, WORLD_SIZE - WORLD_PADDING);
      this.targetPanY = clamp(this.targetPanY - dy, WORLD_PADDING, WORLD_SIZE - WORLD_PADDING);
      this.camera.x = this.targetPanX;
      this.camera.y = this.targetPanY;
    } else if (this.activePointers.size === 2 && this.pinchAnchorWorld) {
      const [p1, p2] = Array.from(this.activePointers.values());
      const dist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
      const nextZoom = clamp(this.pinchStartZoom * (dist / this.pinchStartDist), MIN_PAN_ZOOM, MAX_PAN_ZOOM);
      this.camera.zoom = nextZoom;
      this.targetPanZoom = nextZoom;
      const midX = (p1.x + p2.x) * 0.5;
      const midY = (p1.y + p2.y) * 0.5;
      const after = this.camera.screenToWorld(midX, midY);
      this.camera.x = clamp(
        this.camera.x + (this.pinchAnchorWorld.x - after.x),
        WORLD_PADDING,
        WORLD_SIZE - WORLD_PADDING
      );
      this.camera.y = clamp(
        this.camera.y + (this.pinchAnchorWorld.y - after.y),
        WORLD_PADDING,
        WORLD_SIZE - WORLD_PADDING
      );
      this.targetPanX = this.camera.x;
      this.targetPanY = this.camera.y;
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (this.kitePointerId === e.pointerId) {
      this.kitePointerId = null;
    }
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.pinchAnchorWorld = null;
    }
    if (this.activePointers.size === 0) {
      this.setDragging(false);
    }
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'Tab') {
      e.preventDefault();
      if (!e.repeat) this.toggleMode();
      return;
    }
    if (e.code === 'Space') {
      e.preventDefault();
    }
    if (e.code === 'KeyB' && !e.repeat && this.mode === 'kite') {
      this.flight.airbrakeActive = !this.flight.airbrakeActive;
      return;
    }
    this.keysDown.add(e.code);
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private readonly handleBlur = (): void => {
    this.keysDown.clear();
    this.activePointers.clear();
    this.pinchAnchorWorld = null;
    this.kitePointerId = null;
    this.setDragging(false);
  };

  private bindEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    this.canvas.addEventListener('dblclick', this.handleDoubleClick);
    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    this.canvas.addEventListener('pointermove', this.handlePointerMove);
    this.canvas.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('pointercancel', this.handlePointerUp);
  }

  private unbindEvents(): void {
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.canvas.removeEventListener('wheel', this.handleWheel);
    this.canvas.removeEventListener('dblclick', this.handleDoubleClick);
    this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
    this.canvas.removeEventListener('pointermove', this.handlePointerMove);
    this.canvas.removeEventListener('pointerup', this.handlePointerUp);
    this.canvas.removeEventListener('pointercancel', this.handlePointerUp);
  }

  private installDevDebug(): void {
    if (!import.meta.env.DEV) return;
    (window as Window & { __MAP_VIEWER_DEBUG__?: unknown }).__MAP_VIEWER_DEBUG__ = {
      getState: () => ({
        mode: this.mode,
        camera: { x: this.camera.x, y: this.camera.y, zoom: this.camera.zoom, roll: this.camera.roll },
        kite: {
          aircraftId: this.flight.aircraftId,
          x: this.flight.x,
          y: this.flight.y,
          altitude01: this.flight.altitude01,
          speed: this.flight.speed,
          airbrakeActive: this.flight.airbrakeActive,
        },
        overviewReady: this.mapRenderer.isOverviewReady(),
      }),
      setMode: (mode: MapViewerMode) => this.setMode(mode),
    };
  }
}
