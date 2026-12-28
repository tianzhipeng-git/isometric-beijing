/**
 * Runtime game state, HUD snapshot, persistence, postcard, and GameController API contracts.
 * Shared between `src/game/*`, `src/game/sceneRenderer.ts`, and `src/ui/*`.
 */

import type {
  ActiveConsumableSlot,
  ActiveContract,
  ActiveContractProgress,
  ActiveCrate,
  ActiveExtractionPoint,
  ActiveInteractable,
  ActiveSkillState,
  ActiveWorldEvent,
  ActTransitionBanner,
  AiRivalState,
  AircraftCompositeLevel,
  AircraftId,
  AircraftRank,
  AltitudeTier,
  CargoContainerKind,
  CombatProjectile,
  CombatTelegraph,
  ContractCondition,
  ContractTier,
  CourierHudState,
  CourierLoadoutConfig,
  CourierProfile,
  CourierRigId,
  CourierShiftSettlement,
  DailyMedal,
  DailyObjective,
  DroppedLootBag,
  EconomySettlementBreakdown,
  EconomyState,
  EconomyTransactionResult,
  EnclaveDiscovery,
  ExchangeTransactionResult,
  ExpeditionBeacon,
  ExpeditionCombatHudState,
  ExpeditionCombatStats,
  ExpeditionDistrictId,
  ExpeditionStashState,
  ExpeditionVaultTier,
  ExpeditionWorldTelemetry,
  ExpressDifficultyId,
  FlareDecoy,
  FlightModelId,
  FlightPostcardData,
  GameMode,
  HideoutFacilityId,
  LootRarity,
  LootScanState,
  PaintStroke,
  RaidDifficultyId,
  RaidHeatState,
  RunOutcome,
  RunStageInfo,
  SearchlightSweepState,
  SkinId,
  SkyPaintState,
  SkywritingConfig,
  SkywritingHudState,
  SkywritingPostcardAspect,
  SkywritingVideoArtifact,
  StuntId,
  TacticalGearId,
  UnlockedAltitudeRange,
  UpgradeDef,
  UpgradeTrackId,
  WeatherState,
  WorldCoord,
} from '../types';
import type { CargoSummary, ExpeditionRunSettlement } from './expedition/cargoGrid';
import type { ExtractionBlockReason } from './expedition/extractionSystem';
import type { DevBackdoorActions } from './devBackdoor';
import type { ExpeditionRaidConfig, ModeAction, ModeRules, ModeSummaryModel } from './modes/types';

export type GameStatus =
  | 'title'
  | 'playing'
  | 'paused'
  | 'upgrade_draft'
  | 'summary';

export interface VirtualFlightInput {
  /** Analog steering in [-1, 1] (-1 = left, +1 = right). */
  steer: number;
  /** Hold true to fire Wind Boost. */
  boost: boolean;
  /** Continuous vertical climb/dive axis in [-1, 1] (-1 = dive, +1 = climb). */
  climbAxis?: number;
  /** Step/nudge altitude up (edge-triggered). */
  climbPressed?: boolean;
  /** Step/nudge altitude down (edge-triggered). */
  divePressed?: boolean;
  /** Trigger High/Stratosphere -> Low Power Dive (edge-triggered, F / C / HUD). */
  powerDivePressed?: boolean;
  /** Trigger aircraft signature Active Skill (edge-triggered). */
  skillPressed?: boolean;
  /** Optional direct altitude band glide target. */
  targetTier?: AltitudeTier | null;
  /** Optional continuous altitude glide target (0.04..1.35). */
  targetAltitude01?: number | null;
}

export interface ContractHudItem extends ActiveContract {
  landmarkNameZh: string;
  landmarkNameEn: string;
  district: string;
  sealGlyph: string;
  distanceKm: number;
  bearingRad: number;
  isPrimary: boolean;
}

export interface CompassTarget {
  contractId: string;
  landmarkId: string;
  nameZh: string;
  nameEn: string;
  tier: ContractTier;
  condition: ContractCondition;
  distanceKm: number;
  bearingRad: number;
  /** Screen-space X in CSS px (clamped near viewport edge when off-screen). */
  screenX: number;
  /** Screen-space Y in CSS px (clamped near viewport edge when off-screen). */
  screenY: number;
  /** True when the landmark is currently inside the visible screen area. */
  onScreen: boolean;
  isPrimary: boolean;
}

export type RadarBlipKind =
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
  | 'ai_rival'
  | 'ai_hunter'
  | 'dropped_loot'
  | 'enclave_hint'
  | 'enclave_found'
  | 'courier_pickup'
  | 'courier_dropoff'
  | 'courier_depot'
  | 'landmark'
  | 'water'
  | 'thermal'
  | 'storm'
  | 'lightning'
  | 'slalom';

export interface RadarBlip {
  id: string;
  kind: RadarBlipKind;
  coord: WorldCoord;
  label?: string;
  discovered?: boolean;
  tier?: ContractTier;
  vaultTier?: ExpeditionVaultTier;
  color?: string;
}

export type HudBannerKind =
  | 'stunt'
  | 'stamp'
  | 'delivery'
  | 'vault'
  | 'enclave'
  | 'act_transition'
  | 'altitude_breakthrough'
  | 'craft_swap'
  | 'phase'
  | 'shield'
  | 'skill'
  | 'stage_clear'
  | 'objective'
  | 'warning'
  | 'fever'
  | 'rank_up';

export interface HudBanner {
  id: number;
  kind: HudBannerKind;
  titleZh: string;
  titleEn: string;
  subtitleZh: string;
  subtitleEn: string;
  accentColor: string;
  sealGlyph?: string;
  remainingSec: number;
}

export interface CollectedUpgradeItem {
  id: string;
  stacks: number;
}

export interface DailyRecord {
  bestScore: number;
  bestMedal: DailyMedal;
  completed: boolean;
  bestObjectives: number;
}

export interface ModeRecord {
  runs: number;
  bestScore: number;
  wins: number;
  custom?: Record<string, unknown>;
}

export interface ExpeditionRevealFeedback {
  itemId: string;
  nameZh: string;
  rarity: LootRarity;
  value: number;
  container: CargoContainerKind | 'swap' | 'full';
  revealedAtSec: number;
}

export interface ExpeditionActiveExtractionHud {
  pointId: string;
  nameZh: string;
  progress01: number;
  remainingSec: number;
  isHovering: boolean;
  blockedReason: ExtractionBlockReason | null;
}

export interface ExpeditionHudState {
  difficultyId: RaidDifficultyId;
  difficultyNameZh: string;
  equippedGear: TacticalGearId[];
  entryCost: number;
  gearCost: number;
  cargo: CargoSummary;
  drawerOpen: boolean;
  scanState: LootScanState;
  lastRevealed: ExpeditionRevealFeedback | null;
  bountyActive: boolean;
  bountyDelayRemaining: number;
  chasingHunterCount: number;
  activeExtraction: ExpeditionActiveExtractionHud | null;
  crates: readonly ActiveCrate[];
  droppedBags: readonly DroppedLootBag[];
  extractionPoints: readonly ActiveExtractionPoint[];
  rivals: readonly AiRivalState[];
  redSignalCrateIds: string[];
  rivalsDowned: number;
  cratesOpened: number;
  enclaveVaultsSpawned: number;
  settlement: ExpeditionRunSettlement | null;
  // World & District State (world-lead)
  currentDistrictId?: ExpeditionDistrictId;
  districtNameZh?: string;
  districtTraitZh?: string;
  districtAccentColor?: string;
  heat?: RaidHeatState;
  activeEvent?: ActiveWorldEvent | null;
  interactables?: readonly ActiveInteractable[];
  searchlights?: readonly SearchlightSweepState[];
  relayRevealRemainingSec?: number;
  worldTelemetry?: ExpeditionWorldTelemetry;
  // Combat State (combat-lead)
  combat?: ExpeditionCombatHudState;
  projectiles?: readonly CombatProjectile[];
  telegraphs?: readonly CombatTelegraph[];
  flares?: readonly FlareDecoy[];
  combatStats?: ExpeditionCombatStats;
  // Meta State (meta-lead)
  consumables?: readonly ActiveConsumableSlot[];
  keycards?: Record<string, number>;
  activeContracts?: readonly ActiveContractProgress[];
  hotDemandItemIds?: readonly string[];
}

export interface PostcardSummary {
  data: FlightPostcardData;
  summary: ModeSummaryModel;
  isNewBestScore: boolean;
  newStamps: string[];
  newlyMasteredAircraft: AircraftId[];
  /** Data URL of the rendered 1200x675 Beijing Pixel Flight Postcard PNG. */
  imageDataUrl: string | null;
  /** Optional 1080x1920 vertical mobile wallpaper / cover PNG (Skywriting mode). */
  portraitImageDataUrl?: string | null;
  /** Optional recorded timelapse video artifact (Skywriting mode). */
  video?: SkywritingVideoArtifact | null;
  /** Mode 2 extraction settlement breakdown (present only for Mode 2 runs). */
  expeditionSettlement?: ExpeditionRunSettlement | null;
  /** Mode 4 courier shift settlement breakdown (present only for Mode 4 runs). */
  courierSettlement?: CourierShiftSettlement | null;
  /** Unified outer 航券 settlement breakdown for this run. */
  economySettlement?: EconomySettlementBreakdown | null;
}

export interface PersistedAudioSettings {
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  muted: boolean;
}

export interface PersistedProgress {
  bestScore: number;
  bestCombo: number;
  totalDeliveries: number;
  totalDistanceKm: number;
  totalRuns: number;
  expressVictories: number;
  /** Best score per daily YYYY-MM-DD Expedition seed. */
  dailyBests: Record<string, number>;
  /** Full Daily Expedition completion & medal records per YYYY-MM-DD seed. */
  dailyRecords: Record<string, DailyRecord>;
  /** Generic per-mode completion stats keyed by GameMode ID. */
  modeRecords: Record<string, ModeRecord>;
  /** Discovered landmark IDs (Beijing Stamp Passport). */
  discoveredLandmarks: string[];
  /** Discovered Beijing Enclave Easter Egg IDs. */
  discoveredEnclaves: string[];
  /** Whether the one-time full-achievement completion celebration has been shown. */
  allAchievementsCelebrated?: boolean;
  /** Unlocked aircraft IDs (mirrored from `economy.unlockedAircraft`). */
  unlockedAircraft: AircraftId[];
  /** Aircraft IDs whose Mastery Medal has been earned. */
  masteredAircraft: AircraftId[];
  /** Last selected unlocked aircraft ID. */
  selectedAircraft: AircraftId;
  /** Selected cosmetic/VFX skin ID per aircraft ID. */
  selectedSkins: Record<AircraftId, SkinId>;
  /** Completed stunt IDs across all runs. */
  unlockedStunts: StuntId[];
  /** Unified outer economy state: 航券 balance, unlocks, 3-track upgrades, Express difficulty. */
  economy: EconomyState;
  /** Mode 2 persistent 京钞 currency & 32-item Beijing Museum Vault stash. */
  expeditionStash: ExpeditionStashState;
  /** Mode 4 persistent Courier career balance, star rating, unlocked shifts & rig upgrades. */
  courierProfile: CourierProfile;
  audio: PersistedAudioSettings;
}

export interface FlightMechanicHud {
  labelZh: string;
  value01: number;
  stage: number;
  maxStages: number;
  color: string;
  hintZh: string;
  active: boolean;
}

export interface HudSnapshot {
  status: GameStatus;
  mode: GameMode;
  rules: ModeRules;
  outcome: RunOutcome;
  aircraftId: AircraftId;
  /** Explicit alias for currently piloted aircraft (kept in sync on Free-Flight hot-swap). */
  activeAircraftId: AircraftId;
  /** Currently equipped skin ID for the active aircraft. */
  skinId: SkinId;
  /** Composite meta upgrade level (1..5) of the currently piloted aircraft. */
  aircraftCompositeLevel: AircraftCompositeLevel;
  /** True in Free Flight when trial-flying an aircraft not yet unlocked. */
  isTrialAircraft: boolean;
  /** Active/selected Express 3-tier difficulty ID. */
  expressDifficultyId: ExpressDifficultyId;
  /** Active aircraft flight physics model. */
  flightModel: FlightModelId;
  /** Contextual mechanic gauge shown only for the 4 special flight models. */
  mechanicHud?: FlightMechanicHud;
  dailySeed: string | null;

  // Stage arc, Act transition & Expedition/Daily objectives
  stage: RunStageInfo;
  actTransitionBanner: ActTransitionBanner | null;
  dailyObjectives: DailyObjective[];
  dailyMedal: DailyMedal;
  expeditionBeacons: ExpeditionBeacon[];
  /** Mode 2 Extraction HUD state (`null` in Mode 1 Express, Mode 3 Free Flight, Mode 4 Courier). */
  expedition: ExpeditionHudState | null;
  /** Mode 4 Courier HUD & world projection (`null` outside Mode 4). */
  courier: CourierHudState | null;
  /** Mode 5 Skywriting Studio HUD projection (`null` outside Mode 5). */
  skywriting: SkywritingHudState | null;
  vaultsClaimed: number;
  vaultStreak: number;
  enclavesFound: EnclaveDiscovery[];
  canContinueEndless: boolean;

  // Scoring, rank, fever & progression
  score: number;
  combo: number;
  maxCombo: number;
  maxComboCap: number;
  comboTimer: number;
  comboTimerMax: number;
  feverActive: boolean;
  feverThreshold: number;
  feverProgress01: number;
  aircraftRank: AircraftRank;
  nextRankUpgradesNeeded: number;
  deliveries: number;
  deliveriesToNextDraft: number;
  distanceKm: number;
  durationSec: number;
  /** Remaining Sky Clock seconds (`null` in Free Flight). */
  clockSec: number | null;
  clockUrgent: boolean;

  // Aircraft flight telemetry, kinematics, altitude breakthrough, hull & Active Skill
  playerCoord: WorldCoord;
  heading: number;
  bank: number;
  /** Signed smooth bank angle in [-1, 1] (-1 = hard left roll, +1 = hard right roll). */
  bankAngle: number;
  /** Signed pitch angle in [-1, 1] (+1 = steep climb nose-up, -1 = steep Power Dive nose-down). */
  pitchAngle: number;
  /** Normalized altitude rate of change (normAlt / sec). */
  altVelocity: number;
  /** 0..1 decaying pulse emitted on altitude tier transition or Power Dive. */
  altTransitionPulse: number;
  speedKmh: number;
  speed01: number;
  machFactor: number;
  gForce: number;
  altitudeTier: AltitudeTier;
  altitude01: number;
  /** Continuous Beijing airspace altitude in meters (35m..12000m). */
  altitudeMeters: number;
  /** Lowest unlocked continuous normAlt (0.04 with ultra_low, else 0.15). */
  minAltitude01: number;
  /** Highest unlocked continuous normAlt (1.35 with stratosphere, else 0.92). */
  maxAltitude01: number;
  canUltraLow: boolean;
  canStratosphere: boolean;
  unlockedAltitudeRange: UnlockedAltitudeRange;
  /** True when at `high` or `stratosphere` and Power Dive cooldown is 0. */
  canPowerDive: boolean;
  /** Seconds remaining until Power Dive (`F`) can fire again. */
  powerDiveCooldown: number;
  diveReady: boolean;
  diveSurgeTimer: number;
  boost: number;
  boostMax: number;
  boosting: boolean;
  /** True while Free Flight airbrake hover-stop is engaged. */
  airbrakeActive: boolean;
  skimmingWater: boolean;
  inThermal: boolean;
  inWindCorridor: boolean;
  corridorNameZh: string | null;
  hull: number;
  maxHull: number;
  invulnTimer: number;
  shields: number;
  maxShields: number;
  skill: ActiveSkillState;

  // Free-Flight Sky-Canvas Painting
  paintState: SkyPaintState;

  // Hazards, weather & navigation
  weather: WeatherState;
  activeTelegraphsCount: number;
  lightningWarningActive: boolean;
  crosswindWarningActive: boolean;
  currentDistrict: string;
  nearestLandmarkId: string | null;
  nearestLandmarkNameZh: string | null;
  nearestLandmarkNameEn: string | null;
  activeContracts: ContractHudItem[];
  primaryContract: ContractHudItem | null;
  compassTargets: CompassTarget[];
  radarBlips: RadarBlip[];

  // Roguelite build & events
  collectedUpgrades: CollectedUpgradeItem[];
  draftChoices: UpgradeDef[];
  activeBanner: HudBanner | null;
  stuntsThisRun: StuntId[];
  stampsThisRun: string[];

  // Controls, summary & persistence
  mapOverviewReady: boolean;
  pointerSteerEnabled: boolean;
  postcard: PostcardSummary | null;
  progress: PersistedProgress;
}

export interface GameControllerOptions {
  /** Initial snapshot callback (additional listeners can use `subscribe`). */
  onSnapshot?: (snapshot: HudSnapshot) => void;
  /** Override daily date string (`YYYY-MM-DD`) for testing. */
  dailyDateOverride?: string;
}

export interface GameControllerApi {
  // Lifecycle
  start(): void;
  destroy(): void;
  subscribe(listener: (snapshot: HudSnapshot) => void): () => void;
  getSnapshot(): HudSnapshot;
  getProgress(): PersistedProgress;

  // Run control
  setStartCoord(coord: WorldCoord | null): void;
  startRun(
    mode: GameMode,
    aircraftId?: AircraftId,
    raidConfig?: ExpeditionRaidConfig,
    courierConfig?: CourierLoadoutConfig,
    expressDifficultyId?: ExpressDifficultyId,
    skywritingConfig?: SkywritingConfig
  ): void;
  upgradeCourierRig(rigId: CourierRigId): boolean;
  setCourierLoadout(config: CourierLoadoutConfig): void;
  // Expedition Meta Progression (Hideout / Contracts / Black Market)
  upgradeHideoutFacility?(facilityId: HideoutFacilityId): boolean;
  toggleExpeditionContract?(contractId: string): boolean;
  claimExpeditionContract?(contractId: string): boolean;
  buyBlackMarketOffer?(offerId: string): boolean;
  refreshBlackMarket?(): boolean;
  // Unified Economy & Progression
  purchaseAircraft(aircraftId: AircraftId): EconomyTransactionResult;
  upgradeAircraftTrack(aircraftId: AircraftId, track: UpgradeTrackId): EconomyTransactionResult;
  purchaseSkin(skinId: SkinId): EconomyTransactionResult;
  exchangeJingchaoToSkyCoins(amount?: number): ExchangeTransactionResult;
  exchangeCourierFundsToSkyCoins(amount?: number): ExchangeTransactionResult;
  setExpressDifficulty(difficultyId: ExpressDifficultyId): void;
  restartRun(): void;
  finishRunEarly(): void;
  pause(): void;
  resume(): void;
  togglePause(): void;
  returnToTitle(): void;

  // Active Skill, Power Dive & Roguelite draft
  triggerSkill(): boolean;
  triggerPowerDive(): boolean;
  pickUpgrade(upgradeId: string): void;
  pickUpgradeByIndex(index: number): void;

  // Hangar, Mode Plugin Actions & Settings
  selectAircraft(aircraftId: AircraftId): void;
  selectSkin(aircraftId: AircraftId, skinId: SkinId): void;
  cycleSkin(aircraftId?: AircraftId, delta?: number): SkinId | null;
  dispatchModeAction(action: ModeAction): boolean;
  getPaintStrokes(): readonly PaintStroke[];
  setPointerSteer(enabled: boolean): void;
  setVirtualInput(input: Partial<VirtualFlightInput>): void;
  setAudioSettings(partial: Partial<PersistedAudioSettings>): void;
  toggleMute(): boolean;
  unlockAudio(): void;
  markAllAchievementsCelebrated(): void;

  // Postcard export
  generatePostcardDataUrl(aspect?: SkywritingPostcardAspect): string | null;
  downloadPostcard(filename?: string, aspect?: SkywritingPostcardAspect): void;
  getDevBackdoor(): DevBackdoorActions;
}
