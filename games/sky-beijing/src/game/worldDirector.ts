/**
 * Shared aerial world simulation & ModeSession host for Cloud Wings.
 * Owns reusable world state (entities, telegraphs, weather, water/thermal/wind collisions,
 * stamps, enclaves, stunts, combo/fever, trail, RNG) and delegates mode-specific lifecycle
 * to `this.session: ModeSession` created via `MODE_REGISTRY`.
 */

import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { LANDMARKS } from '../data/landmarks';
import {
  BASE_FEVER_COMBO, SKY_PAINT_PALETTE, WEATHER_META,
  type ActTransitionBanner, type ActiveContract, type AircraftId, type AircraftRank,
  type CourierHudState, type CourierLoadoutConfig, type CourierProfile, type CourierShiftSettlement,
  type DailyMedal, type DailyObjective, type EnclaveDiscovery, type ExpeditionBeacon,
  type ExpressDifficultyId, type FlightPostcardData, type GameMode,
  type HazardTelegraph, type HazardTelegraphKind, type LandmarkDef, type PaintStroke,
  type ResolvedAircraftBuild, type RunOutcome, type RunStageInfo, type SkyPaintState,
  type SkywritingConfig, type SkywritingHudState, type StuntId, type UpgradeDef,
  type UpgradeEffects, type UpgradeRarity, type WeatherPhase, type WeatherState, type WorldCoord,
} from '../types';
import { EnclaveSystem } from './enclaveSystem';
import type { ExpeditionRunSettlement } from './expedition/cargoGrid';
import { getModeDef } from './modes/registry';
import type {
  ExpeditionRaidConfig,
  ModeAction,
  ModeActionContext,
  ModeMarker,
  ModeRules,
  ModeSession,
  ModeSimulationHost,
  ModeSummaryModel,
} from './modes/types';
import { speedToKmh, type ExternalWindForce, type FlightState, type FlightStepEvents } from './physics';
import { resolveExpeditionSkillOrbPickup } from './skillSystem';
import {
  computeAircraftRank,
  computeExpeditionMedal,
  computeStuntReward,
  stepWeatherState,
} from './runArc';
import { getSkillSpec } from './skills/registry';
import { stepTelegraphSchedule } from './telegraphs';
import type { ExpeditionHudState, HudBanner, HudBannerKind } from './types';
import {
  applyDiveShockwaveToEntities,
  resolveWaterSkimmingRewards,
  stepTelegraphs,
  stepWorldEntities,
  type EntityStepContext,
} from './worldCollisions';
import {
  STUNT_META,
  clampToSpawnBounds,
  coarsePxToKm,
  computeRunGrade,
  createSeededRng,
  hashStringToSeed,
  rollExpeditionRandomUpgrade,
  rollUpgradeDraftCards,
  spawnAmbientEntities,
  type WorldEntity,
  type WorldEvent,
} from './worldSpawner';

export {
  STUNT_META, coarsePxToKm, computeAircraftRank, computeExpeditionMedal,
  computeRunGrade, createSeededRng, hashStringToSeed, type WorldEntity, type WorldEvent,
};

const EMPTY_PAINT_STATE: SkyPaintState = {
  enabled: false,
  color: SKY_PAINT_PALETTE[0].color,
  glowColor: SKY_PAINT_PALETTE[0].glowColor,
  width: 8,
  strokeCount: 0,
  pointCount: 0,
  canUndo: false,
};

export class WorldDirector implements ModeSimulationHost {
  readonly mode: GameMode;
  readonly rules: ModeRules;
  readonly dailySeed: string | null;
  readonly session: ModeSession;
  readonly enclaveSystem: EnclaveSystem;

  private rng: () => number;
  private readonly resolvedBuild?: ResolvedAircraftBuild;
  private maxClockSec: number;
  private entitySeq = 1;
  private bannerSeq = 1;
  private telegraphSeq = 1;

  outcome: RunOutcome = 'in_progress';
  stage: RunStageInfo;

  score = 0;
  combo = 0;
  maxCombo = 0;
  comboTimer = 0;
  feverActive = false;
  aircraftRank: AircraftRank = 1;
  deliveries = 0;
  durationSec = 0;
  maxSpeedKmh = 0;
  clockSec: number | null;
  pendingDraft = false;
  draftChoices: UpgradeDef[] = [];

  hullHitsTaken = 0;
  skillsUsedCount = 0;

  entities: WorldEntity[] = [];
  telegraphs: HazardTelegraph[] = [];
  weather: WeatherState;
  activeBanner: HudBanner | null = null;
  activeCrosswindForce: ExternalWindForce = { x: 0, y: 0 };

  discoveredInRun = new Set<string>();
  knownDiscovered = new Set<string>();
  visitedOuterInRun = new Set<string>();
  outerCachesCollected = 0;
  stuntsInRun = new Set<StuntId>();
  trail: WorldCoord[] = [];

  private trailTimer = 0;
  private spawnTimer = 0;
  private thunderTimer = 4;
  private telegraphTimers = new Map<HazardTelegraphKind, number>();
  private chainZapCooldown = 0;
  private tetherVfxCooldown = 0;
  private afterimageCooldown = 0;
  private ringDriftTimes: number[] = [];
  private stuntCooldowns = new Map<StuntId, number>();

  constructor(
    mode: GameMode,
    dailySeed: string | null,
    previouslyDiscovered: readonly string[] = [],
    previouslyDiscoveredEnclaves: readonly string[] = [],
    aircraftId?: AircraftId,
    raidConfig?: ExpeditionRaidConfig,
    courierConfig?: CourierLoadoutConfig,
    courierProfile?: CourierProfile,
    expressDifficultyId?: ExpressDifficultyId,
    resolvedBuild?: ResolvedAircraftBuild,
    skywritingConfig?: SkywritingConfig,
    expeditionStash?: import('../types').ExpeditionStashState
  ) {
    const def = getModeDef(mode);
    this.mode = def.id;
    this.rules = def.rules;
    this.dailySeed = def.usesDailySeed ? dailySeed : null;
    this.resolvedBuild = resolvedBuild;

    const seedNum =
      this.dailySeed !== null
        ? hashStringToSeed(`sky-beijing:${def.id}:${this.dailySeed}`)
        : hashStringToSeed(`${Date.now()}:${Math.random()}`);
    this.rng = createSeededRng(seedNum);

    this.session = def.createSession({
      dailySeed: this.dailySeed, aircraftId, expressDifficultyId,
      raidConfig, expeditionStash, courierConfig, courierProfile, resolvedBuild, skywritingConfig,
    });
    this.enclaveSystem = new EnclaveSystem(previouslyDiscoveredEnclaves);
    this.clockSec = this.rules.initialClockSec;
    this.maxClockSec = this.clockSec !== null ? Math.max(180, this.clockSec + 30) : 180;
    this.knownDiscovered = new Set(previouslyDiscovered);
    this.stage = this.session.getStageInfo(this);

    const dawn = WEATHER_META.dawn;
    this.weather = {
      phase: 'dawn', nextPhase: 'dawn', blend: 1,
      windX: dawn.windX, windY: dawn.windY, gustStrength: dawn.gustStrength,
      lightningFlash: 0, cycleLoop: 0,
    };
  }

  get enclavesFound(): readonly EnclaveDiscovery[] { return this.enclaveSystem.discoveriesInRun; }
  get enclavesFoundCount(): number { return this.enclaveSystem.discoveriesInRun.length; }
  get stuntsCount(): number { return this.stuntsInRun.size; }
  get actTransitionBanner(): ActTransitionBanner | null { return this.session.getActTransitionBanner?.() ?? null; }
  get contracts(): readonly ActiveContract[] { return this.session.getActiveContracts?.() ?? []; }
  get dailyObjectives(): readonly DailyObjective[] { return this.session.getDailyObjectives?.() ?? []; }
  get dailyMedal(): DailyMedal { return this.session.getDailyMedal?.() ?? 'none'; }
  get vaultsClaimed(): number { return this.session.getVaultStats?.().claimed ?? 0; }
  get vaultStreak(): number { return this.session.getVaultStats?.().streak ?? 0; }
  get deliveriesToNextDraft(): number { return this.session.getDeliveriesToNextDraft?.() ?? 0; }
  get endlessOverdrive(): boolean { return this.session.isEndlessOverdrive?.() ?? false; }
  getExpressDifficultyId(): ExpressDifficultyId { return this.session.getExpressDifficultyId?.() ?? 'standard'; }
  getExpressPrecisionDeliveries(): number { return this.session.getExpressPrecisionDeliveries?.() ?? 0; }

  getExpeditionBeacons(playerCoord: WorldCoord): ExpeditionBeacon[] {
    return this.session.getExpeditionBeacons?.(playerCoord) ?? [];
  }
  getExpeditionState(playerCoord: WorldCoord): ExpeditionHudState | null {
    return this.session.getExpeditionState?.(playerCoord) ?? null;
  }
  getExpeditionSettlement(): ExpeditionRunSettlement | null {
    return this.session.getExpeditionSettlement?.() ?? null;
  }
  getCourierState(playerCoord: WorldCoord): CourierHudState | null {
    return this.session.getCourierState?.(playerCoord) ?? null;
  }
  getCourierSettlement(): CourierShiftSettlement | null {
    return this.session.getCourierSettlement?.() ?? null;
  }
  getSkywritingState(): SkywritingHudState | null {
    return this.session.getSkywritingState?.() ?? null;
  }
  consumeAutopilotInput(dt: number, flight: FlightState): import('./physics').FlightInput | null {
    return this.session.consumeAutopilotInput?.(dt, flight) ?? null;
  }
  getSimulationSubSteps(): number {
    return this.session.getSimulationSubSteps?.() ?? 1;
  }
  getCameraOverride(flight: FlightState, viewportW: number, viewportH: number) {
    return this.session.getCameraOverride?.(flight, viewportW, viewportH) ?? null;
  }
  setRecordingMetrics(recording: boolean, supported: boolean, recordingSec: number): void {
    this.session.setRecordingMetrics?.(recording, supported, recordingSec);
  }
  getSkywritingTitle(): string | undefined {
    return this.session.getSkywritingTitle?.();
  }
  getTimeScaleOverride(): number {
    return this.session.getTimeScaleOverride?.() ?? 1.0;
  }
  getMarkers(playerCoord: WorldCoord): ModeMarker[] {
    return this.session.getMarkers(playerCoord);
  }
  getPrimaryNavigationCoord(coord: WorldCoord): WorldCoord | null {
    return this.session.getPrimaryNavTarget(coord);
  }
  getPaintState(): SkyPaintState {
    return this.session.getPaintState?.() ?? EMPTY_PAINT_STATE;
  }
  getPaintStrokes(): readonly PaintStroke[] {
    return this.session.getPaintStrokes?.() ?? [];
  }
  exportPaintStrokes(): PaintStroke[] {
    return this.session.exportPaintStrokes?.() ?? [];
  }
  breakPaintStroke(): void {
    this.session.breakPaintStroke?.();
  }
  canContinueEndless(): boolean {
    return this.session.canContinueEndless?.(this.outcome) ?? false;
  }
  buildSummaryModel(data: FlightPostcardData): ModeSummaryModel {
    return this.session.buildSummaryModel(data);
  }

  initialize(startCoord: WorldCoord, mods: UpgradeEffects): void {
    this.entities = [];
    this.telegraphs = [];
    this.trail = [{ x: startCoord.x, y: startCoord.y }];
    this.session.init(this, startCoord, mods);
    this.maxClockSec = this.clockSec !== null ? Math.max(180, this.clockSec + 30) : 180;
    this.stage = this.session.getStageInfo(this);

    spawnAmbientEntities(
      this.entities, () => this.entitySeq++, this.rng,
      startCoord, this.weather, mods, this.stage.threatLevel, true, undefined, this.rules.spawnProfile
    );
  }

  finishEarly(): void {
    this.session.onFinishEarly(this);
  }

  dispatchAction(action: ModeAction, ctx: Omit<ModeActionContext, 'host'>): boolean {
    return this.session.onAction?.(action, { ...ctx, host: this }) ?? false;
  }

  setWeatherManual(phase: WeatherPhase): void {
    const w = WEATHER_META[phase];
    this.weather = { ...this.weather, phase, nextPhase: phase, blend: 1, windX: w.windX, windY: w.windY, gustStrength: w.gustStrength, lightningFlash: 0 };
  }

  getMaxComboCap(mods: UpgradeEffects): number { return 12 + mods.maxComboBonus; }
  getComboTimerMax(mods: UpgradeEffects): number { return 14 + mods.chainTimerBonus; }
  getFeverThreshold(mods: UpgradeEffects): number { return Math.max(3, BASE_FEVER_COMBO + mods.feverThresholdDelta); }

  syncAircraftRank(collectedStacks: ReadonlyMap<string, number>, flight?: FlightState): boolean {
    let total = 0;
    for (const n of collectedStacks.values()) total += n;
    const { rank } = computeAircraftRank(total);
    const rankedUp = rank > this.aircraftRank;
    this.aircraftRank = rank;
    if (rankedUp && flight) {
      this.pushBanner('rank_up', `战机进阶 · Lv.${rank}`, `AIRCRAFT RANK ${rank}`, '机体光环与威能全面强化', 'Airframe Aura Upgraded', '#F5B82E');
    }
    return rankedUp;
  }

  getNearestLandmark(coord: WorldCoord): { landmark: LandmarkDef; distPx: number } {
    let best = LANDMARKS[0];
    let bestSq = Infinity;
    for (const lm of LANDMARKS) {
      const sq = (lm.coord.x - coord.x) ** 2 + (lm.coord.y - coord.y) ** 2;
      if (sq < bestSq) { bestSq = sq; best = lm; }
    }
    return { landmark: best, distPx: Math.sqrt(bestSq) };
  }

  rollUpgradeDraft(collectedStacks: ReadonlyMap<string, number>, guaranteedMinRarity?: UpgradeRarity): UpgradeDef[] {
    return rollUpgradeDraftCards(this.rng, collectedStacks, guaranteedMinRarity);
  }

  pushBanner(
    kind: HudBannerKind, titleZh: string, titleEn: string,
    subtitleZh: string, subtitleEn: string, accentColor: string, sealGlyph?: string
  ): void {
    this.activeBanner = {
      id: this.bannerSeq++, kind, titleZh, titleEn, subtitleZh, subtitleEn, accentColor, sealGlyph,
      remainingSec: kind === 'enclave' || kind === 'stage_clear' || kind === 'act_transition' ? 3.4 : kind === 'stamp' || kind === 'stunt' ? 2.7 : 2.1,
    };
  }

  nextRandom(): number { return this.rng(); }
  nextEntityId(): number { return this.entitySeq++; }
  addClock(delta: number): void {
    if (this.clockSec === null) return;
    if (delta > 0) this.clockSec = Math.min(Math.max(this.maxClockSec, this.clockSec), this.clockSec + delta);
    else this.clockSec = Math.max(0, this.clockSec + delta);
  }

  update(
    dt: number, flight: FlightState, flightEvents: FlightStepEvents,
    mods: UpgradeEffects, collectedStacks: Map<string, number>
  ): WorldEvent[] {
    const rawStep = Math.min(0.05, Math.max(0, dt));
    const worldStep = rawStep * flight.timeScale;
    const events: WorldEvent[] = [];
    this.durationSec += rawStep;
    const speedKmh = speedToKmh(flight.speed);
    if (Number.isFinite(speedKmh) && speedKmh > this.maxSpeedKmh) {
      this.maxSpeedKmh = speedKmh;
    }

    this.trailTimer += rawStep;
    if (this.trailTimer >= 0.32) {
      this.trailTimer = 0;
      const last = this.trail[this.trail.length - 1];
      if (!last || Math.hypot(flight.x - last.x, flight.y - last.y) >= 10) {
        this.trail.push({ x: flight.x, y: flight.y });
        if (this.trail.length > 640) this.trail.shift();
      }
    }

    if (this.activeBanner && (this.activeBanner.remainingSec -= rawStep) <= 0) this.activeBanner = null;
    for (const [id, cd] of this.stuntCooldowns) {
      if (cd <= rawStep) this.stuntCooldowns.delete(id);
      else this.stuntCooldowns.set(id, cd - rawStep);
    }

    this.handleFlightStepEvents(flight, flightEvents, mods, events);
    this.thunderTimer = stepWeatherState(this.weather, this.thunderTimer, this.rng, worldStep, events);
    this.updateTelegraphSpawning(worldStep, flight, events);

    if (this.combo > 0 && (this.comboTimer -= worldStep) <= 0) { this.combo = 0; this.comboTimer = 0; }

    const wasFever = this.feverActive;
    this.feverActive = this.combo >= this.getFeverThreshold(mods);
    flight.feverActive = this.feverActive;
    if (this.feverActive && !wasFever) {
      this.pushBanner('fever', '狂风时刻 · FEVER!', 'FEVER OVERDRIVE', '+25% 得分与速度 · 技能充能加速', '+25% Score/Speed · Fast Skill Charge', '#F5B82E');
      events.push({ kind: 'fever_start', x: flight.x, y: flight.y, soundEvent: 'fever_start', color: '#F5B82E', trauma: 0.25 });
    }

    this.checkStampDiscoveries(flight, events);
    this.checkEnclaveDiscoveries(flight, mods, collectedStacks, events);

    const colCtx = this.buildEntityStepContext(flight, mods, collectedStacks);
    if (flight.skimmingWater && !this.rules.calmAirspace && !this.rules.suppressDiscoveries) {
      resolveWaterSkimmingRewards(rawStep, colCtx, flightEvents.waterSkimBonusReady, events);
    }
    const hullPreTelegraph = flight.hull;
    this.activeCrosswindForce = stepTelegraphs(worldStep, colCtx, events);
    const lightningRed = this.session.getLightningDamageReduction?.() ?? 0;
    if (lightningRed > 0 && flight.hull < hullPreTelegraph) {
      const lost = hullPreTelegraph - flight.hull;
      flight.hull = Math.min(flight.maxHull, flight.hull + lost * lightningRed);
      const lastDmg = events[events.length - 1];
      if (lastDmg?.kind === 'damage') lastDmg.text = `防雷涂装减伤 -${(lost * (1 - lightningRed)).toFixed(1)}`;
    }
    stepWorldEntities(worldStep, colCtx, events);

    this.session.update(rawStep, this, flight, flightEvents, mods, collectedStacks, events);

    if (this.outcome === 'in_progress') {
      if (!this.rules.invulnerable && flight.hull <= 0) {
        this.outcome = 'hull_destroyed';
        this.session.onHullDestroyed?.(this);
        events.push({ kind: 'run_end', x: flight.x, y: flight.y, text: '机身损毁' });
        return events;
      }
      if (this.clockSec !== null && (this.clockSec = Math.max(0, this.clockSec - worldStep)) <= 0) {
        this.session.onClockExpired(this, flight, events);
        return events;
      }
    }

    if ((this.spawnTimer -= worldStep) <= 0) {
      this.spawnTimer = Math.max(0.95, 1.8 - this.stage.threatLevel * 0.28);
      spawnAmbientEntities(this.entities, () => this.entitySeq++, this.rng, { x: flight.x, y: flight.y }, this.weather, mods, this.stage.threatLevel, false, flight.heading, this.rules.spawnProfile);
    }
    return events;
  }

  private handleFlightStepEvents(flight: FlightState, fe: FlightStepEvents, mods: UpgradeEffects, events: WorldEvent[]): void {
    if (fe.triggeredSkill) {
      this.skillsUsedCount += 1;
      const skillDef = getSkillSpec(AIRCRAFT_BY_ID[flight.aircraftId].skillId);
      this.pushBanner('skill', `秘技 · ${skillDef.nameZh}`, skillDef.nameEn, skillDef.tacticalTagZh, skillDef.shortDescEn, skillDef.color);
      events.push({
        kind: 'skill_activate', x: flight.x, y: flight.y, skillId: fe.triggeredSkill,
        soundEvent: skillDef.sfxId, text: skillDef.nameZh, color: skillDef.color, hitstopSec: 0.03, trauma: 0.32,
        vfxEvent: { kind: 'skill_activate', x: flight.x, y: flight.y, skillId: fe.triggeredSkill, color: skillDef.color, intensity: 1.2 },
      });
    }
    if (!this.rules.suppressDiscoveries) {
      if (fe.enteredUltraLow) {
        this.pushBanner('altitude_breakthrough', '穿巷贴地 · 超低空突破!', 'ULTRA-LOW BREAKTHROUGH', '地效提速 · 超频掠水回能', 'Ground-Effect Speed & Super Skim', '#18E0C0');
        events.push({ kind: 'vfx', x: flight.x, y: flight.y, soundEvent: 'alt_ultra_low', color: '#18E0C0', vfxEvent: { kind: 'altitude_breakthrough', x: flight.x, y: flight.y, color: '#18E0C0', intensity: 1.0 } });
      } else if (fe.enteredStratosphere) {
        this.pushBanner('altitude_breakthrough', '九霄平流 · 俯瞰全境!', 'STRATOSPHERE BREAKTHROUGH', '全境视野 · 无视中低空障碍 · [F]天降俯冲', 'Panoramic Overlook · [F] Meteor Dive Ready', '#B86BFF');
        events.push({ kind: 'vfx', x: flight.x, y: flight.y, soundEvent: 'alt_stratosphere', color: '#B86BFF', vfxEvent: { kind: 'altitude_breakthrough', x: flight.x, y: flight.y, color: '#B86BFF', intensity: 1.2 } });
      }
    }
    if (fe.powerDiveImpact || (fe.triggeredDiveSurge && fe.diveShockRadius > 0)) {
      applyDiveShockwaveToEntities(
        this.entities, flight, Math.max(52, fe.diveShockRadius),
        (pts) => { if (!this.rules.suppressArcadeScore) this.score += pts; },
        events, fe.powerDiveFromStratosphere, Boolean(this.rules.suppressArcadeScore)
      );
      if (fe.powerDiveFromStratosphere) this.triggerStunt('stratosphere_drop', flight, mods, events);
    }
    if (fe.triggeredThermal && mods.thermalClockBonus > 0) this.addClock(mods.thermalClockBonus);
    if (fe.inCbdLowBoost && !this.rules.suppressDiscoveries) this.triggerStunt('thread_cbd', flight, mods, events);
  }

  private buildEntityStepContext(
    flight: FlightState,
    mods: UpgradeEffects,
    collectedStacks: Map<string, number>
  ): EntityStepContext {
    return {
      rules: this.rules, entities: this.entities, telegraphs: this.telegraphs, weather: this.weather,
      flight, mods, threatLevel: this.stage.threatLevel, combo: this.combo, comboTimer: this.comboTimer,
      comboTimerMax: this.getComboTimerMax(mods), clockSec: this.clockSec, durationSec: this.durationSec,
      feverActive: this.feverActive, ringDriftTimes: this.ringDriftTimes,
      chainZapCooldown: this.chainZapCooldown, tetherVfxCooldown: this.tetherVfxCooldown, afterimageCooldown: this.afterimageCooldown,
      setChainZapCooldown: (sec) => { this.chainZapCooldown = sec; },
      setTetherVfxCooldown: (sec) => { this.tetherVfxCooldown = sec; },
      setAfterimageCooldown: (sec) => { this.afterimageCooldown = sec; },
      addScore: (pts) => { if (!this.rules.suppressArcadeScore) this.score += pts; },
      setCombo: (c) => { this.combo = Math.min(this.getMaxComboCap(mods), Math.max(0, c)); if (this.combo > this.maxCombo) this.maxCombo = this.combo; },
      setComboTimer: (sec) => { this.comboTimer = sec; },
      addClock: (delta) => this.addClock(delta),
      recordHullHit: () => { this.hullHitsTaken += 1; },
      triggerStunt: (id, evs) => this.triggerStunt(id, flight, mods, evs),
      pushShieldBanner: () => this.pushBanner('shield', '环绕玉盾抵挡', 'Jade Shield Blocked', '机身无伤 · 连击未中断', 'Zero Hull Damage · Combo Kept', '#68E4CD'),
      onSkyCacheCollected: (_x, _y, evs) => {
        this.outerCachesCollected += 1;
        if (this.rules.allowDrafts && !this.pendingDraft && this.outerCachesCollected % 2 === 0) {
          this.triggerUpgradeDraft(collectedStacks, flight, evs, 'rare');
        }
      },
      onSkillOrbCollected: (x, y, evs) => this.handleSkillOrbPickup(x, y, flight, mods, collectedStacks, evs),
    };
  }

  private handleSkillOrbPickup(
    x: number, y: number, flight: FlightState, mods: UpgradeEffects,
    collectedStacks: Map<string, number>, events: WorldEvent[]
  ): void {
    const out = resolveExpeditionSkillOrbPickup(
      rollExpeditionRandomUpgrade(this.rng, collectedStacks), flight, mods, collectedStacks, this.resolvedBuild
    );
    if (out.picked) this.syncAircraftRank(collectedStacks);
    this.pushBanner('skill', out.bannerTitleZh, '', out.bannerSubtitleZh, '', out.color, out.sealGlyph);
    events.push({
      kind: 'skill_pickup', x, y, upgradeId: out.picked?.id, text: out.popupText, subtext: out.popupSubtext,
      color: out.color, soundEvent: 'upgrade_pick', trauma: 0.16,
      vfxEvent: { kind: 'vault_claim_burst', x, y, color: out.color, radius: 58, intensity: 1.05 },
    });
  }

  private checkEnclaveDiscoveries(flight: FlightState, mods: UpgradeEffects, collectedStacks: ReadonlyMap<string, number>, events: WorldEvent[]): void {
    if (this.rules.suppressDiscoveries) return;
    const found = this.enclaveSystem.checkPlayerPosition({ x: flight.x, y: flight.y }, this.durationSec, this.rules, this.combo, events);
    if (!found) return;
    if (!this.rules.suppressArcadeScore) this.score += found.scoreAwarded;
    this.addClock(found.clockAwarded);
    this.combo = Math.min(this.getMaxComboCap(mods), this.combo + 3);
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    this.comboTimer = this.getComboTimerMax(mods);
    this.pushBanner('enclave', found.bannerTitleZh, found.bannerTitleEn, found.bannerSubtitleZh, found.bannerSubtitleEn, found.enclave.accentColor, found.enclave.sealGlyph);
    this.triggerStunt('enclave_explorer', flight, mods, events);
    if (found.grantsMythicDraft) this.triggerUpgradeDraft(collectedStacks, flight, events, found.draftMinRarity);
  }

  private updateTelegraphSpawning(step: number, flight: FlightState, events: WorldEvent[]): void {
    const schedule = this.session.getTelegraphSchedule(this);
    if (schedule.length === 0) return;
    const spawned = stepTelegraphSchedule(step, this.durationSec, schedule, this.telegraphTimers, this.telegraphs, {
      nextId: () => this.telegraphSeq++, rng: this.rng, x: flight.x, y: flight.y, vx: flight.vx, vy: flight.vy, heading: flight.heading, clampBounds: clampToSpawnBounds,
    });
    for (const ev of spawned) events.push(ev);
  }

  private checkStampDiscoveries(flight: FlightState, events: WorldEvent[]): void {
    if (this.rules.suppressDiscoveries) return;
    for (const lm of LANDMARKS) {
      const detectR = Math.max(lm.deliveryRadius * 1.45, lm.regionTier === 'outer' ? 96 : 72);
      if ((flight.x - lm.coord.x) ** 2 + (flight.y - lm.coord.y) ** 2 > detectR * detectR) continue;
      const suppressScore = Boolean(this.rules.suppressArcadeScore);
      const isOuterFirstVisit = (lm.regionTier === 'outer' || !lm.inFineRegion) && !this.visitedOuterInRun.has(lm.id);
      if (isOuterFirstVisit) {
        this.visitedOuterInRun.add(lm.id);
        if (!suppressScore) this.score += 1200;
        this.addClock(5);
        flight.boost = Math.min(flight.boostMax, flight.boost + 60);
        const clkTag = this.clockSec !== null ? '+5s 航时' : '';
        this.pushBanner(
          'stamp', `远郊首航奖励 · ${lm.nameZh}`, `Outer First Visit · ${lm.nameEn}`,
          suppressScore ? `${clkTag ? `${clkTag} · ` : ''}气流暴充!` : `+1,200 分${clkTag ? ` · ${clkTag}` : ''} · 气流暴充!`,
          suppressScore ? '+5s · Boost Refill' : '+1,200 pts · +5s · Boost Refill', '#B86BFF', lm.sealGlyph
        );
        events.push({
          kind: 'stamp', x: lm.coord.x, y: lm.coord.y, landmarkId: lm.id,
          scoreDelta: suppressScore ? undefined : 1200, clockDelta: 5,
          text: suppressScore ? '远郊首航' : '远郊首航 +1200', subtext: `${lm.nameZh}${this.clockSec !== null ? ' · +5s' : ''}`, color: '#B86BFF', trauma: 0.16,
          vfxEvent: { kind: 'vault_claim_burst', x: lm.coord.x, y: lm.coord.y, color: '#B86BFF', radius: 64, intensity: 1.0 },
        });
      }

      if (this.discoveredInRun.has(lm.id)) continue;
      this.discoveredInRun.add(lm.id);
      const isBrandNew = !this.knownDiscovered.has(lm.id);
      this.knownDiscovered.add(lm.id);
      const bonus = suppressScore ? 0 : isBrandNew ? 450 : 120;
      if (bonus > 0) this.score += bonus;
      if (isBrandNew && !isOuterFirstVisit) {
        this.pushBanner('stamp', `印章收录 · ${lm.nameZh}`, `Stamp · ${lm.nameEn}`, suppressScore ? lm.district : `+${bonus} · ${lm.district}`, suppressScore ? lm.district : `+${bonus} · ${lm.district}`, '#E05B3E', lm.sealGlyph);
        events.push({ kind: 'stamp', x: lm.coord.x, y: lm.coord.y, landmarkId: lm.id, scoreDelta: bonus || undefined, text: `印 · ${lm.sealGlyph}`, subtext: lm.nameZh, color: '#E05B3E' });
      }
    }
  }

  triggerUpgradeDraft(collectedStacks: ReadonlyMap<string, number>, flight: FlightState, events: WorldEvent[], guaranteedMinRarity?: UpgradeRarity): void {
    if (!this.rules.allowDrafts) return;
    const choices = this.rollUpgradeDraft(collectedStacks, guaranteedMinRarity);
    if (choices.length === 0) return;
    this.pendingDraft = true;
    this.draftChoices = choices;
    events.push({ kind: 'draft_ready', x: flight.x, y: flight.y });
  }

  triggerStunt(id: StuntId, flight: FlightState, mods: UpgradeEffects, events: WorldEvent[]): void {
    if (this.stuntCooldowns.has(id)) return;
    this.stuntCooldowns.set(id, 5.5);
    this.stuntsInRun.add(id);
    const suppressScore = Boolean(this.rules.suppressArcadeScore);
    const meta = STUNT_META[id];
    const r = computeStuntReward(id, this.combo, flight, mods, suppressScore);
    if (!suppressScore) this.score += r.pts;
    if (r.comboDelta > 0) {
      this.combo = Math.min(this.getMaxComboCap(mods), this.combo + r.comboDelta);
      this.maxCombo = Math.max(this.maxCombo, this.combo);
    }
    if (r.resetComboTimer) this.comboTimer = this.getComboTimerMax(mods);
    else if (r.comboTimerDelta > 0) this.comboTimer = Math.min(this.getComboTimerMax(mods), this.comboTimer + r.comboTimerDelta);
    if (r.clockDelta > 0) this.addClock(r.clockDelta);
    this.pushBanner('stunt', meta.nameZh, meta.nameEn, r.rewardText, suppressScore ? '' : `+${r.pts}`, meta.color);
    events.push({ kind: 'stunt', x: flight.x, y: flight.y, stuntId: id, scoreDelta: suppressScore ? undefined : r.pts, text: meta.nameZh, subtext: r.rewardText || undefined, color: meta.color, trauma: 0.22 });
  }
}
