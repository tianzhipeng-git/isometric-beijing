/**
 * Dev-only runtime diagnostics, fail-fast state invariant checks, error black-box
 * reporting (`/__dev/error` -> `.dev-errors.jsonl`), and `window.__GAME_DEBUG__`
 * handle for Chrome DevTools MCP & live manual-testing inspection.
 */

import { soundEngine, type AudioDiagnosticsSnapshot } from '../audio/soundEngine';
import type { FlightCamera } from '../engine/camera';
import type {
  AircraftId, CourierLoadoutConfig, ExpressDifficultyId, GameMode, PaintStroke, SkyPaintState, SkywritingConfig, WeatherPhase,
} from '../types';
import { CourierSession } from './modes/courierSession';
import { ExpeditionSession } from './modes/expeditionSession';
import type { ExpeditionRaidConfig } from './modes/types';
import {
  DevAutopilot,
  type AutopilotResult,
  type AutopilotStatus,
  type AutopilotStroke,
  type FlyStrokesOptions,
} from './devAutopilot';
import {
  altitudeToMeters,
  altitudeToTier,
  getUnlockedAltitudeBounds,
  type FlightInput,
  type FlightState,
  type FlightStepEvents,
} from './physics';
import type { GameControllerApi, GameStatus, VirtualFlightInput } from './types';
import type { WorldDirector, WorldEvent } from './worldDirector';

export interface DevBreadcrumb {
  t: number;
  event: string;
  detail?: string;
}

export interface DevErrorRecord {
  ts: string;
  source: 'raf' | 'window.error' | 'unhandledrejection' | 'audio';
  message: string;
  stack?: string;
  state: Record<string, unknown>;
  breadcrumbs: DevBreadcrumb[];
}

export interface DevCameraOverride {
  x: number;
  y: number;
  zoom: number;
}

export interface DevDiagnosticsHost {
  controller: GameControllerApi;
  getStatus: () => GameStatus;
  getMode: () => GameMode;
  getElapsedSec: () => number;
  getFlight: () => FlightState;
  getCamera: () => FlightCamera;
  getDirector: () => WorldDirector;
  getUpgrades: () => ReadonlyMap<string, number>;
  getPaintState: () => SkyPaintState;
  breakPaintStroke: () => void;
  addJingchao?: (amount: number) => number;
  addCourierFunds?: (amount: number) => number;
  grantSkyCoins?: (amount: number) => number;
  devBackdoor?: DevBackdoorHandle;
  finishRunNow?: () => void;
  emitSnapshot?: () => void;
  stepFrames: (frames: number, dt?: number) => void;
}

export interface DevBackdoorHandle {
  unlockAllFleetAndSkins: () => void;
  maxAllUpgrades: () => void;
  discoverAllAchievements: () => void;
  unlockAllMuseum: () => void;
  unlockExpeditionApex: () => void;
  refillFlight: () => void;
  resetPlayerState: () => void;
}

export interface ExpeditionDebugHandle {
  spawnLoot: (itemId: string) => unknown;
  triggerBounty: () => boolean;
  completeExtract: () => boolean;
  addJingchao: (amount: number) => number;
}

export interface CourierDebugHandle {
  acceptTopOrder: () => unknown;
  completeNextWaypoint: () => boolean;
  addFunds: (amount: number) => number;
  triggerRushWave: () => boolean;
  finishShift: () => boolean;
}

export interface GameDebugHandle {
  getState: () => Record<string, unknown>;
  getAudioState: () => AudioDiagnosticsSnapshot;
  getBreadcrumbs: () => readonly DevBreadcrumb[];
  getErrors: () => readonly DevErrorRecord[];
  startRun: (
    mode: GameMode,
    aircraftId?: AircraftId,
    raidConfig?: ExpeditionRaidConfig,
    courierConfig?: CourierLoadoutConfig,
    expressDifficultyId?: ExpressDifficultyId,
    skywritingConfig?: SkywritingConfig
  ) => void;
  grantSkyCoins: (amount: number) => number;
  switchAircraft: (aircraftId: AircraftId) => void;
  teleport: (landmarkId: string) => void;
  teleportCoord: (x: number, y: number, heading?: number) => void;
  setWeather: (phase: WeatherPhase) => void;
  setAltitude: (altitude01: number, unclamped?: boolean) => void;
  triggerSkill: () => boolean;
  triggerPowerDive: () => boolean;
  setVirtualInput: (input: Partial<VirtualFlightInput>) => void;
  setPaint: (opts: { enabled?: boolean; color?: string; glowColor?: string; width?: number }) => SkyPaintState;
  clearPaint: () => void;
  undoPaint: () => boolean;
  getPaintState: () => SkyPaintState;
  getPaintStrokes: () => readonly PaintStroke[];
  flyTo: (x: number, y: number, opts?: Omit<FlyStrokesOptions, 'paint'> & { paint?: boolean; boost?: boolean }) => Promise<AutopilotResult>;
  flyPath: (points: readonly { x: number; y: number }[], opts?: FlyStrokesOptions & { boost?: boolean; repositionStart?: boolean }) => Promise<AutopilotResult>;
  flyStrokes: (strokes: readonly AutopilotStroke[], opts?: FlyStrokesOptions) => Promise<AutopilotResult>;
  stopAutopilot: () => void;
  getAutopilotStatus: () => AutopilotStatus;
  setCameraOverride: (override: DevCameraOverride | null) => void;
  step: (frames: number, dt?: number) => void;
  expedition: ExpeditionDebugHandle;
  courier: CourierDebugHandle;
  dev?: DevBackdoorHandle;
  controller: GameControllerApi;
}

declare global {
  interface Window {
    __GAME_DEBUG__?: GameDebugHandle;
  }
}

const FLIGHT_NUMERIC_KEYS = [
  'x', 'y', 'vx', 'vy', 'speed', 'heading', 'angularVelocity',
  'bank', 'bankAngle', 'pitchAngle', 'altitude01', 'altVelocity',
  'altitudeMeters', 'boost', 'speedRatio', 'machFactor', 'gForce',
] as const;

const CAMERA_NUMERIC_KEYS = ['x', 'y', 'zoom', 'roll'] as const;

const TRACKED_WORLD_EVENTS = new Set<WorldEvent['kind']>([
  'deliver', 'vault_claim', 'enclave_discover', 'act_transition',
  'phase_change', 'damage', 'shield_block', 'draft_ready', 'victory', 'run_end',
  'loot_reveal', 'red_bounty', 'rival_smash', 'extract_ready', 'extract_complete',
  'courier_accept', 'courier_pickup', 'courier_dropoff', 'courier_depot', 'courier_warn', 'courier_shift_done',
]);

/** Returns names of any non-finite numeric fields on `FlightState` (empty when healthy). */
export function findNonFiniteFlightFields(flight: FlightState): string[] {
  const bad: string[] = [];
  for (const key of FLIGHT_NUMERIC_KEYS) {
    if (!Number.isFinite(flight[key])) bad.push(key);
  }
  if (flight.targetAltitude01 !== null && !Number.isFinite(flight.targetAltitude01)) {
    bad.push('targetAltitude01');
  }
  return bad;
}

/** Returns names of any non-finite or non-positive zoom fields on `FlightCamera`. */
export function findNonFiniteCameraFields(camera: FlightCamera): string[] {
  const bad: string[] = [];
  for (const key of CAMERA_NUMERIC_KEYS) {
    if (!Number.isFinite(camera[key])) bad.push(key);
  }
  if (camera.zoom <= 0) bad.push('zoom<=0');
  return bad;
}

export class DevDiagnostics {
  private readonly host: DevDiagnosticsHost;
  private readonly breadcrumbs: DevBreadcrumb[] = [];
  private readonly errors: DevErrorRecord[] = [];
  private readonly lastSentAt = new Map<string, number>();
  private readonly autopilot: DevAutopilot;
  private readonly debugHandle: GameDebugHandle;
  private cameraOverride: DevCameraOverride | null = null;
  private audioWatchAccum = 0;
  private bedPausedSec = 0;
  private bgmExpectedSec = 0;

  constructor(host: DevDiagnosticsHost) {
    this.host = host;
    const teleportCoord = (x: number, y: number, heading?: number) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      host.breakPaintStroke();
      const f = host.getFlight();
      f.x = x;
      f.y = y;
      if (heading !== undefined && Number.isFinite(heading)) {
        f.heading = heading;
        f.vx = Math.cos(heading) * f.speed;
        f.vy = Math.sin(heading) * f.speed;
        f.angularVelocity = 0;
        f.bank = 0;
        f.bankAngle = 0;
      }
      if (!this.cameraOverride) {
        host.getCamera().snapTo({ x: f.x, y: f.y, vx: f.vx, vy: f.vy, altitude: f.altitude01 });
      }
    };

    this.autopilot = new DevAutopilot({
      getFlight: host.getFlight,
      teleportCoord,
      setPaintEnabled: (enabled) => host.controller.dispatchModeAction({ type: 'paint_set_enabled', enabled }),
      setPaintColor: (color, glowColor) => host.controller.dispatchModeAction({ type: 'paint_set_color', color, glowColor }),
      setPaintWidth: (width) => host.controller.dispatchModeAction({ type: 'paint_set_width', width }),
      breakPaintStroke: host.breakPaintStroke,
    });

    this.debugHandle = {
      getState: () => this.captureState(),
      getAudioState: () => soundEngine.getAudioDiagnostics(),
      getBreadcrumbs: () => [...this.breadcrumbs],
      getErrors: () => [...this.errors],
      startRun: (mode, aircraftId, raidConfig, courierConfig, expressDifficultyId, skywritingConfig) => {
        this.autopilot.stop();
        this.cameraOverride = null;
        host.controller.startRun(mode, aircraftId, raidConfig, courierConfig, expressDifficultyId, skywritingConfig);
      },
      grantSkyCoins: (amount) => {
        const bal = host.grantSkyCoins?.(amount) ?? host.controller.getProgress().economy.skyCoins;
        this.record('debug.grantSkyCoins', String(amount));
        return bal;
      },
      switchAircraft: (aircraftId) => { host.controller.dispatchModeAction({ type: 'switch_aircraft', aircraftId }); },
      teleport: (landmarkId) => { host.controller.dispatchModeAction({ type: 'teleport_landmark', landmarkId }); },
      teleportCoord,
      setWeather: (phase) => { host.controller.dispatchModeAction({ type: 'set_weather', phase }); },
      setAltitude: (alt01, unclamped = false) => {
        const flight = host.getFlight();
        const { minAlt, maxAlt } = unclamped
          ? { minAlt: 0.04, maxAlt: 1.35 }
          : getUnlockedAltitudeBounds(flight.unlockedAltitudeRange);
        const clamped = Math.max(minAlt, Math.min(maxAlt, alt01));
        flight.altitude01 = clamped;
        flight.targetAltitude01 = null;
        flight.altVelocity = 0;
        flight.altitudeTier = altitudeToTier(clamped, unclamped ? undefined : flight.unlockedAltitudeRange);
        flight.altitudeMeters = altitudeToMeters(clamped);
        this.record('debug.setAltitude', clamped.toFixed(3));
        host.emitSnapshot?.();
      },
      triggerSkill: () => host.controller.triggerSkill(),
      triggerPowerDive: () => host.controller.triggerPowerDive(),
      setVirtualInput: (input) => host.controller.setVirtualInput(input),
      setPaint: (opts) => {
        if (opts.color !== undefined) host.controller.dispatchModeAction({ type: 'paint_set_color', color: opts.color, glowColor: opts.glowColor });
        if (opts.width !== undefined) host.controller.dispatchModeAction({ type: 'paint_set_width', width: opts.width });
        if (opts.enabled !== undefined) host.controller.dispatchModeAction({ type: 'paint_set_enabled', enabled: opts.enabled });
        return host.getPaintState();
      },
      clearPaint: () => { host.controller.dispatchModeAction({ type: 'paint_clear' }); },
      undoPaint: () => host.controller.dispatchModeAction({ type: 'paint_undo' }),
      getPaintState: () => host.getPaintState(),
      getPaintStrokes: () => host.controller.getPaintStrokes(),
      flyTo: (x, y, opts) => this.autopilot.flyTo(x, y, opts),
      flyPath: (pts, opts) => this.autopilot.flyPath(pts, opts),
      flyStrokes: (strokes, opts) => this.autopilot.flyStrokes(strokes, opts),
      stopAutopilot: () => this.autopilot.stop(),
      getAutopilotStatus: () => this.autopilot.getStatus(),
      setCameraOverride: (override) => {
        this.cameraOverride = override;
        if (override) {
          host.getCamera().snapTo({ x: override.x, y: override.y, altitude: host.getFlight().altitude01, zoomOverride: override.zoom });
        }
      },
      step: (frames, dt) => host.stepFrames(frames, dt),
      expedition: {
        spawnLoot: (itemId) => {
          const dir = host.getDirector();
          if (!(dir.session instanceof ExpeditionSession)) return null;
          const res = dir.session.debugSpawnLoot(itemId, dir, host.getFlight());
          this.record('debug.expedition.spawnLoot', itemId);
          host.emitSnapshot?.();
          return res;
        },
        triggerBounty: () => {
          const dir = host.getDirector();
          if (!(dir.session instanceof ExpeditionSession)) return false;
          dir.session.debugTriggerBounty();
          this.record('debug.expedition.triggerBounty');
          host.emitSnapshot?.();
          return true;
        },
        completeExtract: () => {
          const dir = host.getDirector();
          if (!(dir.session instanceof ExpeditionSession)) return false;
          const ok = dir.session.debugCompleteExtract(dir, host.getFlight());
          if (ok) {
            this.record('debug.expedition.completeExtract');
            host.finishRunNow?.();
          }
          return ok;
        },
        addJingchao: (amount) => {
          const bal = host.addJingchao?.(amount) ?? host.controller.getProgress().expeditionStash.jingchao;
          this.record('debug.expedition.addJingchao', String(amount));
          return bal;
        },
      },
      courier: {
        acceptTopOrder: () => {
          const dir = host.getDirector();
          if (!(dir.session instanceof CourierSession)) return null;
          const ord = dir.session.debugAcceptTopOrder(host.getFlight());
          if (ord) {
            this.record('debug.courier.acceptTopOrder', ord.id);
            host.emitSnapshot?.();
          }
          return ord;
        },
        completeNextWaypoint: () => {
          const dir = host.getDirector();
          if (!(dir.session instanceof CourierSession)) return false;
          const ok = dir.session.debugCompleteNextWaypoint(dir, host.getFlight());
          if (ok) {
            this.record('debug.courier.completeNextWaypoint');
            host.emitSnapshot?.();
          }
          return ok;
        },
        addFunds: (amount) => {
          const bal = host.addCourierFunds?.(amount) ?? host.controller.getProgress().courierProfile.courierFunds;
          this.record('debug.courier.addFunds', String(amount));
          return bal;
        },
        triggerRushWave: () => {
          const dir = host.getDirector();
          if (!(dir.session instanceof CourierSession)) return false;
          dir.session.debugTriggerRushWave(dir);
          this.record('debug.courier.triggerRushWave');
          host.emitSnapshot?.();
          return true;
        },
        finishShift: () => {
          const dir = host.getDirector();
          if (!(dir.session instanceof CourierSession)) return false;
          dir.session.debugFinishShift(dir);
          this.record('debug.courier.finishShift');
          host.finishRunNow?.();
          return true;
        },
      },
      dev: host.devBackdoor,
      controller: host.controller,
    };

    if (typeof window !== 'undefined') {
      window.__GAME_DEBUG__ = this.debugHandle;
      window.addEventListener('error', this.handleWindowError);
      window.addEventListener('unhandledrejection', this.handleRejection);
    }
    this.record('init', `${host.getMode()}/${host.getFlight().aircraftId}`);
  }

  consumeAutopilotInput(dt: number): FlightInput | null {
    return this.autopilot.consumeInput(dt);
  }

  getAutopilotSpeedMultiplier(): number {
    return this.autopilot.getSpeedMultiplier();
  }

  applyCameraOverride(camera: FlightCamera): boolean {
    if (!this.cameraOverride) return false;
    camera.x = this.cameraOverride.x;
    camera.y = this.cameraOverride.y;
    camera.zoom = this.cameraOverride.zoom;
    camera.roll = 0;
    return true;
  }

  record(event: string, detail?: string): void {
    const t = Math.round(this.host.getElapsedSec() * 100) / 100;
    this.breadcrumbs.push(detail ? { t, event, detail } : { t, event });
    if (this.breadcrumbs.length > 25) this.breadcrumbs.shift();
  }

  recordStepEvents(flightEvents: FlightStepEvents, worldEvents: readonly WorldEvent[]): void {
    if (flightEvents.triggeredSkill) this.record('skill', flightEvents.triggeredSkill);
    if (flightEvents.triggeredPowerDive) {
      this.record('powerDive', flightEvents.powerDiveFromStratosphere ? 'stratosphere' : 'high');
    }
    if (flightEvents.enteredUltraLow) this.record('breakthrough', 'ultra_low');
    if (flightEvents.enteredStratosphere) this.record('breakthrough', 'stratosphere');
    if (flightEvents.triggeredThermal) this.record('thermal', flightEvents.triggeredThermal.id);
    for (const ev of worldEvents) {
      if (TRACKED_WORLD_EVENTS.has(ev.kind)) {
        this.record(`world.${ev.kind}`, ev.landmarkId ?? ev.enclaveId ?? ev.phase ?? ev.text);
      }
    }
  }

  assertFlightFinite(flight: FlightState, stage: string): void {
    const bad = findNonFiniteFlightFields(flight);
    if (bad.length > 0) {
      throw new Error(
        `[invariant:${stage}] Non-finite flight fields: ${bad.join(', ')} (craft=${flight.aircraftId}, alt=${flight.altitude01}, speed=${flight.speed})`
      );
    }
  }

  assertCameraFinite(camera: FlightCamera, stage: string): void {
    const bad = findNonFiniteCameraFields(camera);
    if (bad.length > 0) {
      throw new Error(
        `[invariant:${stage}] Non-finite camera fields: ${bad.join(', ')} (zoom=${camera.zoom}, x=${camera.x}, y=${camera.y})`
      );
    }
  }

  /** Dev-only passive audio watchdog: flags bed leaks when paused or silent/muffled BGM into `.dev-errors.jsonl`. */
  checkAudioInvariants(dt: number, flightAudioActive: boolean): void {
    const status = this.host.getStatus();
    if (flightAudioActive) {
      this.bedPausedSec = 0;
    } else {
      this.bedPausedSec += dt;
    }

    const expectClearBgm = status === 'title' || status === 'playing';
    this.bgmExpectedSec = expectClearBgm ? this.bgmExpectedSec + dt : 0;

    this.audioWatchAccum += dt;
    if (this.audioWatchAccum < 1.0) return;
    this.audioWatchAccum = 0;

    const audio = soundEngine.getAudioDiagnostics();
    if (audio.ctxState !== 'running') return;

    if (!flightAudioActive && this.bedPausedSec >= 0.75) {
      const bedPeak = audio.bed.meter?.peak ?? 0;
      if (bedPeak >= 1e-3) {
        this.reportError(
          'audio',
          new Error(
            `[audio.bed_leak] Non-silent flight bed while paused (status=${status}, profile=${audio.bed.profile}, peak=${bedPeak}, masterGain=${audio.bed.masterGain.toFixed(4)}, lfoGain=${audio.bed.engineLfoGain.toFixed(4)})`
          )
        );
      }
    }

    if (expectClearBgm && !audio.muted && audio.musicVolume > 0.05 && this.bgmExpectedSec >= 3.0) {
      const bgmPeak = audio.bgm.meter?.peak ?? null;
      if (!audio.bgm.active || (bgmPeak !== null && bgmPeak < 1e-4 && !audio.bgm.tempDuckActive)) {
        this.reportError(
          'audio',
          new Error(
            `[audio.bgm_silent] Expected audible BGM in ${status} (active=${audio.bgm.active}, weather=${audio.bgm.currentWeather ?? 'none'}, peak=${bgmPeak ?? 'n/a'})`
          )
        );
      } else if (status === 'title' && (audio.bgm.ducked || audio.bgm.filterHz < 6000)) {
        this.reportError(
          'audio',
          new Error(
            `[audio.bgm_muffled] Title BGM unexpectedly ducked/filtered (ducked=${audio.bgm.ducked}, filterHz=${Math.round(audio.bgm.filterHz)})`
          )
        );
      }
    }
  }

  reportError(source: DevErrorRecord['source'], rawErr: unknown): void {
    const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
    const message = err.message || String(rawErr);
    const key = `${source}:${message}`;
    const now = Date.now();
    if (now - (this.lastSentAt.get(key) ?? 0) < 2000) return;
    this.lastSentAt.set(key, now);

    const record: DevErrorRecord = {
      ts: new Date(now).toISOString(),
      source,
      message,
      stack: err.stack,
      state: this.captureState(),
      breadcrumbs: this.breadcrumbs.slice(-20),
    };
    this.errors.push(record);
    if (this.errors.length > 30) this.errors.shift();

    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([JSON.stringify(record)], { type: 'application/json' });
      navigator.sendBeacon('/__dev/error', blob);
    } else if (typeof fetch === 'function') {
      void fetch('/__dev/error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(record),
        keepalive: true,
      }).catch(() => {});
    }
  }

  captureState(): Record<string, unknown> {
    const f = this.host.getFlight();
    const c = this.host.getCamera();
    const d = this.host.getDirector();
    return {
      status: this.host.getStatus(),
      mode: this.host.getMode(),
      elapsedSec: Math.round(this.host.getElapsedSec() * 100) / 100,
      aircraftId: f.aircraftId,
      flight: {
        x: round2(f.x), y: round2(f.y),
        speed: round2(f.speed), heading: round2(f.heading), bank: round2(f.bank),
        altitude01: round3(f.altitude01), altitudeTier: f.altitudeTier,
        altVelocity: round3(f.altVelocity), targetAltitude01: f.targetAltitude01,
        boost: round2(f.boost), hull: f.hull, shields: f.shields,
        airbrakeActive: f.airbrakeActive,
        powerDiveActive: f.powerDiveActive, skillActive: f.skill.isActive ? f.skill.id : null,
      },
      camera: { x: round2(c.x), y: round2(c.y), zoom: round3(c.zoom), roll: round3(c.roll) },
      director: {
        weather: `${d.weather.phase}->${d.weather.nextPhase}(${round2(d.weather.blend)})`,
        score: d.score, combo: d.combo, deliveries: d.deliveries,
        vaultsClaimed: d.vaultsClaimed, act: d.stage.act,
        entities: d.entities.length, telegraphs: d.telegraphs.length,
        pendingDraft: d.pendingDraft,
      },
      upgrades: Object.fromEntries(this.host.getUpgrades()),
      audio: soundEngine.getAudioDiagnostics(),
    };
  }

  dispose(): void {
    this.autopilot.stop();
    if (typeof window !== 'undefined') {
      window.removeEventListener('error', this.handleWindowError);
      window.removeEventListener('unhandledrejection', this.handleRejection);
      if (window.__GAME_DEBUG__ === this.debugHandle) {
        delete window.__GAME_DEBUG__;
      }
    }
  }

  private handleWindowError = (event: ErrorEvent): void => {
    this.reportError('window.error', event.error ?? event.message);
  };

  private handleRejection = (event: PromiseRejectionEvent): void => {
    this.reportError('unhandledrejection', event.reason);
  };
}

function round2(v: number): number { return Number.isFinite(v) ? Math.round(v * 100) / 100 : v; }
function round3(v: number): number { return Number.isFinite(v) ? Math.round(v * 1000) / 1000 : v; }
