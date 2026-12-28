/**
 * Runtime session bootstrap & diagnostics wiring extracted from GameController
 * to keep GameController cleanly under the 600-line ceiling.
 */

import { soundEngine } from '../audio/soundEngine';
import { isAircraftUnlocked } from '../balance';
import { AIRCRAFT_BY_ID, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { pickExpeditionSpawnPose } from '../data/expeditionZones';
import type { FlightCamera } from '../engine/camera';
import {
  QUALITY_TIER_CHANGED_EVENT,
  type QualityProfile,
  refreshActiveQualityProfile,
} from '../engine/mobileProfile';
import {
  ALTITUDE_TIER_VALUES,
  type AircraftId,
  type CourierLoadoutConfig,
  type ExpressDifficultyId,
  type GameMode,
  type ResolvedAircraftBuild,
  type SkywritingConfig,
  type UpgradeEffects,
  type WorldCoord,
} from '../types';
import { sanitizeCourierLoadout } from './courierCareer';
import { createDevBackdoorActions, type DevBackdoorActions } from './devBackdoor';
import { DevDiagnostics } from './devDiagnostics';
import {
  resolvePlayableAircraftForMode,
  resolveRuntimeAircraftBuild,
  setExpressDifficultyAndSave,
} from './economyBridge';
import { FlightInputManager } from './inputManager';
import { getModeDef } from './modes/registry';
import { DEFAULT_FLIGHT_RULES, type ExpeditionRaidConfig, type ModeAction } from './modes/types';
import {
  aggregateModifiers, altitudeToMeters, computeEffectiveCruiseSpeed, createFlightState, type FlightState,
} from './physics';
import { computeSkywritingSpawnPose } from './skywritingAutopilot';
import { createDefaultSkywritingConfig } from './modes/skywritingSession';
import {
  cloneProgress,
  deductAndSaveRaidCost,
  getDailySeedString,
  saveCourierLoadout,
  saveProgress,
} from './storage';
import type { GameControllerApi, GameStatus, PersistedProgress } from './types';
import { WorldDirector } from './worldDirector';

export function prepareExpeditionRaid(
  progress: PersistedProgress,
  raidConfig?: ExpeditionRaidConfig
): { progress: PersistedProgress; config: ExpeditionRaidConfig } {
  const stash = progress.expeditionStash;
  const requested: ExpeditionRaidConfig = raidConfig ?? {
    difficultyId: stash.lastDifficultyId,
    equippedGear: [],
    weaponId: stash.lastWeaponId,
    consumables: [],
    keycardIds: stash.lastKeycardIds,
    activeContractIds: stash.activeContractIds,
  };
  const attempt = deductAndSaveRaidCost(
    progress,
    requested.difficultyId,
    requested.equippedGear,
    requested.weaponId ?? stash.lastWeaponId,
    requested.consumables ?? [],
    requested.keycardIds ?? []
  );
  if (attempt.ok) {
    return {
      progress: attempt.progress,
      config: {
        difficultyId: attempt.cost.difficultyId,
        equippedGear: attempt.cost.gearIds,
        weaponId: attempt.cost.weaponId,
        consumables: attempt.cost.consumables,
        keycardIds: attempt.progress.expeditionStash.lastKeycardIds,
        activeContractIds: requested.activeContractIds ?? attempt.progress.expeditionStash.activeContractIds,
      },
    };
  }
  const fallback = deductAndSaveRaidCost(progress, 'hutong_knife', [], 'pulse_cannon', [], []);
  return {
    progress: fallback.progress,
    config: {
      difficultyId: 'hutong_knife',
      equippedGear: [],
      weaponId: 'pulse_cannon',
      consumables: [],
      keycardIds: [],
      activeContractIds: fallback.progress.expeditionStash.activeContractIds,
    },
  };
}

export function prepareCourierShift(
  progress: PersistedProgress,
  courierConfig?: CourierLoadoutConfig
): { progress: PersistedProgress; config: CourierLoadoutConfig } {
  const clean = sanitizeCourierLoadout(progress.courierProfile, courierConfig);
  return {
    progress: saveCourierLoadout(progress, clean),
    config: clean,
  };
}

export interface BootstrappedTitleRuntime {
  build: ResolvedAircraftBuild;
  flight: FlightState;
  modifiers: UpgradeEffects;
  director: WorldDirector;
}

export function bootstrapTitleRuntime(
  progress: PersistedProgress,
  startCoord: WorldCoord,
  heading = -Math.PI * 0.5
): BootstrappedTitleRuntime {
  const id = progress.selectedAircraft;
  const build = resolveRuntimeAircraftBuild({ progress, mode: 'express', aircraftId: id });
  const flight = createFlightState(
    id, startCoord, heading, DEFAULT_FLIGHT_RULES, progress.selectedSkins[id], build
  );
  soundEngine.setAircraftAudioProfile(AIRCRAFT_BY_ID[id].audioProfileId);
  const modifiers = aggregateModifiers(id, new Map(), build);
  const director = new WorldDirector(
    'express', null, progress.discoveredLandmarks, progress.discoveredEnclaves,
    id, undefined, undefined, undefined, progress.economy.selectedExpressDifficulty, build
  );
  director.initialize(startCoord, modifiers);
  return { build, flight, modifiers, director };
}

export interface BootstrapPlayParams {
  progress: PersistedProgress;
  mode: GameMode;
  startCoord: WorldCoord;
  /** True when the player explicitly enabled an active geolocation / custom anchor. */
  hasCustomStartCoord?: boolean;
  aircraftId?: AircraftId;
  raidConfig?: ExpeditionRaidConfig;
  courierConfig?: CourierLoadoutConfig;
  expressDifficultyId?: ExpressDifficultyId;
  skywritingConfig?: SkywritingConfig;
  dailyDateOverride?: string;
}

export interface BootstrappedPlayRuntime {
  mode: GameMode;
  chosenId: AircraftId;
  progress: PersistedProgress;
  build: ResolvedAircraftBuild;
  flight: FlightState;
  modifiers: UpgradeEffects;
  director: WorldDirector;
  raidConfig?: ExpeditionRaidConfig;
  courierConfig?: CourierLoadoutConfig;
  expressDifficultyId?: ExpressDifficultyId;
  skywritingConfig?: SkywritingConfig;
}

export function bootstrapPlayRuntime(params: BootstrapPlayParams): BootstrappedPlayRuntime {
  const modeDef = getModeDef(params.mode);
  let progress = params.progress;
  const effectiveSkywritingConfig =
    modeDef.id === 'skywriting' ? (params.skywritingConfig ?? createDefaultSkywritingConfig(params.startCoord)) : undefined;
  const requestedAircraft = effectiveSkywritingConfig?.aircraftId ?? params.aircraftId;
  const chosenId = resolvePlayableAircraftForMode(progress, modeDef.id, requestedAircraft);
  if (isAircraftUnlocked(progress.economy, chosenId) && chosenId !== progress.selectedAircraft) {
    progress = cloneProgress({ ...progress, selectedAircraft: chosenId });
    saveProgress(progress);
  }

  let effectiveRaidConfig: ExpeditionRaidConfig | undefined;
  let effectiveCourierConfig: CourierLoadoutConfig | undefined;
  const effectiveExpressDifficulty =
    params.expressDifficultyId ?? progress.economy.selectedExpressDifficulty;
  if (modeDef.id === 'express' && params.expressDifficultyId) {
    progress = setExpressDifficultyAndSave(progress, params.expressDifficultyId);
  }

  if (modeDef.id === 'expedition') {
    const prepared = prepareExpeditionRaid(progress, params.raidConfig);
    progress = prepared.progress;
    effectiveRaidConfig = prepared.config;
  } else if (modeDef.id === 'courier') {
    const prepared = prepareCourierShift(progress, params.courierConfig);
    progress = prepared.progress;
    effectiveCourierConfig = prepared.config;
  }

  const build = resolveRuntimeAircraftBuild({
    progress,
    mode: modeDef.id,
    aircraftId: chosenId,
    expressDifficultyId: effectiveExpressDifficulty,
    raidConfig: effectiveRaidConfig,
    courierConfig: effectiveCourierConfig,
  });
  const modifiers = aggregateModifiers(chosenId, new Map(), build);
  const spawnPose = effectiveSkywritingConfig
    ? computeSkywritingSpawnPose(effectiveSkywritingConfig.strokes, effectiveSkywritingConfig.centerCoord)
    : modeDef.id === 'expedition' && !params.hasCustomStartCoord
      ? pickExpeditionSpawnPose()
      : { coord: params.startCoord, heading: -Math.PI * 0.5 };
  const flight = createFlightState(
    chosenId, spawnPose.coord, spawnPose.heading, modeDef.rules, progress.selectedSkins[chosenId], build
  );
  if (effectiveSkywritingConfig) {
    const alt01 = ALTITUDE_TIER_VALUES[effectiveSkywritingConfig.altitude];
    const targetCruise = computeEffectiveCruiseSpeed(flight.effectiveStats, alt01, modifiers, 1.0);
    flight.altitudeTier = effectiveSkywritingConfig.altitude;
    flight.altitude01 = alt01;
    flight.altitudeMeters = altitudeToMeters(alt01);
    flight.speed = targetCruise;
    flight.vx = Math.cos(flight.heading) * targetCruise;
    flight.vy = Math.sin(flight.heading) * targetCruise;
    flight.speedRatio = flight.speed / flight.effectiveStats.cruiseSpeed;
    flight.machFactor = flight.speed / 115;
  }
  soundEngine.setAircraftAudioProfile(AIRCRAFT_BY_ID[chosenId].audioProfileId);
  soundEngine.setMusicDucked(false, true);

  const dailySeed = modeDef.usesDailySeed ? (params.dailyDateOverride ?? getDailySeedString()) : null;
  const director = new WorldDirector(
    modeDef.id, dailySeed, progress.discoveredLandmarks, progress.discoveredEnclaves,
    chosenId, effectiveRaidConfig, effectiveCourierConfig, progress.courierProfile,
    effectiveExpressDifficulty, build, effectiveSkywritingConfig, progress.expeditionStash
  );
  director.initialize(spawnPose.coord, modifiers);
  soundEngine.setWeather(director.weather.nextPhase);

  return {
    mode: modeDef.id,
    chosenId,
    progress,
    build,
    flight,
    modifiers,
    director,
    raidConfig: effectiveRaidConfig,
    courierConfig: effectiveCourierConfig,
    expressDifficultyId: modeDef.id === 'express' ? effectiveExpressDifficulty : undefined,
    skywritingConfig: effectiveSkywritingConfig,
  };
}

/** Smoothly interpolates `FlightCamera` toward a mode-supplied camera override (e.g. Skywriting panoramic / smart zoom). */
export function applySessionCameraOverride(
  camera: FlightCamera,
  director: WorldDirector,
  flight: FlightState,
  viewportW: number,
  viewportH: number,
  dt: number
): boolean {
  const ov = director.getCameraOverride(flight, viewportW, viewportH);
  if (!ov) return false;
  const safeDt = Math.min(0.1, Math.max(0, dt));
  const posRate = ov.fastConverge ? 7.5 : 4.8;
  const zoomRate = ov.fastConverge ? 6.5 : 3.4;
  const rollRate = ov.fastConverge ? 8.0 : 6.0;
  const posAlpha = 1 - Math.exp(-posRate * safeDt);
  const zoomAlpha = 1 - Math.exp(-zoomRate * safeDt);
  const rollAlpha = 1 - Math.exp(-rollRate * safeDt);
  camera.x += (ov.x - camera.x) * posAlpha;
  camera.y += (ov.y - camera.y) * posAlpha;
  const targetZoom = Math.max(0.18, Math.min(8.5, ov.zoom));
  camera.zoom = Math.exp(Math.log(camera.zoom) + (Math.log(targetZoom) - Math.log(camera.zoom)) * zoomAlpha);
  camera.roll += ((ov.roll ?? 0) - camera.roll) * rollAlpha;
  return true;
}

export function revokePostcardVideo(postcard: import('./types').PostcardSummary | null): void {
  if (postcard?.video?.blobUrl && typeof URL !== 'undefined') {
    try { URL.revokeObjectURL(postcard.video.blobUrl); } catch { /* ignore */ }
  }
}

export function startSkywritingRecordingIfEnabled(
  recorder: import('./canvasRecorder').CanvasVideoRecorder,
  canvas: HTMLCanvasElement,
  director: WorldDirector,
  mode: GameMode,
  config?: SkywritingConfig
): void {
  if (mode !== 'skywriting') return;
  const supported = Boolean(
    typeof window !== 'undefined' &&
      typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement !== 'undefined' &&
      typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
  if (config?.autoRecord) {
    const ok = recorder.start(canvas, { title: config.sourceTitle });
    director.setRecordingMetrics(ok, supported, 0);
  } else {
    director.setRecordingMetrics(false, supported, 0);
  }
}

export function finalizeSkywritingRecording(params: {
  recorder: import('./canvasRecorder').CanvasVideoRecorder;
  targetData: import('../types').FlightPostcardData;
  isStillActive: () => boolean;
  onVideoReady: (video: import('../types').SkywritingVideoArtifact) => void;
}): void {
  if (!params.recorder.isRecording()) return;
  void params.recorder.stop().then((video) => {
    if (!video) return;
    if (!params.isStillActive()) {
      try { URL.revokeObjectURL(video.blobUrl); } catch { /* ignore */ }
      return;
    }
    params.onVideoReady(video);
  });
}

export function resolvePostcardDataUrl(
  postcard: import('./types').PostcardSummary | null,
  mapRenderer: import('../engine/mapRenderer').MapRenderer,
  aspect: import('../types').SkywritingPostcardAspect = 'landscape',
  renderLandscape: (d: import('../types').FlightPostcardData, m: import('../engine/mapRenderer').MapRenderer, s: import('./modes/types').ModeSummaryModel) => string | null,
  renderPortrait: (d: import('../types').FlightPostcardData, m: import('../engine/mapRenderer').MapRenderer, s: import('./modes/types').ModeSummaryModel) => { dataUrl: string | null }
): { postcard: import('./types').PostcardSummary | null; url: string | null } {
  if (!postcard) return { postcard: null, url: null };
  if (aspect === 'portrait') {
    if (postcard.portraitImageDataUrl) return { postcard, url: postcard.portraitImageDataUrl };
    const url = renderPortrait(postcard.data, mapRenderer, postcard.summary).dataUrl;
    return { postcard: { ...postcard, portraitImageDataUrl: url }, url };
  }
  if (postcard.imageDataUrl) return { postcard, url: postcard.imageDataUrl };
  const url = renderLandscape(postcard.data, mapRenderer, postcard.summary);
  return { postcard: { ...postcard, imageDataUrl: url }, url };
}

export interface ControllerWiringHost {
  controller: GameControllerApi;
  getStatus: () => GameStatus;
  getMode: () => GameMode;
  getElapsedSec: () => number;
  getDraftOpenedAtMs: () => number;
  getProgress: () => PersistedProgress;
  setProgress: (next: PersistedProgress) => void;
  getFlight: () => FlightState;
  getCamera: () => FlightCamera;
  getDirector: () => WorldDirector;
  getUpgrades: () => ReadonlyMap<string, number>;
  dispatchAction: (action: ModeAction) => boolean;
  finishRunNow: () => void;
  stepFrames: (frames: number, dt?: number) => void;
  emitSnapshot: () => void;
}

export function createControllerInputManager(
  canvas: HTMLCanvasElement,
  host: ControllerWiringHost
): FlightInputManager {
  return new FlightInputManager(canvas, {
    getStatus: host.getStatus,
    getMode: host.getMode,
    getModeRules: () => host.getDirector().rules,
    unlockAudio: () => host.controller.unlockAudio(),
    togglePause: () => host.controller.togglePause(),
    toggleMute: () => { host.controller.toggleMute(); },
    canPickDraftByKey: () => performance.now() - host.getDraftOpenedAtMs() >= 350,
    pickUpgradeByIndex: (idx) => host.controller.pickUpgradeByIndex(idx),
    onTogglePaint: () => { host.dispatchAction({ type: 'paint_toggle' }); },
    onUndoPaint: () => { host.dispatchAction({ type: 'paint_undo' }); },
    onToggleBrake: () => { host.dispatchAction({ type: 'toggle_brake' }); },
    onHotSwapAircraftByIndex: (idx) => {
      const nextId = ALL_AIRCRAFT_IDS[idx];
      if (nextId) host.dispatchAction({ type: 'switch_aircraft', aircraftId: nextId });
    },
    onToggleCargoDrawer: () => {
      host.dispatchAction({ type: host.getMode() === 'courier' ? 'courier_toggle_drawer' : 'cargo_toggle_drawer' });
    },
    onAcceptCargoSwap: () => { host.dispatchAction({ type: 'cargo_accept_swap' }); },
    onAcceptCourierOrder: () => { host.dispatchAction({ type: 'courier_accept_order' }); },
    onExpeditionFire: (active) => { host.dispatchAction({ type: 'expedition_fire', active }); },
    onExpeditionFlare: () => { host.dispatchAction({ type: 'expedition_flare' }); },
    onExpeditionUseConsumable: (slotIndex) => { host.dispatchAction({ type: 'expedition_use_consumable', slotIndex }); },
    isDrawerPaused: () => host.getDirector().getTimeScaleOverride() <= 0,
    onPointerSteerChange: host.emitSnapshot,
  });
}

export function createControllerDevBackdoor(host: ControllerWiringHost): DevBackdoorActions {
  return createDevBackdoorActions({
    getProgress: host.getProgress,
    setProgress: host.setProgress,
    getFlight: host.getFlight,
    getDirector: host.getDirector,
    finishRunNow: host.finishRunNow,
    returnToTitle: () => host.controller.returnToTitle(),
    emitSnapshot: host.emitSnapshot,
  });
}

export function createControllerDiagnostics(
  host: ControllerWiringHost,
  backdoor: DevBackdoorActions
): DevDiagnostics | null {
  if (!import.meta.env?.DEV) return null;
  return new DevDiagnostics({
    controller: host.controller,
    getStatus: host.getStatus,
    getMode: host.getMode,
    getElapsedSec: host.getElapsedSec,
    getFlight: host.getFlight,
    getCamera: host.getCamera,
    getDirector: host.getDirector,
    getUpgrades: host.getUpgrades,
    getPaintState: () => host.getDirector().getPaintState(),
    breakPaintStroke: () => host.getDirector().breakPaintStroke(),
    addJingchao: backdoor.addJingchao,
    addCourierFunds: backdoor.addCourierFunds,
    grantSkyCoins: backdoor.grantSkyCoins,
    devBackdoor: backdoor,
    finishRunNow: host.finishRunNow,
    emitSnapshot: host.emitSnapshot,
    stepFrames: host.stepFrames,
  });
}

export function bindCanvasResize(canvas: HTMLCanvasElement, onResize: () => void): () => void {
  onResize();
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('resize', onResize);
  let observer: ResizeObserver | null = null;
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(onResize);
    observer.observe(canvas);
  }
  return () => {
    window.removeEventListener('resize', onResize);
    observer?.disconnect();
  };
}

export function bindVisibilityLifecycle(hooks: {
  isPlaying: () => boolean;
  pause: () => void;
  resetInputs?: () => void;
}): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return () => {};
  const onHidden = () => {
    hooks.resetInputs?.();
    if (hooks.isPlaying()) hooks.pause();
    soundEngine.suspendForBackground();
  };
  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') onHidden();
    else soundEngine.resumeFromBackground();
  };
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onHidden);
  return () => {
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onHidden);
  };
}

/**
 * Keeps mobile/WeChat/iOS audio unlock hooks active until AudioContext reaches `running`.
 */
export function bindAudioUnlockLifecycle(onUnlock: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
  let disposed = false;
  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    window.removeEventListener('pointerdown', tryUnlock);
    window.removeEventListener('touchend', tryUnlock);
    window.removeEventListener('keydown', tryUnlock);
    document.removeEventListener('WeixinJSBridgeReady', tryUnlock);
  };
  const tryUnlock = () => {
    onUnlock();
    if (soundEngine.isRunning()) cleanup();
  };
  window.addEventListener('pointerdown', tryUnlock, { passive: true });
  window.addEventListener('touchend', tryUnlock, { passive: true });
  window.addEventListener('keydown', tryUnlock);
  document.addEventListener('WeixinJSBridgeReady', tryUnlock);
  return cleanup;
}

export function bindQualityTierLifecycle(onChange: (profile: QualityProfile) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleChange = () => {
    onChange(refreshActiveQualityProfile());
  };
  window.addEventListener(QUALITY_TIER_CHANGED_EVENT, handleChange);
  return () => {
    window.removeEventListener(QUALITY_TIER_CHANGED_EVENT, handleChange);
  };
}

export function bindControllerRuntimeHooks(hooks: {
  isPlaying: () => boolean;
  pause: () => void;
  resetInputs: () => void;
  unlockAudio: () => void;
  onQualityChange: (profile: QualityProfile) => void;
}): () => void {
  const d1 = bindVisibilityLifecycle(hooks);
  const d2 = bindAudioUnlockLifecycle(hooks.unlockAudio);
  const d3 = bindQualityTierLifecycle(hooks.onQualityChange);
  return () => { d1(); d2(); d3(); };
}

export function startAdaptiveRafLoop(hooks: {
  isDisposed: () => boolean;
  isPlaying: () => boolean;
  getTargetFps: () => number;
  sampleFrameMs: (rawDtMs: number) => void;
  stepFrame: (dt: number) => void;
  onError: (err: unknown) => void;
}): () => void {
  let rafId: number | null = null;
  let lastTimeMs = performance.now();
  let accumSec = 0;
  const tick = (nowMs: number) => {
    if (hooks.isDisposed()) return;
    const rawDtMs = Math.max(0, nowMs - lastTimeMs);
    lastTimeMs = nowMs;
    if (hooks.isPlaying()) hooks.sampleFrameMs(rawDtMs);
    let dt = Math.min(0.05, rawDtMs / 1000);
    if (hooks.getTargetFps() <= 30) {
      accumSec += rawDtMs / 1000;
      if (accumSec < 1 / 31) { rafId = requestAnimationFrame(tick); return; }
      dt = Math.min(0.05, accumSec);
      accumSec = 0;
    }
    try { hooks.stepFrame(dt); } catch (err) { hooks.onError(err); throw err; }
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
  return () => { if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; } };
}
