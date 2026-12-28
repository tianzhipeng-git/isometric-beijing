import type {
  AircraftId,
  AircraftUpgradeState,
  CourierProfile,
  CourierRigId,
  CourierShiftId,
  DailyMedal,
  EconomyState,
  ExpeditionStashState,
  HideoutFacilityId,
  MuseumEntry,
  UpgradeTrackId,
} from '../types';
import type { DailyRecord, ModeRecord, PersistedProgress } from '../game/types';
import type { PlatformAdapter } from './types';

const MEDAL_RANK: Record<DailyMedal, number> = {
  none: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  s_plus: 4,
};

function unionStrings<T extends string>(a: readonly T[], b: readonly T[]): T[] {
  return Array.from(new Set<T>([...a, ...b]));
}

function mergeNumberMap<K extends string>(
  a: Record<K, number>,
  b: Record<K, number>
): Record<K, number> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b) as Array<[K, number]>) {
    out[k] = Math.max(out[k] ?? 0, v);
  }
  return out;
}

function mergeDailyRecords(
  a: Record<string, DailyRecord>,
  b: Record<string, DailyRecord>
): Record<string, DailyRecord> {
  const out: Record<string, DailyRecord> = {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const la = a[k];
    const rb = b[k];
    if (!la) {
      out[k] = { ...rb };
    } else if (!rb) {
      out[k] = { ...la };
    } else {
      out[k] = {
        bestScore: Math.max(la.bestScore, rb.bestScore),
        bestMedal: MEDAL_RANK[rb.bestMedal] > MEDAL_RANK[la.bestMedal] ? rb.bestMedal : la.bestMedal,
        completed: la.completed || rb.completed,
        bestObjectives: Math.max(la.bestObjectives, rb.bestObjectives),
      };
    }
  }
  return out;
}

function mergeModeRecords(
  a: Record<string, ModeRecord>,
  b: Record<string, ModeRecord>
): Record<string, ModeRecord> {
  const out: Record<string, ModeRecord> = {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const la = a[k];
    const rb = b[k];
    if (!la) {
      out[k] = { ...rb, ...(rb.custom ? { custom: { ...rb.custom } } : {}) };
    } else if (!rb) {
      out[k] = { ...la, ...(la.custom ? { custom: { ...la.custom } } : {}) };
    } else {
      const mergedCustom =
        la.custom || rb.custom ? { ...(rb.custom ?? {}), ...(la.custom ?? {}) } : undefined;
      out[k] = {
        runs: Math.max(la.runs, rb.runs),
        bestScore: Math.max(la.bestScore, rb.bestScore),
        wins: Math.max(la.wins, rb.wins),
        ...(mergedCustom ? { custom: mergedCustom } : {}),
      };
    }
  }
  return out;
}

function mergeEconomy(local: EconomyState, remote: EconomyState): EconomyState {
  const aircraftUpgrades: Record<AircraftId, AircraftUpgradeState> = { ...local.aircraftUpgrades };
  const craftIds = new Set<AircraftId>([
    ...Object.keys(local.aircraftUpgrades),
    ...Object.keys(remote.aircraftUpgrades),
  ]);
  for (const craftId of craftIds) {
    const lu = local.aircraftUpgrades[craftId];
    const ru = remote.aircraftUpgrades[craftId];
    if (!lu && ru) {
      aircraftUpgrades[craftId] = { ...ru };
    } else if (lu && ru) {
      const merged = { ...lu };
      for (const track of Object.keys(ru) as UpgradeTrackId[]) {
        merged[track] = Math.max(merged[track] ?? 0, ru[track] ?? 0) as AircraftUpgradeState[UpgradeTrackId];
      }
      aircraftUpgrades[craftId] = merged;
    }
  }
  return {
    version: Math.max(local.version, remote.version),
    skyCoins: Math.max(local.skyCoins, remote.skyCoins),
    unlockedAircraft: unionStrings(local.unlockedAircraft, remote.unlockedAircraft),
    unlockedSkins: unionStrings(local.unlockedSkins, remote.unlockedSkins),
    aircraftUpgrades,
    claimedLandmarkRewards: unionStrings(local.claimedLandmarkRewards, remote.claimedLandmarkRewards),
    claimedEnclaveRewards: unionStrings(local.claimedEnclaveRewards, remote.claimedEnclaveRewards),
    claimedMuseumRewards: unionStrings(local.claimedMuseumRewards, remote.claimedMuseumRewards),
    selectedExpressDifficulty: local.selectedExpressDifficulty,
  };
}

function mergeMuseum(
  a: Record<string, MuseumEntry>,
  b: Record<string, MuseumEntry>
): Record<string, MuseumEntry> {
  const out: Record<string, MuseumEntry> = {};
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const la = a[k];
    const rb = b[k];
    if (!la) {
      out[k] = { ...rb };
    } else if (!rb) {
      out[k] = { ...la };
    } else {
      out[k] = {
        itemId: la.itemId,
        firstExtractedAt:
          rb.firstExtractedAt && (!la.firstExtractedAt || rb.firstExtractedAt < la.firstExtractedAt)
            ? rb.firstExtractedAt
            : la.firstExtractedAt,
        extractedCount: Math.max(la.extractedCount, rb.extractedCount),
        highestValue: Math.max(la.highestValue, rb.highestValue),
      };
    }
  }
  return out;
}

function mergeExpeditionStash(
  local: ExpeditionStashState,
  remote: ExpeditionStashState
): ExpeditionStashState {
  return {
    ...local,
    version: Math.max(local.version, remote.version),
    jingchao: Math.max(local.jingchao, remote.jingchao),
    totalRaids: Math.max(local.totalRaids, remote.totalRaids),
    totalExtractions: Math.max(local.totalExtractions, remote.totalExtractions),
    redExtractedCount: Math.max(local.redExtractedCount, remote.redExtractedCount),
    bestRaidValue: Math.max(local.bestRaidValue, remote.bestRaidValue),
    museum: mergeMuseum(local.museum, remote.museum),
    hideoutLevels: mergeNumberMap<HideoutFacilityId>(local.hideoutLevels, remote.hideoutLevels),
    salvage: mergeNumberMap<string>(local.salvage, remote.salvage),
    keycards: mergeNumberMap<string>(local.keycards, remote.keycards),
    completedContractIds: unionStrings(local.completedContractIds, remote.completedContractIds),
    contractProgress: mergeNumberMap<string>(local.contractProgress, remote.contractProgress),
  };
}

function mergeCourierProfile(local: CourierProfile, remote: CourierProfile): CourierProfile {
  return {
    ...local,
    version: Math.max(local.version, remote.version),
    courierFunds: Math.max(local.courierFunds, remote.courierFunds),
    rankLevel: Math.max(local.rankLevel, remote.rankLevel),
    careerRating: Math.max(local.careerRating, remote.careerRating),
    completedShifts: Math.max(local.completedShifts, remote.completedShifts),
    totalDelivered: Math.max(local.totalDelivered, remote.totalDelivered),
    totalEarnings: Math.max(local.totalEarnings, remote.totalEarnings),
    bestShiftEarnings: Math.max(local.bestShiftEarnings, remote.bestShiftEarnings),
    unlockedShiftIds: unionStrings<CourierShiftId>(local.unlockedShiftIds, remote.unlockedShiftIds),
    rigLevels: mergeNumberMap<CourierRigId>(local.rigLevels, remote.rigLevels),
  };
}

export function mergePersistedProgress(
  local: PersistedProgress,
  remote: PersistedProgress
): PersistedProgress {
  const economy = mergeEconomy(local.economy, remote.economy);
  return {
    bestScore: Math.max(local.bestScore, remote.bestScore),
    bestCombo: Math.max(local.bestCombo, remote.bestCombo),
    totalDeliveries: Math.max(local.totalDeliveries, remote.totalDeliveries),
    totalDistanceKm: Math.max(local.totalDistanceKm, remote.totalDistanceKm),
    totalRuns: Math.max(local.totalRuns, remote.totalRuns),
    expressVictories: Math.max(local.expressVictories, remote.expressVictories),
    dailyBests: mergeNumberMap<string>(local.dailyBests, remote.dailyBests),
    dailyRecords: mergeDailyRecords(local.dailyRecords, remote.dailyRecords),
    modeRecords: mergeModeRecords(local.modeRecords, remote.modeRecords),
    discoveredLandmarks: unionStrings(local.discoveredLandmarks, remote.discoveredLandmarks),
    discoveredEnclaves: unionStrings(local.discoveredEnclaves, remote.discoveredEnclaves),
    allAchievementsCelebrated: Boolean(
      local.allAchievementsCelebrated || remote.allAchievementsCelebrated
    ),
    unlockedAircraft: [...economy.unlockedAircraft],
    masteredAircraft: unionStrings(local.masteredAircraft, remote.masteredAircraft),
    selectedAircraft: local.selectedAircraft,
    selectedSkins: { ...remote.selectedSkins, ...local.selectedSkins },
    unlockedStunts: unionStrings(local.unlockedStunts, remote.unlockedStunts),
    economy,
    expeditionStash: mergeExpeditionStash(local.expeditionStash, remote.expeditionStash),
    courierProfile: mergeCourierProfile(local.courierProfile, remote.courierProfile),
    audio: { ...local.audio },
  };
}

export interface CloudSyncDeps {
  load: () => PersistedProgress;
  save: (progress: PersistedProgress) => void;
  parse: (serializedJson: string) => PersistedProgress;
}

export async function syncProgressWithCloudImpl(
  platform: PlatformAdapter,
  deps: CloudSyncDeps
): Promise<PersistedProgress> {
  const local = deps.load();
  if (!platform.capabilities.cloudSave) return local;
  try {
    const raw = await platform.loadCloudSave();
    if (!raw) return local;
    const remote = deps.parse(raw);
    const merged = mergePersistedProgress(local, remote);
    deps.save(merged);
    return merged;
  } catch {
    return local;
  }
}

const DEFAULT_DEBOUNCE_MS = 5000;
let cloudSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPayload: { platform: PlatformAdapter; serialized: string } | null = null;

export function scheduleCloudSaveImpl(
  platform: PlatformAdapter,
  progress: PersistedProgress,
  delayMs = DEFAULT_DEBOUNCE_MS
): void {
  if (!platform.capabilities.cloudSave) return;
  let serialized: string;
  try {
    serialized = JSON.stringify(progress);
  } catch {
    return;
  }
  pendingPayload = { platform, serialized };
  if (cloudSaveTimer !== null) {
    clearTimeout(cloudSaveTimer);
  }
  cloudSaveTimer = setTimeout(() => {
    cloudSaveTimer = null;
    const next = pendingPayload;
    pendingPayload = null;
    if (!next) return;
    void next.platform.saveCloudSave(next.serialized).catch(() => {
      // Cloud save failures must never disrupt gameplay.
    });
  }, Math.max(0, delayMs));
}

export function resetCloudSaveScheduler(): void {
  if (cloudSaveTimer !== null) {
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
  }
  pendingPayload = null;
}
