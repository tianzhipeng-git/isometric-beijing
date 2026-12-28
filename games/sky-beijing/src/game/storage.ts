/**
 * Safe localStorage persistence for Sky Beijing high scores, Expedition Daily Medals,
 * per-aircraft Mastery Badges, 38-landmark Stamp Passport, 2 Hidden Enclaves, and audio settings.
 */

import {
  STARTER_AIRCRAFT_IDS,
  claimEnclaveDiscoveryReward,
  claimLandmarkDiscoveryReward,
  cloneEconomyState,
  createDefaultEconomyState,
  isAircraftUnlocked,
  migrateLegacyProgressToEconomy,
  sanitizeEconomyState,
} from '../balance';
import { AIRCRAFT_BY_ID, AIRCRAFT_ROSTER, ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { BEIJING_ENCLAVES, LANDMARKS } from '../data/landmarks';
import { SKIN_BY_ID } from '../data/skins';
import type {
  AircraftId,
  ConsumableLoadoutSlot,
  CourierLoadoutConfig,
  CourierRigId,
  CourierShiftSettlement,
  DailyMedal,
  ExpeditionWeaponId,
  GameMode,
  RaidDifficultyId,
  RunOutcome,
  SkinId,
  StuntId,
  TacticalGearId,
} from '../types';
import {
  applyCourierShiftSettlement,
  cloneCourierProfile,
  createDefaultCourierProfile,
  creditCourierFunds,
  sanitizeCourierProfile,
  updateCourierLoadoutInProfile,
  upgradeCourierRigInProfile,
} from './courierCareer';
import type { ExpeditionRunSettlement } from './expedition/cargoGrid';
import {
  applyRaidSettlement,
  canAffordRaid,
  cloneExpeditionStash,
  computeRaidCost,
  createDefaultExpeditionStash,
  creditJingchao,
  deductRaidCost,
  getMuseumProgress,
  sanitizeExpeditionStash,
  type RaidCostBreakdown,
} from './expeditionStash';
import type { DailyRecord, ModeRecord, PersistedAudioSettings, PersistedProgress } from './types';
import { mergePersistedProgress, scheduleCloudSaveImpl, syncProgressWithCloudImpl } from '../platform/cloudSync';
import type { PlatformAdapter } from '../platform/types';

export { canAffordRaid, computeRaidCost, getMuseumProgress, mergePersistedProgress };

export const STORAGE_KEY = 'sky_beijing_progress_v2';

const DEFAULT_AUDIO: PersistedAudioSettings = {
  masterVolume: 0.72,
  sfxVolume: 0.85,
  musicVolume: 0.42,
  muted: false,
};

const MEDAL_RANK: Record<DailyMedal, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  s_plus: 4,
};

let memoryFallback: PersistedProgress | null = null;

export function createDefaultProgress(): PersistedProgress {
  const economy = createDefaultEconomyState();
  return {
    bestScore: 0,
    bestCombo: 0,
    totalDeliveries: 0,
    totalDistanceKm: 0,
    totalRuns: 0,
    expressVictories: 0,
    dailyBests: {},
    dailyRecords: {},
    modeRecords: {},
    discoveredLandmarks: [],
    discoveredEnclaves: [],
    allAchievementsCelebrated: false,
    unlockedAircraft: [...economy.unlockedAircraft],
    masteredAircraft: [],
    selectedAircraft: economy.unlockedAircraft[0] ?? STARTER_AIRCRAFT_IDS[0],
    selectedSkins: {},
    unlockedStunts: [],
    economy,
    expeditionStash: createDefaultExpeditionStash(),
    courierProfile: createDefaultCourierProfile(),
    audio: { ...DEFAULT_AUDIO },
  };
}

export function getDailySeedString(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) return globalThis.localStorage;
  } catch { /* Restricted storage environment. */ }
  return null;
}

const clamp01 = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
const nonNegInt = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : fallback;
const isDailyMedal = (v: unknown): v is DailyMedal =>
  v === 'none' || v === 'bronze' || v === 'silver' || v === 'gold' || v === 's_plus';

function sanitizeProgress(raw: unknown): PersistedProgress {
  const base = createDefaultProgress();
  if (!raw || typeof raw !== 'object') return base;
  const obj = raw as Partial<PersistedProgress>;

  const validAircraft = new Set<AircraftId>(ALL_AIRCRAFT_IDS);
  const expeditionStash = sanitizeExpeditionStash(obj.expeditionStash);
  const courierProfile = sanitizeCourierProfile(obj.courierProfile);
  const totalRuns =
    typeof obj.totalRuns === 'number' && Number.isFinite(obj.totalRuns)
      ? Math.max(0, Math.round(obj.totalRuns))
      : 0;

  const discovered = Array.isArray(obj.discoveredLandmarks)
    ? Array.from(new Set(obj.discoveredLandmarks.filter((s): s is string => typeof s === 'string')))
    : [];

  const discoveredEnclaves = Array.isArray(obj.discoveredEnclaves)
    ? Array.from(new Set(obj.discoveredEnclaves.filter((s): s is string => typeof s === 'string')))
    : [];

  const economy =
    obj.economy && typeof obj.economy === 'object'
      ? sanitizeEconomyState(obj.economy)
      : migrateLegacyProgressToEconomy({
          totalRuns,
          discoveredLandmarks: discovered,
          discoveredEnclaves,
          museumItemIds: Object.keys(expeditionStash.museum),
        });

  const selected: AircraftId =
    obj.selectedAircraft &&
    validAircraft.has(obj.selectedAircraft) &&
    isAircraftUnlocked(economy, obj.selectedAircraft)
      ? obj.selectedAircraft
      : economy.unlockedAircraft[0] ?? AIRCRAFT_ROSTER[0].id;

  const unlockedSkinSet = new Set<SkinId>(economy.unlockedSkins);
  const selectedSkins: Record<AircraftId, SkinId> = {};
  if (obj.selectedSkins && typeof obj.selectedSkins === 'object') {
    for (const [craftId, skinId] of Object.entries(obj.selectedSkins)) {
      if (!validAircraft.has(craftId) || typeof skinId !== 'string') continue;
      const skin = SKIN_BY_ID[skinId];
      const craft = AIRCRAFT_BY_ID[craftId];
      const allowed = unlockedSkinSet.has(skinId) || craft?.defaultSkinId === skinId;
      if (skin && allowed && (skin.aircraftId === craftId || skin.aircraftId === 'universal')) {
        selectedSkins[craftId] = skinId;
      }
    }
  }

  const mastered = Array.isArray(obj.masteredAircraft)
    ? Array.from(new Set(obj.masteredAircraft.filter((id): id is AircraftId => validAircraft.has(id))))
    : [];

  const dailyBests: Record<string, number> = {};
  if (obj.dailyBests && typeof obj.dailyBests === 'object') {
    for (const [k, v] of Object.entries(obj.dailyBests)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        dailyBests[k] = Math.round(v);
      }
    }
  }

  const dailyRecords: Record<string, DailyRecord> = {};
  if (obj.dailyRecords && typeof obj.dailyRecords === 'object') {
    for (const [k, rec] of Object.entries(obj.dailyRecords)) {
      if (!rec || typeof rec !== 'object') continue;
      const r = rec as Partial<DailyRecord>;
      dailyRecords[k] = {
        bestScore: nonNegInt(r.bestScore), bestMedal: isDailyMedal(r.bestMedal) ? r.bestMedal : 'none',
        completed: Boolean(r.completed), bestObjectives: Math.min(3, nonNegInt(r.bestObjectives)),
      };
    }
  }

  const modeRecords: Record<string, ModeRecord> = {};
  if (obj.modeRecords && typeof obj.modeRecords === 'object') {
    for (const [k, rec] of Object.entries(obj.modeRecords)) {
      if (!rec || typeof rec !== 'object') continue;
      const r = rec as Partial<ModeRecord>;
      modeRecords[k] = {
        runs: nonNegInt(r.runs), bestScore: nonNegInt(r.bestScore), wins: nonNegInt(r.wins),
        ...(r.custom && typeof r.custom === 'object' ? { custom: { ...r.custom } } : {}),
      };
    }
  }

  const stunts = Array.isArray(obj.unlockedStunts)
    ? Array.from(new Set(obj.unlockedStunts.filter((s): s is StuntId => typeof s === 'string')))
    : [];
  const audioRaw = (obj.audio ?? {}) as Partial<PersistedAudioSettings>;

  return {
    bestScore: nonNegInt(obj.bestScore),
    bestCombo: nonNegInt(obj.bestCombo),
    totalDeliveries: nonNegInt(obj.totalDeliveries),
    totalDistanceKm: typeof obj.totalDistanceKm === 'number' && Number.isFinite(obj.totalDistanceKm) ? Math.max(0, obj.totalDistanceKm) : 0,
    totalRuns,
    expressVictories: nonNegInt(obj.expressVictories),
    dailyBests, dailyRecords, modeRecords,
    discoveredLandmarks: discovered, discoveredEnclaves,
    allAchievementsCelebrated: Boolean(obj.allAchievementsCelebrated),
    unlockedAircraft: [...economy.unlockedAircraft], masteredAircraft: mastered,
    selectedAircraft: selected, selectedSkins, unlockedStunts: stunts,
    economy, expeditionStash, courierProfile,
    audio: {
      masterVolume: clamp01(audioRaw.masterVolume, DEFAULT_AUDIO.masterVolume),
      sfxVolume: clamp01(audioRaw.sfxVolume, DEFAULT_AUDIO.sfxVolume),
      musicVolume: clamp01(audioRaw.musicVolume, DEFAULT_AUDIO.musicVolume),
      muted: typeof audioRaw.muted === 'boolean' ? audioRaw.muted : DEFAULT_AUDIO.muted,
    },
  };
}

export function loadProgress(): PersistedProgress {
  const storage = getStorage();
  if (storage) {
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = sanitizeProgress(JSON.parse(raw));
        memoryFallback = parsed;
        return cloneProgress(parsed);
      }
    } catch {
      // Corrupt or unreadable storage; fall back cleanly.
    }
  }
  if (!memoryFallback) {
    memoryFallback = createDefaultProgress();
  }
  return cloneProgress(memoryFallback);
}

export function saveProgress(progress: PersistedProgress): void {
  const clean = sanitizeProgress(progress);
  memoryFallback = clean;
  const storage = getStorage();
  if (storage) { try { storage.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch { /* ignore quota */ } }
}

/** Removes persisted player progress from localStorage and returns a fresh default state. */
export function clearProgressStorage(): PersistedProgress {
  const fresh = createDefaultProgress();
  memoryFallback = fresh;
  const storage = getStorage();
  if (storage) { try { storage.removeItem(STORAGE_KEY); } catch { /* ignore */ } }
  return cloneProgress(fresh);
}

export function cloneProgress(progress: PersistedProgress): PersistedProgress {
  const dailyRecords: Record<string, DailyRecord> = {};
  for (const [k, v] of Object.entries(progress.dailyRecords)) {
    dailyRecords[k] = { ...v };
  }
  const modeRecords: Record<string, ModeRecord> = {};
  for (const [k, v] of Object.entries(progress.modeRecords ?? {})) {
    modeRecords[k] = { ...v, ...(v.custom ? { custom: { ...v.custom } } : {}) };
  }
  const economy = cloneEconomyState(progress.economy ?? createDefaultEconomyState());
  return {
    ...progress,
    dailyBests: { ...progress.dailyBests },
    dailyRecords,
    modeRecords,
    discoveredLandmarks: [...progress.discoveredLandmarks],
    discoveredEnclaves: [...progress.discoveredEnclaves],
    unlockedAircraft: [...economy.unlockedAircraft],
    masteredAircraft: [...progress.masteredAircraft],
    selectedSkins: { ...progress.selectedSkins },
    unlockedStunts: [...progress.unlockedStunts],
    economy,
    expeditionStash: cloneExpeditionStash(progress.expeditionStash),
    courierProfile: cloneCourierProfile(progress.courierProfile),
    audio: { ...progress.audio },
  };
}

export interface RunRecordInput {
  mode?: GameMode;
  isWin?: boolean;
  aircraftId: AircraftId;
  outcome: RunOutcome;
  score: number;
  maxCombo: number;
  deliveries: number;
  distanceKm: number;
  dailySeed: string | null;
  dailyMedal: DailyMedal;
  dailyObjectivesCompleted: number;
  stampsEarned: readonly string[];
  enclavesFound?: readonly string[];
  stuntsPerformed: readonly StuntId[];
  modeCustom?: Record<string, unknown>;
  expeditionSettlement?: ExpeditionRunSettlement | null;
  courierSettlement?: CourierShiftSettlement | null;
}

export interface RunRecordResult {
  progress: PersistedProgress;
  isNewBestScore: boolean;
  newStamps: string[];
  newEnclaves: string[];
  newlyUnlockedMuseumItemIds: string[];
  newlyMasteredAircraft: AircraftId[];
}

function evaluateRunMastery(progress: PersistedProgress, run: RunRecordInput): AircraftId[] {
  if (progress.masteredAircraft.includes(run.aircraftId)) return [];
  const craft = AIRCRAFT_BY_ID[run.aircraftId];
  if (!craft) return [];
  const { metric, target } = craft.mastery;
  let met = false;
  if (metric === 'max_combo') met = run.maxCombo >= target;
  else if (metric === 'best_score') met = run.score >= target;
  else if (metric === 'express_victory') met = run.outcome === 'express_victory';
  else if (metric === 'expedition_gold') {
    met =
      (run.outcome === 'expedition_complete' || run.dailySeed !== null) &&
      MEDAL_RANK[run.dailyMedal] >= MEDAL_RANK.gold;
  }
  if (!met) return [];
  progress.masteredAircraft.push(run.aircraftId);
  return [run.aircraftId];
}

export function recordRunCompletion(
  current: PersistedProgress,
  run: RunRecordInput
): RunRecordResult {
  const next = cloneProgress(current);
  const roundedScore = Math.max(0, Math.round(run.score));
  const isNewBestScore = roundedScore > next.bestScore && roundedScore > 0;

  if (roundedScore > next.bestScore) next.bestScore = roundedScore;
  if (run.maxCombo > next.bestCombo) next.bestCombo = run.maxCombo;
  next.totalDeliveries += Math.max(0, Math.round(run.deliveries));
  next.totalDistanceKm = Math.round((next.totalDistanceKm + Math.max(0, run.distanceKm)) * 10) / 10;
  next.totalRuns += 1;
  if (run.outcome === 'express_victory') {
    next.expressVictories += 1;
  }

  const modeKey =
    run.mode ??
    (run.dailySeed !== null || run.outcome === 'expedition_complete'
      ? 'expedition'
      : run.outcome === 'skywriting_complete'
        ? 'skywriting'
        : run.outcome === 'free_flight_complete'
          ? 'free-flight'
          : 'express');
  const prevModeRec = next.modeRecords[modeKey] ?? { runs: 0, bestScore: 0, wins: 0 };
  const won =
    run.isWin ??
    (run.outcome === 'express_victory' ||
      run.outcome === 'expedition_complete' ||
      run.outcome === 'courier_shift_complete' ||
      run.outcome === 'free_flight_complete' ||
      run.outcome === 'skywriting_complete');
  next.modeRecords[modeKey] = {
    runs: prevModeRec.runs + 1,
    bestScore: Math.max(prevModeRec.bestScore, roundedScore),
    wins: prevModeRec.wins + (won ? 1 : 0),
    ...(run.modeCustom ? { custom: { ...prevModeRec.custom, ...run.modeCustom } } : prevModeRec.custom ? { custom: { ...prevModeRec.custom } } : {}),
  };

  if (run.dailySeed) {
    const prevScore = next.dailyBests[run.dailySeed] ?? 0;
    if (roundedScore > prevScore) {
      next.dailyBests[run.dailySeed] = roundedScore;
    }
    const prevRec = next.dailyRecords[run.dailySeed] ?? {
      bestScore: 0,
      bestMedal: 'none' as DailyMedal,
      completed: false,
      bestObjectives: 0,
    };
    next.dailyRecords[run.dailySeed] = {
      bestScore: Math.max(prevRec.bestScore, roundedScore),
      bestMedal:
        MEDAL_RANK[run.dailyMedal] > MEDAL_RANK[prevRec.bestMedal]
          ? run.dailyMedal
          : prevRec.bestMedal,
      completed: prevRec.completed || run.outcome === 'expedition_complete',
      bestObjectives: Math.max(prevRec.bestObjectives, run.dailyObjectivesCompleted),
    };
  }

  const prevStamps = new Set(next.discoveredLandmarks);
  const newStamps: string[] = [];
  for (const id of run.stampsEarned) {
    if (!prevStamps.has(id)) {
      prevStamps.add(id);
      newStamps.push(id);
    }
  }
  next.discoveredLandmarks = Array.from(prevStamps);

  const prevEnclaves = new Set(next.discoveredEnclaves);
  const newEnclaves: string[] = [];
  for (const id of run.enclavesFound ?? []) {
    if (!prevEnclaves.has(id)) {
      prevEnclaves.add(id);
      newEnclaves.push(id);
    }
  }
  next.discoveredEnclaves = Array.from(prevEnclaves);

  const stuntSet = new Set(next.unlockedStunts);
  for (const s of run.stuntsPerformed) stuntSet.add(s);
  next.unlockedStunts = Array.from(stuntSet);

  let newlyUnlockedMuseumItemIds: string[] = [];
  if (run.expeditionSettlement) {
    const raidApplied = applyRaidSettlement(
      next.expeditionStash,
      run.expeditionSettlement,
      undefined,
      run.expeditionSettlement.contractProgressUpdates,
      run.expeditionSettlement.consumedKeycards
    );
    next.expeditionStash = raidApplied.stash;
    newlyUnlockedMuseumItemIds = raidApplied.newlyUnlockedItemIds;
  }

  if (run.courierSettlement) {
    next.courierProfile = applyCourierShiftSettlement(
      next.courierProfile,
      run.courierSettlement
    ).profile;
  }

  const newlyMasteredAircraft = evaluateRunMastery(next, run);
  saveProgress(next);

  return {
    progress: next,
    isNewBestScore,
    newStamps,
    newEnclaves,
    newlyUnlockedMuseumItemIds,
    newlyMasteredAircraft,
  };
}

/** Discovers a landmark immediately (persisting stamp & one-time 航券 discovery reward). */
export function recordStampDiscovery(
  current: PersistedProgress,
  landmarkId: string
): { progress: PersistedProgress; isNew: boolean; skyCoinsGained: number } {
  const alreadyStamped = current.discoveredLandmarks.includes(landmarkId);
  const claim = claimLandmarkDiscoveryReward(current.economy, landmarkId);
  if (alreadyStamped && !claim.ok) {
    return { progress: current, isNew: false, skyCoinsGained: 0 };
  }
  const next = cloneProgress(current);
  if (!alreadyStamped) next.discoveredLandmarks.push(landmarkId);
  if (claim.ok) next.economy = claim.state;
  saveProgress(next);
  return { progress: next, isNew: !alreadyStamped, skyCoinsGained: claim.gained };
}

/** Persists a hidden Beijing Enclave discovery immediately (with one-time 航券 discovery reward). */
export function recordEnclaveDiscovery(
  current: PersistedProgress,
  enclaveId: string
): { progress: PersistedProgress; isNew: boolean; skyCoinsGained: number } {
  const alreadyFound = current.discoveredEnclaves.includes(enclaveId);
  const claim = claimEnclaveDiscoveryReward(current.economy, enclaveId);
  if (alreadyFound && !claim.ok) {
    return { progress: current, isNew: false, skyCoinsGained: 0 };
  }
  const next = cloneProgress(current);
  if (!alreadyFound) next.discoveredEnclaves.push(enclaveId);
  if (claim.ok) next.economy = claim.state;
  saveProgress(next);
  return { progress: next, isNew: !alreadyFound, skyCoinsGained: claim.gained };
}

/** Deducts Mode 2 pre-run entry & tactical loadout cost and persists immediately. */
export function deductAndSaveRaidCost(
  current: PersistedProgress,
  difficultyId: RaidDifficultyId,
  gearIds: readonly TacticalGearId[] = [],
  weaponId: ExpeditionWeaponId = 'pulse_cannon',
  consumables: readonly ConsumableLoadoutSlot[] = [],
  keycardIds: readonly string[] = []
): { ok: boolean; progress: PersistedProgress; cost: RaidCostBreakdown } {
  const res = deductRaidCost(current.expeditionStash, difficultyId, gearIds, weaponId, consumables, keycardIds);
  if (!res.ok) return { ok: false, progress: current, cost: res.cost };
  const next = cloneProgress(current);
  next.expeditionStash = res.stash;
  saveProgress(next);
  return { ok: true, progress: next, cost: res.cost };
}

/** Credits (or debits) 京钞 in persistent Mode 2 stash and saves immediately. */
export function addAndSaveJingchao(
  current: PersistedProgress,
  amount: number
): PersistedProgress {
  const next = cloneProgress(current);
  next.expeditionStash = creditJingchao(next.expeditionStash, amount);
  saveProgress(next);
  return next;
}

/** Upgrades a persistent Mode 4 Courier rig and persists immediately. */
export function upgradeAndSaveCourierRig(
  current: PersistedProgress,
  rigId: CourierRigId
): { ok: boolean; progress: PersistedProgress } {
  const res = upgradeCourierRigInProfile(current.courierProfile, rigId);
  if (!res.ok) return { ok: false, progress: current };
  const next = cloneProgress(current);
  next.courierProfile = res.profile;
  saveProgress(next);
  return { ok: true, progress: next };
}

/** Updates and persists Mode 4 pre-shift loadout configuration. */
export function saveCourierLoadout(
  current: PersistedProgress,
  config: CourierLoadoutConfig
): PersistedProgress {
  const next = cloneProgress(current);
  next.courierProfile = updateCourierLoadoutInProfile(next.courierProfile, config);
  saveProgress(next);
  return next;
}

/** Credits courier funds in persistent Mode 4 profile and saves immediately. */
export function addAndSaveCourierFunds(
  current: PersistedProgress,
  amount: number
): PersistedProgress {
  const next = cloneProgress(current);
  next.courierProfile = creditCourierFunds(next.courierProfile, amount);
  saveProgress(next);
  return next;
}

/** Returns true when every aircraft mastery, landmark, and hidden enclave is unlocked. */
export function hasCompletedAllAchievements(
  progress: Pick<PersistedProgress, 'discoveredLandmarks' | 'discoveredEnclaves' | 'masteredAircraft'>
): boolean {
  const landmarks = new Set(progress.discoveredLandmarks);
  const enclaves = new Set(progress.discoveredEnclaves);
  const mastered = new Set(progress.masteredAircraft);
  return (
    AIRCRAFT_ROSTER.every((craft) => mastered.has(craft.id)) &&
    LANDMARKS.every((lm) => landmarks.has(lm.id)) &&
    BEIJING_ENCLAVES.every((enc) => enclaves.has(enc.id))
  );
}

export function syncProgressWithCloud(platform: PlatformAdapter): Promise<PersistedProgress> {
  return syncProgressWithCloudImpl(platform, {
    load: loadProgress,
    save: saveProgress,
    parse: (raw) => sanitizeProgress(JSON.parse(raw)),
  });
}

export function scheduleCloudSave(platform: PlatformAdapter, progress: PersistedProgress, delayMs?: number): void {
  scheduleCloudSaveImpl(platform, sanitizeProgress(progress), delayMs);
}
