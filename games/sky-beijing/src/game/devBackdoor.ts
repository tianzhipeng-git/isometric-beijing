/**
 * Runtime backdoor mutations for rapid manual testing via Settings/Pause panel
 * (unlocked via hidden title multi-tap gesture, available in both dev and production builds).
 */

import { MAX_TRACK_LEVEL } from '../balance';
import { ALL_AIRCRAFT_IDS } from '../data/aircraft';
import { LOOT_TABLE } from '../data/expeditionLoot';
import { CONTACTS, HIDEOUT_FACILITIES } from '../data/expeditionMeta';
import { BEIJING_ENCLAVES, LANDMARKS } from '../data/landmarks';
import { SKIN_ROSTER } from '../data/skins';
import { applyAudioPreferences } from './controllerHelpers';
import { grantSkyCoinsAndSave } from './economyBridge';
import { CourierSession } from './modes/courierSession';
import { ExpeditionSession } from './modes/expeditionSession';
import type { FlightState } from './physics';
import {
  addAndSaveCourierFunds,
  addAndSaveJingchao,
  clearProgressStorage,
  cloneProgress,
  saveProgress,
} from './storage';
import type { PersistedProgress } from './types';
import type { WorldDirector } from './worldDirector';

const DEV_BACKDOOR_SESSION_KEY = 'sky_beijing_dev_backdoor_v1';

export interface DevBackdoorActions {
  grantSkyCoins: (amount: number) => number;
  addJingchao: (amount: number) => number;
  addCourierFunds: (amount: number) => number;
  unlockAllFleetAndSkins: () => void;
  maxAllUpgrades: () => void;
  discoverAllAchievements: () => void;
  unlockAllMuseum: () => void;
  unlockExpeditionApex: () => void;
  refillFlight: () => void;
  spawnExpeditionLoot: (itemId: string) => unknown;
  completeExpeditionExtract: () => boolean;
  finishCourierShift: () => boolean;
  resetPlayerState: () => void;
}

export interface DevBackdoorHost {
  getProgress: () => PersistedProgress;
  setProgress: (next: PersistedProgress) => void;
  getFlight: () => FlightState;
  getDirector: () => WorldDirector;
  finishRunNow: () => void;
  returnToTitle: () => void;
  emitSnapshot: () => void;
}

export function isDevBackdoorUnlocked(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage.getItem(DEV_BACKDOOR_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

export function setDevBackdoorUnlocked(unlocked: boolean): void {
  try {
    if (typeof window === 'undefined') return;
    if (unlocked) window.sessionStorage.setItem(DEV_BACKDOOR_SESSION_KEY, '1');
    else window.sessionStorage.removeItem(DEV_BACKDOOR_SESSION_KEY);
  } catch {
    // ignore storage restrictions
  }
}

export function devUnlockAllFleetAndSkins(current: PersistedProgress): PersistedProgress {
  const next = cloneProgress(current);
  next.economy.unlockedAircraft = [...ALL_AIRCRAFT_IDS];
  next.economy.unlockedSkins = SKIN_ROSTER.map((s) => s.id);
  next.unlockedAircraft = [...ALL_AIRCRAFT_IDS];
  saveProgress(next);
  return next;
}

export function devMaxAllUpgrades(current: PersistedProgress): PersistedProgress {
  const next = cloneProgress(current);
  for (const craftId of next.economy.unlockedAircraft) {
    next.economy.aircraftUpgrades[craftId] = {
      propulsion: MAX_TRACK_LEVEL,
      airframe: MAX_TRACK_LEVEL,
      avionics: MAX_TRACK_LEVEL,
    };
  }
  saveProgress(next);
  return next;
}

export function devDiscoverAllAchievements(current: PersistedProgress): PersistedProgress {
  const next = cloneProgress(current);
  next.discoveredLandmarks = LANDMARKS.map((l) => l.id);
  next.discoveredEnclaves = BEIJING_ENCLAVES.map((e) => e.id);
  next.masteredAircraft = [...ALL_AIRCRAFT_IDS];
  next.allAchievementsCelebrated = false;
  saveProgress(next);
  return next;
}

export function devUnlockAllMuseum(current: PersistedProgress): PersistedProgress {
  const next = cloneProgress(current);
  const now = Date.now();
  let redCount = 0;
  for (const item of LOOT_TABLE) {
    const prev = next.expeditionStash.museum[item.id];
    next.expeditionStash.museum[item.id] = {
      itemId: item.id,
      extractedCount: Math.max(1, prev?.extractedCount ?? 0),
      highestValue: Math.max(item.baseValue, prev?.highestValue ?? 0),
      firstExtractedAt: prev?.firstExtractedAt ?? now,
    };
    if (item.rarity === 'red') redCount += 1;
  }
  next.expeditionStash.redExtractedCount = Math.max(
    next.expeditionStash.redExtractedCount,
    redCount
  );
  saveProgress(next);
  return next;
}

export function devUnlockExpeditionApex(current: PersistedProgress): PersistedProgress {
  const next = cloneProgress(current);
  const stash = next.expeditionStash;
  stash.jingchao = Math.max(stash.jingchao, 5_000_000);
  for (const contact of CONTACTS) {
    stash.contacts[contact.id] = { xp: 1200, level: 5 };
  }
  for (const fac of HIDEOUT_FACILITIES) {
    stash.hideoutLevels[fac.id] = fac.maxLevel;
  }
  for (const item of LOOT_TABLE) {
    if (item.itemKind === 'keycard') {
      stash.keycards[item.id] = Math.max(stash.keycards[item.id] ?? 0, 5);
    } else if (item.itemKind === 'salvage') {
      stash.salvage[item.id] = Math.max(stash.salvage[item.id] ?? 0, 30);
    }
  }
  saveProgress(next);
  return next;
}

export function devClearPlayerState(): PersistedProgress {
  return clearProgressStorage();
}

export function devRefillFlightVitals(flight: FlightState): void {
  flight.hull = flight.maxHull;
  flight.boost = flight.boostMax;
  flight.shields = Math.max(flight.shields, flight.maxShields);
  flight.skill.cooldownRemaining = 0;
  flight.skill.isReady = true;
}

export function createDevBackdoorActions(host: DevBackdoorHost): DevBackdoorActions {
  return {
    grantSkyCoins: (amount) => {
      const next = grantSkyCoinsAndSave(host.getProgress(), amount);
      host.setProgress(next);
      host.emitSnapshot();
      return next.economy.skyCoins;
    },
    addJingchao: (amount) => {
      const next = addAndSaveJingchao(host.getProgress(), amount);
      host.setProgress(next);
      host.emitSnapshot();
      return next.expeditionStash.jingchao;
    },
    addCourierFunds: (amount) => {
      const next = addAndSaveCourierFunds(host.getProgress(), amount);
      host.setProgress(next);
      host.emitSnapshot();
      return next.courierProfile.courierFunds;
    },
    unlockAllFleetAndSkins: () => {
      host.setProgress(devUnlockAllFleetAndSkins(host.getProgress()));
      host.emitSnapshot();
    },
    maxAllUpgrades: () => {
      host.setProgress(devMaxAllUpgrades(host.getProgress()));
      host.emitSnapshot();
    },
    discoverAllAchievements: () => {
      host.setProgress(devDiscoverAllAchievements(host.getProgress()));
      host.emitSnapshot();
    },
    unlockAllMuseum: () => {
      host.setProgress(devUnlockAllMuseum(host.getProgress()));
      host.emitSnapshot();
    },
    unlockExpeditionApex: () => {
      host.setProgress(devUnlockExpeditionApex(host.getProgress()));
      host.emitSnapshot();
    },
    refillFlight: () => {
      devRefillFlightVitals(host.getFlight());
      host.emitSnapshot();
    },
    spawnExpeditionLoot: (itemId) => {
      const dir = host.getDirector();
      if (!(dir.session instanceof ExpeditionSession)) return null;
      const res = dir.session.debugSpawnLoot(itemId, dir, host.getFlight());
      host.emitSnapshot();
      return res;
    },
    completeExpeditionExtract: () => {
      const dir = host.getDirector();
      if (!(dir.session instanceof ExpeditionSession)) return false;
      const ok = dir.session.debugCompleteExtract(dir, host.getFlight());
      if (ok) host.finishRunNow();
      return ok;
    },
    finishCourierShift: () => {
      const dir = host.getDirector();
      if (!(dir.session instanceof CourierSession)) return false;
      dir.session.debugFinishShift(dir);
      host.finishRunNow();
      return true;
    },
    resetPlayerState: () => {
      const fresh = devClearPlayerState();
      host.setProgress(fresh);
      applyAudioPreferences(fresh.audio);
      host.returnToTitle();
    },
  };
}
