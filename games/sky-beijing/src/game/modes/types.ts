/**
 * Declarative ModeRules, polymorphic ModeMarker, ModeAction, ModeSummaryModel,
 * ModeSession lifecycle, and GameModeDefinition plugin contracts for Sky Beijing.
 */

import type { SpawnProfile, TelegraphScheduleEntry } from '../../data/entities';
import type { FlightCamera } from '../../engine/camera';
import type { VfxSystem } from '../../art/vfx';
import type {
  ActiveContract,
  ActTransitionBanner,
  AircraftId,
  ConsumableLoadoutSlot,
  ContractCondition,
  ContractTier,
  CourierHudState,
  CourierLoadoutConfig,
  CourierProfile,
  CourierShiftSettlement,
  DailyMedal,
  DailyObjective,
  ExpeditionBeacon,
  ExpeditionVaultTier,
  ExpeditionWeaponId,
  ExpressDifficultyId,
  FlightPostcardData,
  GameMode,
  PaintStroke,
  RaidDifficultyId,
  ResolvedAircraftBuild,
  RunOutcome,
  RunStageInfo,
  SkyPaintState,
  SkywritingCameraMode,
  SkywritingConfig,
  SkywritingHudState,
  SkywritingSpeedPreset,
  StuntId,
  TacticalGearId,
  UpgradeEffects,
  UpgradeRarity,
  WeatherPhase,
  WeatherState,
  WorldCoord,
} from '../../types';
import type { ExpeditionRunSettlement } from '../expedition/cargoGrid';
import type { FlightState, FlightStepEvents } from '../physics';
import type { ExpeditionHudState, HudBannerKind, PersistedProgress } from '../types';
import type { WorldEntity, WorldEvent } from '../worldSpawner';

/** Pre-run raid configuration passed into Mode 2 (`expedition`). */
export interface ExpeditionRaidConfig {
  difficultyId: RaidDifficultyId;
  equippedGear: TacticalGearId[];
  weaponId?: ExpeditionWeaponId;
  consumables?: ConsumableLoadoutSlot[];
  keycardIds?: string[];
  activeContractIds?: string[];
}

/** Subset of mode rules consumed directly by flight physics & skill cooldowns. */
export interface FlightRules {
  invulnerable: boolean;
  infiniteBoost: boolean;
  zeroSkillCooldown: boolean;
  unlockAllAltitudes: boolean;
  /** Disables ambient weather wind drift, thermal altitude hijacks, and wind corridor surges. */
  calmAirspace?: boolean;
  /** Allows toggling in-place airbrake hover-stop (Free Flight map inspection). */
  allowBrake?: boolean;
}

export const DEFAULT_FLIGHT_RULES: FlightRules = {
  invulnerable: false,
  infiniteBoost: false,
  zeroSkillCooldown: false,
  unlockAllAltitudes: false,
};

/** Full declarative capability & ruleset table for a game mode. */
export interface ModeRules extends FlightRules {
  initialClockSec: number | null;
  allowDrafts: boolean;
  allowHotSwap: boolean;
  allowManualWeather: boolean;
  allowTeleport: boolean;
  allowPaint: boolean;
  autoWeather: boolean;
  spawnProfile: SpawnProfile;
  enclaveScoreMult: number;
  enclaveClockBonusSec?: number;
  enclaveDraftRarity?: UpgradeRarity;
  /** Suppresses stamp/enclave discovery banners, boost popups, and ambient stunts during silent filming. */
  suppressDiscoveries?: boolean;
  /** Suppresses arcade score accumulation and fake +score popups (Expedition values loot, not arcade pts). */
  suppressArcadeScore?: boolean;
}

export type ModeMarkerVisual =
  | 'delivery_beacon'
  | 'vault_beacon'
  | 'loot_crate'
  | 'extract_point'
  | 'extract_lever'
  | 'world_event'
  | 'radar_relay'
  | 'locked_vault'
  | 'repair_buoy'
  | 'courier_pickup'
  | 'courier_dropoff'
  | 'courier_depot';

/** Unified objective marker rendered in world-space, edge compass, and Beijing Radar. */
export interface ModeMarker {
  id: string;
  landmarkId: string;
  coord: WorldCoord;
  radius: number;
  nameZh: string;
  nameEn: string;
  visual: ModeMarkerVisual;
  isPrimary: boolean;
  color: string;
  compassTier: ContractTier;
  condition: ContractCondition;
  radarKind:
    | 'contract_primary'
    | 'contract_secondary'
    | 'expedition_vault'
    | 'loot_crate'
    | 'extract_point'
    | 'extract_lever'
    | 'world_event'
    | 'radar_relay'
    | 'locked_vault'
    | 'repair_buoy'
    | 'courier_pickup'
    | 'courier_dropoff'
    | 'courier_depot';
  label?: string;
  vaultTier?: ExpeditionVaultTier;
  badgeText?: string;
  urgent?: boolean;
}

/** Unified action union dispatched from UI/Input/Diagnostics into the active ModeSession. */
export type ModeAction =
  | { type: 'continue_endless' }
  | { type: 'switch_aircraft'; aircraftId: AircraftId }
  | { type: 'set_weather'; phase: WeatherPhase }
  | { type: 'teleport_landmark'; landmarkId: string }
  | { type: 'toggle_brake'; enabled?: boolean }
  | { type: 'paint_toggle' }
  | { type: 'paint_set_enabled'; enabled: boolean }
  | { type: 'paint_set_color'; color: string; glowColor?: string }
  | { type: 'paint_set_width'; width: number }
  | { type: 'paint_undo' }
  | { type: 'paint_clear' }
  | { type: 'cargo_toggle_drawer'; open?: boolean }
  | { type: 'cargo_accept_swap' }
  | { type: 'cargo_dismiss_swap' }
  | { type: 'cargo_move_to_safe'; instanceId: string }
  | { type: 'cargo_move_to_bay'; instanceId: string }
  | { type: 'cargo_drop_item'; instanceId: string }
  | { type: 'expedition_fire'; active: boolean }
  | { type: 'expedition_flare' }
  | { type: 'expedition_use_consumable'; slotIndex: 0 | 1 }
  | { type: 'expedition_jettison_contraband'; instanceId: string }
  | { type: 'courier_toggle_drawer'; open?: boolean }
  | { type: 'courier_accept_order'; orderId?: string }
  | { type: 'courier_cancel_order'; orderId: string }
  | { type: 'courier_reorder_waypoint'; waypointId: string; direction: 'up' | 'down' | 'top' }
  | { type: 'courier_auto_route' }
  | { type: 'courier_move_parcel'; orderId: string; col: number; row: number; rotated?: boolean }
  | { type: 'courier_rotate_parcel'; orderId: string }
  | { type: 'courier_auto_pack' }
  | { type: 'skywriting_set_speed'; speed: SkywritingSpeedPreset }
  | { type: 'skywriting_toggle_fast_pen_up' }
  | { type: 'skywriting_set_camera'; cameraMode: SkywritingCameraMode }
  | { type: 'skywriting_toggle_pause' }
  | { type: 'skywriting_takeover' };

export interface ModeSummaryMetric {
  labelZh: string;
  labelEn: string;
  value: string;
  color?: string;
  swatches?: string[];
}

export interface ModeSummaryModel {
  titleZh: string;
  subtitleZh?: string;
  ribbonText?: string;
  ribbonBg?: string;
  ribbonFg?: string;
  heroVariant: 'victory' | 'daily' | 'ended' | 'neutral';
  crestKind: 'grade' | 'seal';
  crestText: string;
  crestAccent?: 'gold' | 'jade';
  headlineLabelZh: string;
  headlineLabelEn: string;
  headlineValue: string;
  headlineSubtext?: string;
  badgeText?: string;
  badgeRarity?: UpgradeRarity;
  metrics: ModeSummaryMetric[];
  objectives?: DailyObjective[];
  medal?: DailyMedal;
  canContinueEndless?: boolean;
  isArtEdition?: boolean;
}

/** Shared WorldSimulation capabilities exposed to a ModeSession. */
export interface ModeSimulationHost {
  readonly mode: GameMode;
  readonly rules: ModeRules;
  readonly dailySeed: string | null;
  entities: WorldEntity[];
  weather: WeatherState;
  stage: RunStageInfo;
  outcome: RunOutcome;
  score: number;
  combo: number;
  maxCombo: number;
  comboTimer: number;
  feverActive: boolean;
  deliveries: number;
  durationSec: number;
  clockSec: number | null;
  hullHitsTaken: number;
  skillsUsedCount: number;
  readonly enclavesFoundCount: number;
  readonly stuntsCount: number;
  nextRandom(): number;
  nextEntityId(): number;
  getMaxComboCap(mods: UpgradeEffects): number;
  getComboTimerMax(mods: UpgradeEffects): number;
  setWeatherManual(phase: WeatherPhase): void;
  pushBanner(
    kind: HudBannerKind,
    titleZh: string,
    titleEn: string,
    subtitleZh: string,
    subtitleEn: string,
    accentColor: string,
    sealGlyph?: string
  ): void;
  triggerStunt(id: StuntId, flight: FlightState, mods: UpgradeEffects, events: WorldEvent[]): void;
  triggerUpgradeDraft(
    collectedStacks: ReadonlyMap<string, number>,
    flight: FlightState,
    events: WorldEvent[],
    guaranteedMinRarity?: UpgradeRarity
  ): void;
}

/** Controller-level services provided to `ModeSession.onAction`. */
export interface ModeActionContext {
  host: ModeSimulationHost;
  flight: FlightState;
  camera: FlightCamera;
  vfx: VfxSystem;
  modifiers: UpgradeEffects;
  status: string;
  unlockAudio(): void;
  switchAircraft(aircraftId: AircraftId): void;
  resumeFromSummary(): void;
  recordDiagnostic(event: string, detail?: string): void;
}

/** Per-run stateful mode plugin owned by WorldDirector. */
export interface ModeSession {
  readonly mode: GameMode;
  readonly rules: ModeRules;
  readonly dailySeed: string | null;

  init(host: ModeSimulationHost, startCoord: WorldCoord, mods: UpgradeEffects): void;
  update(
    dt: number,
    host: ModeSimulationHost,
    flight: FlightState,
    flightEvents: FlightStepEvents,
    mods: UpgradeEffects,
    collectedStacks: ReadonlyMap<string, number>,
    events: WorldEvent[]
  ): void;

  getStageInfo(host: ModeSimulationHost): RunStageInfo;
  getTelegraphSchedule(host: ModeSimulationHost): readonly TelegraphScheduleEntry[];
  getPrimaryNavTarget(coord: WorldCoord): WorldCoord | null;
  getMarkers(playerCoord: WorldCoord): ModeMarker[];

  onFinishEarly(host: ModeSimulationHost): void;
  onClockExpired(host: ModeSimulationHost, flight: FlightState, events: WorldEvent[]): void;
  onHullDestroyed?(host: ModeSimulationHost): void;
  onAction?(action: ModeAction, ctx: ModeActionContext): boolean;

  // Optional feature projections
  getPaintState?(): SkyPaintState;
  getPaintStrokes?(): readonly PaintStroke[];
  exportPaintStrokes?(): PaintStroke[];
  breakPaintStroke?(): void;
  getActTransitionBanner?(): ActTransitionBanner | null;
  getActiveContracts?(): readonly ActiveContract[];
  getDailyObjectives?(): readonly DailyObjective[];
  getDailyMedal?(): DailyMedal;
  getExpeditionBeacons?(playerCoord: WorldCoord): ExpeditionBeacon[];
  getExpeditionState?(playerCoord: WorldCoord): ExpeditionHudState | null;
  getExpeditionSettlement?(): ExpeditionRunSettlement | null;
  getCourierState?(playerCoord: WorldCoord): CourierHudState | null;
  getCourierSettlement?(): CourierShiftSettlement | null;
  getSkywritingState?(): SkywritingHudState | null;
  consumeAutopilotInput?(dt: number, flight: FlightState): import('../physics').FlightInput | null;
  getSimulationSubSteps?(): number;
  getCameraOverride?(
    flight: FlightState,
    viewportW: number,
    viewportH: number
  ): { x: number; y: number; zoom: number; roll?: number; fastConverge?: boolean } | null;
  setRecordingMetrics?(recording: boolean, supported: boolean, recordingSec: number): void;
  getSkywritingTitle?(): string | undefined;
  getTimeScaleOverride?(): number;
  getLightningDamageReduction?(): number;
  getVaultStats?(): { claimed: number; streak: number; outerClaimed: number };
  getDeliveriesToNextDraft?(): number;
  getExpressDifficultyId?(): ExpressDifficultyId;
  getExpressPrecisionDeliveries?(): number;
  isEndlessOverdrive?(): boolean;
  canContinueEndless?(outcome: RunOutcome): boolean;
  buildSummaryModel(data: FlightPostcardData): ModeSummaryModel;
}

export interface ModeTitleBadge {
  text: string;
  tone: 'default' | 'gold' | 'jade';
}

export interface ModeSessionCreateOptions {
  dailySeed: string | null;
  aircraftId?: AircraftId;
  expressDifficultyId?: ExpressDifficultyId;
  raidConfig?: ExpeditionRaidConfig;
  expeditionStash?: import('../../types').ExpeditionStashState;
  courierConfig?: CourierLoadoutConfig;
  courierProfile?: CourierProfile;
  resolvedBuild?: ResolvedAircraftBuild;
  skywritingConfig?: SkywritingConfig;
}

/** Static mode plugin definition registered in `MODE_REGISTRY`. */
export interface GameModeDefinition {
  id: GameMode;
  titleZh: string;
  titleEn: string;
  descZh: string;
  accentColor: string;
  iconKind: 'zap' | 'gem' | 'package' | 'compass' | 'paintbrush';
  postcardLabel: string;
  rules: ModeRules;
  usesDailySeed?: boolean;
  formatTitleBadge(progress: PersistedProgress, dailySeed: string | null): ModeTitleBadge;
  createSession(opts: ModeSessionCreateOptions): ModeSession;
}
