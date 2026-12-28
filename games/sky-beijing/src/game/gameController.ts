/**
 * Main GameController for SKY BEIJING · 京城飞翼.
 * Thin 60 FPS loop orchestrator delegating mode-specific rules, actions, and features
 * (Express 3-Act, Expedition Vaults, Free-Flight Sky-Canvas, etc.) to `WorldDirector` + `ModeSession`.
 */

import { preloadCraftSprite, preloadModeSprites } from '../art/imageSprites';
import { VfxSystem } from '../art/vfx';
import { soundEngine } from '../audio/soundEngine';
import { isAircraftUnlocked } from '../balance';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { SKIN_BY_ID } from '../data/skins';
import { UPGRADE_BY_ID } from '../data/upgrades';
import { FlightCamera } from '../engine/camera';
import { pickRandomTakeoffCoord } from '../engine/geo';
import { MapRenderer } from '../engine/mapRenderer';
import {
  FrameRateGovernor, getActiveQualityProfile, setActiveQualityTier, type QualityProfile,
} from '../engine/mobileProfile';
import { TileCache } from '../engine/tileCache';
import {
  type AircraftId, type CourierLoadoutConfig, type CourierRigId,
  type EconomyRewardLine, type EconomyTransactionResult, type ExchangeTransactionResult,
  type ExpressDifficultyId, type GameMode, type HideoutFacilityId, type PaintStroke,
  type ResolvedAircraftBuild, type SkinId, type SkywritingConfig, type SkywritingPostcardAspect,
  type UpgradeEffects, type UpgradeTrackId, type WorldCoord,
} from '../types';
import { CanvasVideoRecorder } from './canvasRecorder';
import {
  applyAircraftSkinSelection, applyAudioPreferences,
  applyUpgradeSelectionToFlight, applyWorldEventSideEffects, dispatchFlightModelMechanicFx,
  emitPlayerFlightTrails, executeAircraftHotSwap,
  resolveCycledSkinId, settleRunAndBuildPostcard, stepAttractAutopilot, syncFlightAudio,
} from './controllerHelpers';
import {
  applySessionCameraOverride, bindCanvasResize, bindControllerRuntimeHooks,
  bootstrapPlayRuntime, bootstrapTitleRuntime, createControllerDevBackdoor, createControllerDiagnostics,
  createControllerInputManager, finalizeSkywritingRecording, resolvePostcardDataUrl,
  revokePostcardVideo, startAdaptiveRafLoop, startSkywritingRecordingIfEnabled,
  type ControllerWiringHost,
} from './controllerRuntime';
import type { DevBackdoorActions } from './devBackdoor';
import type { DevDiagnostics } from './devDiagnostics';
import {
  exchangeCourierFundsAndSave, exchangeJingchaoAndSave,
  purchaseAircraftAndSave, purchaseSkinAndSave, resolveRuntimeAircraftBuild,
  setExpressDifficultyAndSave, upgradeAircraftTrackAndSave,
} from './economyBridge';
import {
  buyBlackMarketOfferAndSave, claimExpeditionContractAndSave,
  refreshBlackMarketAndSave, toggleExpeditionContractAndSave, upgradeHideoutFacilityAndSave,
} from './expeditionActions';
import { buildHudSnapshot } from './hudBuilder';
import type { FlightInputManager } from './inputManager';
import { DEFAULT_FLIGHT_RULES, type ExpeditionRaidConfig, type ModeAction } from './modes/types';
import {
  aggregateModifiers, createFlightState, type FlightState, stepFlightPhysics,
} from './physics';
import { renderFlightPostcardDataUrl, triggerPostcardDownload } from './postcard';
import { renderSkywritingPortraitPostcard } from './postcardPortrait';
import {
  dispatchFlightEventFx, dispatchWorldEventFx, renderGameScene, type SceneRenderParams,
} from './sceneRenderer';
import {
  cloneProgress, loadProgress, saveCourierLoadout, saveProgress, upgradeAndSaveCourierRig,
} from './storage';
import type {
  GameControllerApi, GameControllerOptions, GameStatus, HudSnapshot,
  PersistedAudioSettings, PersistedProgress, PostcardSummary, VirtualFlightInput,
} from './types';
import { WorldDirector } from './worldDirector';

export class GameController implements GameControllerApi {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly camera: FlightCamera;
  private readonly mapRenderer: MapRenderer;
  private readonly vfx = new VfxSystem();
  private readonly inputMgr: FlightInputManager;
  private readonly devBackdoor: DevBackdoorActions;
  private readonly diag: DevDiagnostics | null;
  private readonly listeners = new Set<(snapshot: HudSnapshot) => void>();
  private readonly dailyDateOverride?: string;

  private status: GameStatus = 'title'; private mode: GameMode = 'express';
  private lastRaidConfig?: ExpeditionRaidConfig; private lastCourierConfig?: CourierLoadoutConfig;
  private lastExpressDifficultyId?: ExpressDifficultyId; private lastSkywritingConfig?: SkywritingConfig;
  private readonly recorder = new CanvasVideoRecorder();
  private startCoord: WorldCoord = pickRandomTakeoffCoord(); private customStartCoord: WorldCoord | null = null;
  private pendingExtractClimaxSec = 0; private progress: PersistedProgress;
  private activeBuild: ResolvedAircraftBuild; private flight: FlightState; private director: WorldDirector;
  private collectedUpgrades = new Map<string, number>(); private modifiers: UpgradeEffects;
  private runDiscoveryLines: EconomyRewardLine[] = []; private postcard: PostcardSummary | null = null;

  private stopLoop: (() => void) | null = null;
  private elapsedSec = 0; private hitstopTimer = 0; private damageFlash = 0;
  private hudEmitAccum = 0; private draftOpenedAtMs = 0;
  private attractWaypointIdx = 2 + Math.floor(Math.random() * 5);
  private qualityProfile: QualityProfile = getActiveQualityProfile();
  private readonly fpsGovernor = new FrameRateGovernor(this.qualityProfile.tier);
  private dpr = 1; private viewportW = 1280; private viewportH = 720;
  private disposeResize: () => void;
  private disposeRuntimeHooks: (() => void) | null = null;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement, options: GameControllerOptions = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false }) ?? canvas.getContext('2d');
    this.dailyDateOverride = options.dailyDateOverride;

    this.progress = loadProgress();
    applyAudioPreferences(this.progress.audio);

    this.camera = new FlightCamera(this.startCoord.x, this.startCoord.y, this.viewportW, this.viewportH);
    this.mapRenderer = new MapRenderer(new TileCache(), undefined, undefined, undefined, true);
    this.mapRenderer.setQualityProfile(this.qualityProfile);

    const titleInit = bootstrapTitleRuntime(this.progress, this.startCoord, -Math.PI * 0.5);
    this.activeBuild = titleInit.build;
    this.flight = titleInit.flight;
    this.modifiers = titleInit.modifiers;
    this.director = titleInit.director;

    const wiringHost: ControllerWiringHost = {
      controller: this,
      getStatus: () => this.status,
      getMode: () => this.mode,
      getElapsedSec: () => this.elapsedSec,
      getDraftOpenedAtMs: () => this.draftOpenedAtMs,
      getProgress: () => this.progress,
      setProgress: (next) => { this.progress = next; },
      getFlight: () => this.flight,
      getCamera: () => this.camera,
      getDirector: () => this.director,
      getUpgrades: () => this.collectedUpgrades,
      dispatchAction: (action) => this.dispatchModeAction(action),
      finishRunNow: () => this.finishRun(),
      emitSnapshot: () => this.emitSnapshot(),
      stepFrames: (frames, dt = 1 / 60) => {
        const count = Math.max(0, Math.min(3600, Math.round(frames)));
        for (let i = 0; i < count; i++) this.stepFrame(dt);
      },
    };
    this.inputMgr = createControllerInputManager(canvas, wiringHost);
    if (options.onSnapshot) this.listeners.add(options.onSnapshot);
    this.devBackdoor = createControllerDevBackdoor(wiringHost);
    this.diag = createControllerDiagnostics(wiringHost, this.devBackdoor);
    this.disposeResize = bindCanvasResize(this.canvas, this.syncCanvasSize);
  }

  start(): void {
    if (this.stopLoop !== null || this.disposed) return;
    void preloadCraftSprite(this.flight.aircraftId, this.flight.skinId);
    void soundEngine.preload();
    void this.mapRenderer.loadManifest();
    soundEngine.ensureMusicRunning(this.director.weather.nextPhase);
    this.disposeRuntimeHooks = bindControllerRuntimeHooks({
      isPlaying: () => this.status === 'playing', pause: () => this.pause(),
      resetInputs: () => this.resetAllInputs(), unlockAudio: () => this.unlockAudio(),
      onQualityChange: (profile) => this.applyQualityProfile(profile, true),
    });
    this.emitSnapshot();
    this.stopLoop = startAdaptiveRafLoop({
      isDisposed: () => this.disposed, isPlaying: () => this.status === 'playing',
      getTargetFps: () => this.qualityProfile.targetFps,
      sampleFrameMs: (ms) => {
        const downgraded = this.fpsGovernor.sample(ms);
        if (downgraded) this.applyQualityProfile(setActiveQualityTier(downgraded), false);
      },
      stepFrame: (dt) => this.stepFrame(dt), onError: (err) => this.diag?.reportError('raf', err),
    });
  }

  destroy(): void {
    this.disposed = true; this.recorder.dispose(); revokePostcardVideo(this.postcard); this.diag?.dispose();
    this.stopLoop?.(); this.stopLoop = null;
    this.inputMgr.dispose(); this.disposeResize();
    this.disposeRuntimeHooks?.(); this.disposeRuntimeHooks = null;
    soundEngine.stopMusic();
    soundEngine.updateFlightBed({
      speed01: 0, altitude01: 0.5, boosting: false, skimmingWater: false,
      inThermal: false, aircraftProfile: this.flight.aircraftId, paused: true,
    });
    this.mapRenderer.dispose(); this.listeners.clear();
  }

  subscribe(listener: (snapshot: HudSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => { this.listeners.delete(listener); };
  }

  getProgress(): PersistedProgress { return cloneProgress(this.progress); }
  getDevBackdoor(): DevBackdoorActions { return this.devBackdoor; }

  unlockAudio(): void {
    if (soundEngine.unlock()) {
      void soundEngine.preload();
      soundEngine.startMusic(this.director.weather.nextPhase);
    }
  }

  selectAircraft(aircraftId: AircraftId): void {
    const craft = AIRCRAFT_BY_ID[aircraftId];
    if (!craft) return;
    if (this.director.rules.allowHotSwap && (this.status === 'playing' || this.status === 'paused')) {
      this.performAircraftHotSwap(aircraftId);
      return;
    }
    if (!isAircraftUnlocked(this.progress.economy, aircraftId)) return;
    this.progress = cloneProgress({ ...this.progress, selectedAircraft: aircraftId });
    saveProgress(this.progress);
    soundEngine.setAircraftAudioProfile(craft.audioProfileId);
    if (this.status === 'title') this.refreshTitleCraft(aircraftId);
    soundEngine.playSfx('ui_click');
    this.emitSnapshot();
  }

  selectSkin(aircraftId: AircraftId, skinId: SkinId): void {
    this.progress = applyAircraftSkinSelection({
      aircraftId, skinId, flight: this.flight, progress: this.progress, status: this.status, vfx: this.vfx,
    });
    this.emitSnapshot();
  }

  cycleSkin(aircraftId: AircraftId = this.flight.aircraftId, delta = 1): SkinId | null {
    const nextId = resolveCycledSkinId(this.progress, aircraftId, delta);
    if (nextId) this.selectSkin(aircraftId, nextId);
    return nextId;
  }

  dispatchModeAction(action: ModeAction): boolean {
    if (this.pendingExtractClimaxSec > 0) return false;
    const handled = this.director.dispatchAction(action, {
      flight: this.flight,
      camera: this.camera,
      vfx: this.vfx,
      modifiers: this.modifiers,
      status: this.status,
      unlockAudio: () => this.unlockAudio(),
      switchAircraft: (id) => this.performAircraftHotSwap(id),
      resumeFromSummary: () => {
        this.postcard = null;
        this.status = 'playing';
      },
      recordDiagnostic: (ev, detail) => this.diag?.record(ev, detail),
    });
    if (handled) {
      if (action.type === 'courier_toggle_drawer' || action.type === 'cargo_toggle_drawer') {
        soundEngine.setMusicDucked(this.director.getTimeScaleOverride() <= 0);
      }
      if (action.type === 'skywriting_toggle_pause') {
        if (this.director.getTimeScaleOverride() <= 0) this.recorder.pause();
        else this.recorder.resume();
      }
      this.emitSnapshot();
    }
    return handled;
  }

  setStartCoord(coord: WorldCoord | null): void {
    this.customStartCoord = coord && Number.isFinite(coord.x) && Number.isFinite(coord.y)
      ? { x: coord.x, y: coord.y }
      : null;
    this.startCoord = this.customStartCoord ?? pickRandomTakeoffCoord();
  }

  startRun(
    mode: GameMode,
    aircraftId?: AircraftId,
    raidConfig?: ExpeditionRaidConfig,
    courierConfig?: CourierLoadoutConfig,
    expressDifficultyId?: ExpressDifficultyId,
    skywritingConfig?: SkywritingConfig
  ): void {
    this.unlockAudio(); this.recorder.dispose(); revokePostcardVideo(this.postcard);
    this.startCoord = this.customStartCoord ?? pickRandomTakeoffCoord();
    const run = bootstrapPlayRuntime({
      progress: this.progress, mode, startCoord: this.startCoord,
      hasCustomStartCoord: this.customStartCoord !== null,
      aircraftId, raidConfig, courierConfig, expressDifficultyId, skywritingConfig,
      dailyDateOverride: this.dailyDateOverride,
    });
    this.progress = run.progress; this.mode = run.mode; this.status = 'playing'; this.postcard = null;
    this.hitstopTimer = 0; this.damageFlash = 0; this.pendingExtractClimaxSec = 0; this.collectedUpgrades.clear(); this.runDiscoveryLines = [];
    this.activeBuild = run.build; this.modifiers = run.modifiers; this.flight = run.flight; this.director = run.director;
    this.lastRaidConfig = run.raidConfig; this.lastCourierConfig = run.courierConfig ?? this.lastCourierConfig;
    this.lastExpressDifficultyId = run.expressDifficultyId; this.lastSkywritingConfig = run.skywritingConfig ?? this.lastSkywritingConfig;
    this.vfx.clear();
    const initialCamOv = this.director.getCameraOverride(this.flight, this.viewportW, this.viewportH);
    this.camera.snapTo(initialCamOv
      ? { x: initialCamOv.x, y: initialCamOv.y, altitude: this.flight.altitude01, zoomOverride: initialCamOv.zoom }
      : { x: this.flight.x, y: this.flight.y, vx: this.flight.vx, vy: this.flight.vy, altitude: this.flight.altitude01 });
    startSkywritingRecordingIfEnabled(this.recorder, this.canvas, this.director, run.mode, run.skywritingConfig);
    void preloadCraftSprite(run.chosenId, run.flight.skinId);
    void preloadModeSprites(run.mode);
    void soundEngine.preloadModeSfx(run.mode);
    soundEngine.playSfx('run_start');
    this.diag?.record('startRun', `${run.mode}/${run.chosenId}`);
    this.emitSnapshot();
  }

  upgradeCourierRig(rigId: CourierRigId): boolean { return this.commitBoolTx(upgradeAndSaveCourierRig(this.progress, rigId), 'upgrade_pick'); }
  setCourierLoadout(config: CourierLoadoutConfig): void { this.progress = saveCourierLoadout(this.progress, config); soundEngine.playSfx('ui_click'); this.emitSnapshot(); }
  upgradeHideoutFacility(facilityId: HideoutFacilityId): boolean { return this.commitBoolTx(upgradeHideoutFacilityAndSave(this.progress, facilityId), 'upgrade_pick'); }
  toggleExpeditionContract(contractId: string): boolean { return this.commitBoolTx(toggleExpeditionContractAndSave(this.progress, contractId), 'ui_click'); }
  claimExpeditionContract(contractId: string): boolean { return this.commitBoolTx(claimExpeditionContractAndSave(this.progress, contractId), 'upgrade_pick'); }
  buyBlackMarketOffer(offerId: string): boolean { return this.commitBoolTx(buyBlackMarketOfferAndSave(this.progress, offerId), 'upgrade_pick'); }
  refreshBlackMarket(): boolean { return this.commitBoolTx(refreshBlackMarketAndSave(this.progress), 'ui_click'); }
  private commitBoolTx(tx: { ok: boolean; progress: PersistedProgress }, sfx: 'upgrade_pick' | 'ui_click'): boolean {
    if (!tx.ok) return false;
    this.progress = tx.progress; soundEngine.playSfx(sfx); this.emitSnapshot(); return true;
  }
  purchaseAircraft(aircraftId: AircraftId): EconomyTransactionResult { return this.commitEconomyTx(purchaseAircraftAndSave(this.progress, aircraftId)); }
  upgradeAircraftTrack(aircraftId: AircraftId, track: UpgradeTrackId): EconomyTransactionResult {
    return this.commitEconomyTx(upgradeAircraftTrackAndSave(this.progress, aircraftId, track), () => {
      if (this.status === 'title' && this.flight.aircraftId === aircraftId) this.refreshTitleCraft(aircraftId);
    });
  }
  purchaseSkin(skinId: SkinId): EconomyTransactionResult {
    return this.commitEconomyTx(purchaseSkinAndSave(this.progress, skinId), () => {
      if (SKIN_BY_ID[skinId]?.aircraftId === this.flight.aircraftId) this.flight.skinId = skinId;
    });
  }
  exchangeJingchaoToSkyCoins(amount?: number): ExchangeTransactionResult { return this.commitEconomyTx(exchangeJingchaoAndSave(this.progress, amount)); }
  exchangeCourierFundsToSkyCoins(amount?: number): ExchangeTransactionResult { return this.commitEconomyTx(exchangeCourierFundsAndSave(this.progress, amount)); }
  setExpressDifficulty(difficultyId: ExpressDifficultyId): void {
    const next = setExpressDifficultyAndSave(this.progress, difficultyId);
    if (next !== this.progress) { this.progress = next; soundEngine.playSfx('ui_click'); this.emitSnapshot(); }
  }
  restartRun(): void { this.startRun(this.mode, this.flight.aircraftId, this.lastRaidConfig, this.lastCourierConfig, this.lastExpressDifficultyId, this.lastSkywritingConfig); }
  finishRunEarly(): void { if (this.status !== 'title' && this.status !== 'summary') { if (this.pendingExtractClimaxSec <= 0) this.director.finishEarly(); this.finishRun(); } }
  private commitEconomyTx<R extends { ok: boolean }>(tx: { progress: PersistedProgress; result: R }, onOk?: () => void): R {
    if (tx.result.ok) { this.progress = tx.progress; onOk?.(); soundEngine.playSfx('upgrade_pick'); this.emitSnapshot(); }
    return tx.result;
  }

  triggerSkill(): boolean { if (this.status !== 'playing' || !this.flight.skill.isReady) return false; this.unlockAudio(); this.inputMgr.queueSkillTrigger(); return true; }
  triggerPowerDive(): boolean { if (this.status !== 'playing' || !this.flight.canPowerDive) return false; this.unlockAudio(); this.inputMgr.queuePowerDive(); return true; }
  pause(): void { if (this.status !== 'playing' || this.pendingExtractClimaxSec > 0) return; this.resetAllInputs(); this.status = 'paused'; this.recorder.pause(); soundEngine.setMusicDucked(true); this.emitSnapshot(); }
  resume(): void {
    if (this.status !== 'paused') return;
    this.status = 'playing';
    if (this.director.getTimeScaleOverride() > 0) this.recorder.resume();
    soundEngine.setMusicDucked(false); this.emitSnapshot();
  }
  togglePause(): void {
    if (this.pendingExtractClimaxSec > 0) return;
    if (this.status === 'playing') {
      if (this.mode === 'courier' && this.director.getTimeScaleOverride() <= 0) { this.dispatchModeAction({ type: 'courier_toggle_drawer', open: false }); return; }
      if (this.mode === 'expedition' && this.director.getTimeScaleOverride() <= 0) { this.dispatchModeAction({ type: 'cargo_toggle_drawer', open: false }); return; }
      this.pause();
    } else if (this.status === 'paused') this.resume();
  }

  returnToTitle(): void {
    this.recorder.dispose(); revokePostcardVideo(this.postcard); this.status = 'title'; this.postcard = null; this.pendingExtractClimaxSec = 0;
    soundEngine.setMusicDucked(false, true); this.vfx.clear(); this.startCoord = this.customStartCoord ?? pickRandomTakeoffCoord();
    const t = bootstrapTitleRuntime(this.progress, this.startCoord, -Math.PI * 0.35);
    this.activeBuild = t.build; this.flight = t.flight; this.modifiers = t.modifiers; this.director = t.director;
    soundEngine.ensureMusicRunning(this.director.weather.nextPhase); this.emitSnapshot();
  }

  pickUpgrade(upgradeId: string): void {
    if (this.status !== 'upgrade_draft' || !UPGRADE_BY_ID[upgradeId]) return;
    this.collectedUpgrades.set(upgradeId, (this.collectedUpgrades.get(upgradeId) ?? 0) + 1);
    this.modifiers = aggregateModifiers(this.flight.aircraftId, this.collectedUpgrades, this.activeBuild);
    this.director.pendingDraft = false; this.director.draftChoices = []; this.status = 'playing';
    applyUpgradeSelectionToFlight(upgradeId, this.flight, this.modifiers, this.director, this.collectedUpgrades, this.vfx);
    this.diag?.record('pickUpgrade', upgradeId); this.emitSnapshot();
  }
  pickUpgradeByIndex(index: number): void { const choice = this.status === 'upgrade_draft' ? this.director.draftChoices[index] : undefined; if (choice) this.pickUpgrade(choice.id); }
  getPaintStrokes(): readonly PaintStroke[] { return this.director.getPaintStrokes(); }
  setPointerSteer(enabled: boolean): void { this.inputMgr.setPointerSteer(enabled); }
  setVirtualInput(input: Partial<VirtualFlightInput>): void { this.inputMgr.setVirtualInput(input); }
  setAudioSettings(partial: Partial<PersistedAudioSettings>): void {
    const nextAudio: PersistedAudioSettings = { ...this.progress.audio, ...partial };
    this.progress = cloneProgress({ ...this.progress, audio: nextAudio });
    applyAudioPreferences(nextAudio); saveProgress(this.progress); this.emitSnapshot();
  }
  toggleMute(): boolean { const muted = !this.progress.audio.muted; this.setAudioSettings({ muted }); return muted; }
  markAllAchievementsCelebrated(): void {
    if (this.progress.allAchievementsCelebrated) return;
    this.progress = cloneProgress({ ...this.progress, allAchievementsCelebrated: true });
    saveProgress(this.progress); this.emitSnapshot();
  }

  generatePostcardDataUrl(aspect: SkywritingPostcardAspect = 'landscape'): string | null {
    const res = resolvePostcardDataUrl(
      this.postcard, this.mapRenderer, aspect, renderFlightPostcardDataUrl, renderSkywritingPortraitPostcard
    );
    this.postcard = res.postcard;
    return res.url;
  }

  downloadPostcard(filename?: string, aspect: SkywritingPostcardAspect = 'landscape'): void {
    const url = this.generatePostcardDataUrl(aspect);
    if (url) triggerPostcardDownload(url, filename);
  }

  getSnapshot(): HudSnapshot {
    return buildHudSnapshot({
      status: this.status, mode: this.mode, flight: this.flight, director: this.director,
      modifiers: this.modifiers, camera: this.camera, collectedUpgrades: this.collectedUpgrades,
      paintState: this.director.getPaintState(), mapOverviewReady: this.mapRenderer.isOverviewReady(),
      pointerSteerEnabled: this.inputMgr.isPointerSteerEnabled(),
      postcard: this.postcard, progress: this.progress, viewportW: this.viewportW, viewportH: this.viewportH,
    });
  }

  private refreshTitleCraft(aircraftId: AircraftId): void {
    this.activeBuild = resolveRuntimeAircraftBuild({ progress: this.progress, mode: 'express', aircraftId });
    this.flight = createFlightState(
      aircraftId, { x: this.flight.x, y: this.flight.y }, this.flight.heading,
      DEFAULT_FLIGHT_RULES, this.progress.selectedSkins[aircraftId], this.activeBuild
    );
    this.modifiers = aggregateModifiers(aircraftId, this.collectedUpgrades, this.activeBuild);
  }

  private performAircraftHotSwap(aircraftId: AircraftId): void {
    const res = executeAircraftHotSwap({
      aircraftId, flight: this.flight, progress: this.progress,
      collectedUpgrades: this.collectedUpgrades, vfx: this.vfx, director: this.director,
    });
    if (!res.changed) return;
    this.progress = res.progress;
    this.modifiers = res.modifiers;
    this.activeBuild = res.build;
    this.diag?.record('switchAircraft', aircraftId);
    this.emitSnapshot();
  }

  private stepFrame(dt: number): void {
    this.elapsedSec += dt;
    this.damageFlash = Math.max(0, this.damageFlash - dt * 2.8);

    if (this.status === 'title') {
      this.attractWaypointIdx = stepAttractAutopilot(
        dt, this.attractWaypointIdx, this.flight, this.director.weather, this.modifiers, this.camera, this.vfx
      );
    } else if (this.status === 'playing') {
      if (this.pendingExtractClimaxSec > 0) {
        this.pendingExtractClimaxSec = Math.max(0, this.pendingExtractClimaxSec - dt);
        this.vfx.update(dt * 0.72);
        this.camera.update(dt * 0.5, {
          x: this.flight.x, y: this.flight.y, vx: 0, vy: 0,
          altitude: this.flight.altitude01, speedRatio: 0.4, bank: 0,
        });
        if (this.pendingExtractClimaxSec <= 0) this.finishRun();
      } else if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
        this.vfx.update(dt * 0.25);
      } else {
        const diagMult = this.diag?.getAutopilotSpeedMultiplier() ?? 1;
        const maxSteps = Math.max(diagMult, this.director.getSimulationSubSteps());
        const chunks = Math.max(1, Math.ceil(dt / (1 / 60)));
        const chunkDt = dt / chunks;
        for (let i = 0; i < maxSteps && this.status === 'playing' && this.pendingExtractClimaxSec <= 0; i++) {
          if (i > 0 && i >= Math.max(diagMult, this.director.getSimulationSubSteps())) break;
          for (let c = 0; c < chunks && this.status === 'playing' && this.pendingExtractClimaxSec <= 0; c++) this.stepGameplay(chunkDt);
        }
      }
    }

    const simPausedByDrawer = this.status === 'playing' && this.director.getTimeScaleOverride() <= 0;
    const musicDucked = this.status === 'paused' || this.status === 'upgrade_draft' || this.status === 'summary' || simPausedByDrawer;
    syncFlightAudio(this.flight, this.director, this.status === 'playing' && !simPausedByDrawer, musicDucked);
    this.diag?.checkAudioInvariants(dt, this.status === 'playing' && !simPausedByDrawer);

    if (this.ctx) {
      const renderParams: SceneRenderParams & { paintStrokes?: readonly PaintStroke[] } = {
        ctx: this.ctx, camera: this.camera, mapRenderer: this.mapRenderer, vfx: this.vfx,
        flight: this.flight, director: this.director, modifiers: this.modifiers,
        status: this.status, elapsedSec: this.elapsedSec, damageFlash: this.damageFlash,
        viewportW: this.viewportW, viewportH: this.viewportH, dpr: this.dpr,
        paintStrokes: this.director.getPaintStrokes(),
      };
      renderGameScene(renderParams);
      if (this.status === 'playing' && this.recorder.isRecording()) {
        this.recorder.pushFrame();
        this.director.setRecordingMetrics(true, true, this.recorder.getElapsedSec());
      }
    }

    const hudInterval = this.status !== 'playing' ? 0.25 : Math.abs(this.flight.altVelocity) > 0.015 ? 0.028 : 0.055;
    if ((this.hudEmitAccum += dt) >= hudInterval) {
      this.hudEmitAccum = 0;
      this.emitSnapshot();
    }
  }

  private stepGameplay(dt: number): void {
    const drawerScale = this.director.getTimeScaleOverride();
    if (drawerScale <= 0) return;
    const simDt = dt * drawerScale;
    const input =
      this.diag?.consumeAutopilotInput(simDt) ??
      this.director.consumeAutopilotInput(simDt, this.flight) ??
      this.inputMgr.consumeFlightInput(this.camera, { x: this.flight.x, y: this.flight.y });
    const navCoord = this.director.getPrimaryNavigationCoord({ x: this.flight.x, y: this.flight.y });
    const flightEvents = stepFlightPhysics(this.flight, input, this.director.weather, this.modifiers, simDt, navCoord, this.director.activeCrosswindForce);
    if (drawerScale < 1) this.flight.timeScale = Math.min(this.flight.timeScale, drawerScale);
    this.diag?.assertFlightFinite(this.flight, 'post-physics');

    dispatchFlightEventFx(flightEvents, this.flight, this.camera, this.vfx);
    dispatchFlightModelMechanicFx(flightEvents, this.flight, this.director, this.camera, this.vfx);
    if (flightEvents.triggeredPowerDive) soundEngine.playPowerDive(flightEvents.powerDiveFromStratosphere);
    emitPlayerFlightTrails(this.flight, this.vfx);

    const worldEvents = this.director.update(dt, this.flight, flightEvents, this.modifiers, this.collectedUpgrades);
    this.diag?.recordStepEvents(flightEvents, worldEvents);
    const fx = dispatchWorldEventFx(worldEvents, this.camera, this.vfx);
    if (fx.hitstopSec > 0) this.hitstopTimer = Math.max(this.hitstopTimer, fx.hitstopSec);
    if (fx.damageFlash > 0) this.damageFlash = Math.max(this.damageFlash, fx.damageFlash);
    this.progress = applyWorldEventSideEffects(
      worldEvents, fx.stampedLandmarkIds, this.director.vaultStreak, this.progress, this.runDiscoveryLines
    );

    if (worldEvents.some((e) => e.kind === 'extract_complete')) {
      this.pendingExtractClimaxSec = 1.1;
      this.emitSnapshot();
      return;
    }
    const settleAndFinish =
      fx.runEnded ||
      worldEvents.some((e) => e.kind === 'victory' || e.kind === 'run_end' || e.kind === 'courier_shift_done');
    if (settleAndFinish) { this.finishRun(); return; }
    if (fx.draftReady) { this.status = 'upgrade_draft'; this.draftOpenedAtMs = performance.now(); soundEngine.setMusicDucked(true); }
    if (fx.shouldEmitNow) this.emitSnapshot();

    this.vfx.update(dt * this.flight.timeScale);
    if (
      !this.diag?.applyCameraOverride(this.camera) &&
      !applySessionCameraOverride(this.camera, this.director, this.flight, this.viewportW, this.viewportH, dt)
    ) {
      this.camera.update(dt, {
        x: this.flight.x, y: this.flight.y, vx: this.flight.vx, vy: this.flight.vy,
        altitude: this.flight.altitude01,
        speedRatio: Math.min(1.5, (this.flight.speed / this.flight.effectiveStats.boostSpeed) * this.flight.cameraPunch),
        bank: this.flight.bankAngle,
      });
    }
    this.diag?.assertCameraFinite(this.camera, 'post-camera');
  }

  private finishRun(): void {
    this.pendingExtractClimaxSec = 0; this.status = 'summary';
    const settled = settleRunAndBuildPostcard({
      mode: this.mode, flight: this.flight, director: this.director, progress: this.progress,
      paintStrokes: this.director.exportPaintStrokes(), runDiscoveryLines: this.runDiscoveryLines,
      mapRenderer: this.mapRenderer,
      onPostcardRefresh: (imageDataUrl, portraitImageDataUrl) => {
        if (this.status !== 'summary' || this.postcard?.data !== settled.postcard.data) return;
        this.postcard = { ...this.postcard, imageDataUrl, ...(portraitImageDataUrl ? { portraitImageDataUrl } : {}) };
        this.emitSnapshot();
      },
    });
    this.progress = settled.progress; this.postcard = settled.postcard; this.emitSnapshot();
    finalizeSkywritingRecording({
      recorder: this.recorder,
      targetData: settled.postcard.data,
      isStillActive: () => this.status === 'summary' && this.postcard?.data === settled.postcard.data,
      onVideoReady: (video) => {
        if (!this.postcard) return;
        this.postcard = { ...this.postcard, video };
        this.emitSnapshot();
      },
    });
  }

  private emitSnapshot(): void {
    if (this.listeners.size === 0) return;
    const snap = this.getSnapshot();
    for (const fn of this.listeners) fn(snap);
  }

  private resetAllInputs(): void { (this.inputMgr as { resetAllInputs?: () => void }).resetAllInputs?.(); }

  private applyQualityProfile(profile: QualityProfile, resetGovernor: boolean): void {
    this.qualityProfile = profile;
    if (resetGovernor) this.fpsGovernor.reset(profile.tier);
    this.mapRenderer.setQualityProfile(profile);
    this.syncCanvasSize();
  }

  private syncCanvasSize = (): void => {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect.width || window.innerWidth || 1280));
    const h = Math.max(240, Math.round(rect.height || window.innerHeight || 720));
    this.dpr = Math.max(1, Math.min(this.qualityProfile.dprCap, window.devicePixelRatio || 1));
    this.viewportW = w; this.viewportH = h;
    const tw = Math.round(w * this.dpr); const th = Math.round(h * this.dpr);
    if (this.canvas.width !== tw || this.canvas.height !== th) { this.canvas.width = tw; this.canvas.height = th; }
    this.camera.setViewport(w, h);
    this.vfx.setViewport(w, h);
  };
}
