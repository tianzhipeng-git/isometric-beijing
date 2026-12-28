/**
 * Extracted helpers for GameController: attract-mode autopilot, banked wingtip trails
 * & ultra-low rooftop sparks, and run settlement / postcard packaging across all modes.
 */

import { isAircraftUnlocked } from '../balance';
import { preloadLootIcons } from '../art/imageSprites';
import type { VfxSystem } from '../art/vfx';
import { BEIJING_PALETTE } from '../art/palette';
import { soundEngine } from '../audio/soundEngine';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { getSkinsForAircraft, resolveSkin } from '../data/skins';
import { ENCLAVE_BY_ID, LANDMARK_BY_ID } from '../data/landmarks';
import type { MapRenderer } from '../engine';
import type { FlightCamera } from '../engine/camera';
import {
  ALTITUDE_TIER_VALUES,
  type AircraftId,
  type EconomyRewardLine,
  type FlightPostcardData,
  type GameMode,
  type PaintStroke,
  type ResolvedAircraftBuild,
  type SkinId,
  type UpgradeEffects,
  type WeatherState,
  type WorldCoord,
} from '../types';
import { getBankedWingtipOffsets } from './aircraftRenderer';
import { resolveRuntimeAircraftBuild, settleRunEconomyAndSave } from './economyBridge';
import {
  aggregateModifiers,
  altitudeToMeters,
  type FlightInput,
  type FlightState,
  type FlightStepEvents,
  normalizeAngle,
  stepFlightPhysics,
  swapFlightAircraft,
} from './physics';
import { applyDiveShockwaveToEntities } from './worldCollisions';
import { renderFlightPostcard } from './postcard';
import { renderSkywritingPortraitPostcard } from './postcardPortrait';
import { getSkillSpec } from './skills/registry';
import { applyUpgradeImmediateEffects } from './skillSystem';
import { STATUS_EFFECT_IDS, hasStatusEffect } from './statusEffects';
import {
  cloneProgress,
  recordEnclaveDiscovery,
  recordRunCompletion,
  recordStampDiscovery,
  saveProgress,
} from './storage';
import type { PersistedAudioSettings, PersistedProgress, PostcardSummary } from './types';
import { coarsePxToKm, computeRunGrade, type WorldDirector, type WorldEvent } from './worldDirector';

export function applyAircraftSkinSelection(params: {
  aircraftId: AircraftId;
  skinId: SkinId;
  flight: FlightState;
  progress: PersistedProgress;
  status: string;
  vfx: VfxSystem;
}): PersistedProgress {
  const { aircraftId, skinId, flight, progress, status, vfx } = params;
  const resolved = resolveSkin(aircraftId, skinId);
  const craft = AIRCRAFT_BY_ID[aircraftId];
  const isDefault = Boolean(craft && craft.defaultSkinId === resolved.id);
  if (!isDefault && !progress.economy.unlockedSkins.includes(resolved.id)) {
    return progress;
  }
  const next = cloneProgress({
    ...progress,
    selectedSkins: { ...progress.selectedSkins, [aircraftId]: resolved.id },
  });
  saveProgress(next);
  if (flight.aircraftId === aircraftId) {
    flight.skinId = resolved.id;
    vfx.breakTrail('wing_l');
    vfx.breakTrail('wing_r');
    if (status === 'playing') {
      vfx.triggerVfxEvent({
        kind: 'craft_swap_flash', x: flight.x, y: flight.y,
        color: resolved.accentColor, radius: 40, intensity: 0.95,
      });
    }
  }
  if (resolved.audioSignature) soundEngine.playSkinSignature(resolved.audioSignature);
  else soundEngine.playSfx('ui_click');
  return next;
}

export function resolveCycledSkinId(
  progress: PersistedProgress,
  aircraftId: AircraftId,
  delta: number
): SkinId | null {
  const craft = AIRCRAFT_BY_ID[aircraftId];
  const unlockedSet = new Set(progress.economy.unlockedSkins);
  const skins = getSkinsForAircraft(aircraftId).filter(
    (s) => unlockedSet.has(s.id) || craft?.defaultSkinId === s.id
  );
  if (skins.length === 0) return null;
  const currentId = progress.selectedSkins[aircraftId] ?? resolveSkin(aircraftId).id;
  const curIdx = Math.max(0, skins.findIndex((s) => s.id === currentId));
  return skins[(curIdx + delta + skins.length) % skins.length].id;
}

export function executeAircraftHotSwap(params: {
  aircraftId: AircraftId;
  flight: FlightState;
  progress: PersistedProgress;
  collectedUpgrades: ReadonlyMap<string, number>;
  vfx: VfxSystem;
  director: WorldDirector;
}): { progress: PersistedProgress; modifiers: UpgradeEffects; build: ResolvedAircraftBuild; changed: boolean } {
  const { aircraftId, flight, progress, collectedUpgrades, vfx, director } = params;
  const craft = AIRCRAFT_BY_ID[aircraftId];
  const unlocked = isAircraftUnlocked(progress.economy, aircraftId);
  const curBuild = resolveRuntimeAircraftBuild({ progress, mode: director.mode, aircraftId: flight.aircraftId });
  if (!craft || (flight.aircraftId === aircraftId && (!unlocked || progress.selectedAircraft === aircraftId))) {
    return { progress, modifiers: aggregateModifiers(flight.aircraftId, collectedUpgrades, curBuild), build: curBuild, changed: false };
  }
  const skin = resolveSkin(aircraftId, progress.selectedSkins[aircraftId]);
  const nextProgress = unlocked
    ? cloneProgress({ ...progress, selectedAircraft: aircraftId })
    : progress;
  if (unlocked) saveProgress(nextProgress);
  const build = resolveRuntimeAircraftBuild({ progress: nextProgress, mode: director.mode, aircraftId });
  const modifiers = aggregateModifiers(aircraftId, collectedUpgrades, build);
  swapFlightAircraft(flight, aircraftId, modifiers, skin.id, build);
  soundEngine.setAircraftAudioProfile(craft.audioProfileId);
  soundEngine.playCraftSwap();
  vfx.breakTrail('wing_l');
  vfx.breakTrail('wing_r');
  vfx.triggerVfxEvent({ kind: 'craft_swap_flash', x: flight.x, y: flight.y, color: skin.accentColor, radius: 48, intensity: 1.15 });
  const titlePrefix = unlocked ? '切换战机' : '试飞战机';
  const subZh = unlocked ? `${craft.roleZh} · 秘技零冷却就绪` : `${craft.roleZh} · 自由试飞中`;
  director.pushBanner('craft_swap', `${titlePrefix} · ${craft.nameZh}`, `CRAFT SWAP · ${craft.nameEn}`, subZh, craft.roleEn, skin.accentColor);
  return { progress: nextProgress, modifiers, build, changed: true };
}

export function applyUpgradeSelectionToFlight(
  upgradeId: string,
  flight: FlightState,
  modifiers: UpgradeEffects,
  director: WorldDirector,
  collectedUpgrades: ReadonlyMap<string, number>,
  vfx: VfxSystem
): void {
  applyUpgradeImmediateEffects(upgradeId, flight, modifiers);
  const rankedUp = director.syncAircraftRank(collectedUpgrades, flight);
  soundEngine.setMusicDucked(false);
  soundEngine.playSfx('upgrade_pick');
  vfx.spawnShockwave(flight.x, flight.y, rankedUp ? 54 : 38, '#F5C451', 3.5, 0.55);
  vfx.spawnBurst(flight.x, flight.y, 'gold', rankedUp ? 26 : 18, 36);
}

export function syncFlightAudio(
  flight: FlightState,
  director: WorldDirector,
  playing: boolean,
  duckMusic = false
): void {
  const craft = AIRCRAFT_BY_ID[flight.aircraftId];
  const activeWeather = director.weather.nextPhase;
  soundEngine.setMusicDucked(duckMusic);
  soundEngine.updateFlightBed({
    speed01: flight.speed / flight.effectiveStats.boostSpeed,
    altitude01: flight.altitude01,
    altitudeTier: flight.altitudeTier,
    weatherPhase: activeWeather,
    boosting: flight.boosting || hasStatusEffect(flight.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE) || flight.skill.isActive,
    skimmingWater: flight.skimmingWater,
    inThermal: flight.inThermal,
    aircraftProfile: craft.audioProfileId,
    paused: !playing,
  });

  const highEnergy =
    director.weather.phase === 'storm' ||
    director.weather.nextPhase === 'storm' ||
    director.stage.act >= 3 ||
    director.feverActive;
  const intensity = playing
    ? Math.min(
        1,
        0.24 +
          director.combo * 0.07 +
          (flight.boosting ? 0.22 : 0) +
          (director.feverActive ? 0.25 : 0)
      )
    : 0.25;
  soundEngine.setIntensity(intensity, highEnergy, activeWeather);
}

export function applyAudioPreferences(audio: PersistedAudioSettings): void {
  soundEngine.setMasterVolume(audio.masterVolume);
  soundEngine.setSfxVolume(audio.sfxVolume);
  soundEngine.setMusicVolume(audio.musicVolume);
  soundEngine.setMuted(audio.muted);
}

export function teleportFlightToLandmark(
  landmarkId: string,
  flight: FlightState,
  camera: FlightCamera,
  vfx: VfxSystem
): boolean {
  const lm = LANDMARK_BY_ID[landmarkId];
  if (!lm) return false;
  flight.x = lm.coord.x;
  flight.y = lm.coord.y + 52;
  flight.heading = -Math.PI * 0.5;
  flight.altitudeTier = lm.preferredAlt;
  flight.altitude01 = ALTITUDE_TIER_VALUES[lm.preferredAlt];
  flight.altitudeMeters = altitudeToMeters(flight.altitude01);
  flight.targetAltitude01 = null;
  flight.altVelocity = 0;
  flight.pitchAngle = 0;
  vfx.breakTrail('wing_l');
  vfx.breakTrail('wing_r');
  camera.snapTo({ x: flight.x, y: flight.y, altitude: flight.altitude01 });
  vfx.spawnShockwave(flight.x, flight.y, 44, BEIJING_PALETTE.jadeWaterLight, 3, 0.55);
  soundEngine.playSfx('thermal');
  return true;
}

export function applyWorldEventSideEffects(
  worldEvents: readonly WorldEvent[],
  stampedLandmarkIds: readonly string[],
  vaultStreak: number,
  progress: PersistedProgress,
  runDiscoveryLines?: EconomyRewardLine[]
): PersistedProgress {
  let next = progress;
  for (const lmId of stampedLandmarkIds) {
    const res = recordStampDiscovery(next, lmId);
    next = res.progress;
    if (res.skyCoinsGained > 0 && runDiscoveryLines) {
      runDiscoveryLines.push({
        id: `landmark_${lmId}`,
        labelZh: `首探地标 · ${LANDMARK_BY_ID[lmId]?.nameZh ?? lmId}`,
        amount: res.skyCoinsGained,
        category: 'discovery',
      });
    }
  }
  for (const ev of worldEvents) {
    if (ev.kind === 'enclave_discover' && ev.enclaveId) {
      const res = recordEnclaveDiscovery(next, ev.enclaveId);
      next = res.progress;
      if (res.skyCoinsGained > 0 && runDiscoveryLines) {
        runDiscoveryLines.push({
          id: `enclave_${ev.enclaveId}`,
          labelZh: `首探飞地 · ${ENCLAVE_BY_ID[ev.enclaveId]?.nameZh ?? ev.enclaveId}`,
          amount: res.skyCoinsGained,
          category: 'discovery',
        });
      }
      soundEngine.playEnclaveDiscover();
    } else if (ev.kind === 'act_transition') {
      soundEngine.playActTransition();
    } else if (ev.kind === 'vault_claim') {
      soundEngine.playVaultClaim(1 + Math.min(0.35, vaultStreak * 0.05));
    } else if (ev.kind === 'phase_change' && ev.phase) {
      soundEngine.setWeather(ev.phase);
    }
  }
  return next;
}

const ATTRACT_WAYPOINTS: readonly WorldCoord[] = [
  LANDMARK_BY_ID['forbidden-city'].coord,
  LANDMARK_BY_ID['tiananmen'].coord,
  LANDMARK_BY_ID['cbd-china-zun'].coord,
  LANDMARK_BY_ID['chaoyang-park'].coord,
  LANDMARK_BY_ID['birds-nest'].coord,
  LANDMARK_BY_ID['summer-palace'].coord,
  LANDMARK_BY_ID['beihai-park'].coord,
];

export function emitPlayerFlightTrails(flight: FlightState, vfx: VfxSystem): void {
  if (flight.speed < 8) return;
  const craft = AIRCRAFT_BY_ID[flight.aircraftId];
  const skin = resolveSkin(flight.aircraftId, flight.skinId);
  const tips = getBankedWingtipOffsets(flight.heading, flight.bankAngle, skin.wingtipSpan);
  const skillActive = flight.skill.isActive;
  const diveSurging = hasStatusEffect(flight.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE);
  const driftColor =
    flight.flightModel === 'drift_slingshot' && flight.mechanicStage > 0
      ? (flight.mechanicStage >= 3 ? '#C05CFF' : flight.mechanicStage === 2 ? '#F5B82E' : '#38E8F5')
      : null;
  const color = skillActive
    ? (skin.vfx?.skillColor ?? getSkillSpec(craft.skillId).color)
    : driftColor
      ? driftColor
      : diveSurging
        ? skin.exhaust.sparkColor
        : flight.boosting
          ? (skin.vfx?.auraColor ?? skin.exhaust.outerColor)
          : skin.exhaust.trailColor;
  const hoverThin = flight.flightModel === 'vtol' ? 1 - flight.hoverFactor01 * 0.45 : 1;
  const width = (skillActive ? 4.2 : flight.boosting || diveSurging || driftColor ? 3.4 : 2.0) * hoverThin;
  const life = skillActive || flight.boosting || driftColor ? 0.62 : 0.45;
  vfx.addTrailPoint('wing_l', flight.x + tips.lx, flight.y + tips.ly, width, color, life);
  vfx.addTrailPoint('wing_r', flight.x + tips.rx, flight.y + tips.ry, width, color, life);
  if (flight.skimmingWater) {
    vfx.spawnWaterSkim(
      flight.x, flight.y, flight.vx, flight.vy, flight.altitudeTier === 'ultra_low'
    );
  } else if (flight.altitudeTier === 'ultra_low' && flight.speed > 45) {
    vfx.spawnRooftopGrazeSparks(flight.x, flight.y, flight.vx, flight.vy);
  }
}

/** Handles bespoke flight-model maneuver SFX, VFX, camera punch, and score/shockwave rewards. */
export function dispatchFlightModelMechanicFx(
  ev: FlightStepEvents,
  flight: FlightState,
  director: WorldDirector,
  camera: FlightCamera,
  vfx: VfxSystem
): void {
  const suppressScore = Boolean(director.rules.suppressArcadeScore);
  const bonusScore = ev.mechanicScoreBonus ?? 0;
  if (bonusScore > 0 && !suppressScore) director.score += bonusScore;

  if (ev.triggeredSkill === 'rail_warp') {
    vfx.breakTrail('wing_l');
    vfx.breakTrail('wing_r');
  }
  const driftStage = ev.driftReleaseStage ?? 0;
  if (driftStage > 0) {
    const st = driftStage;
    const col = st >= 3 ? '#C05CFF' : st === 2 ? '#F5B82E' : '#38E8F5';
    const label = st >= 3 ? '紫电弹射!' : st === 2 ? '鎏金弹射!' : '青蓝弹射!';
    soundEngine.playSfx('drift_release', { pitch: 0.92 + st * 0.14 });
    camera.addTrauma(0.14 + st * 0.08);
    camera.addZoomPunch(-0.06 - st * 0.03);
    vfx.spawnShockwave(flight.x, flight.y, 44 + st * 18, col, 3.2 + st * 0.5, 0.42, 'mach');
    vfx.spawnBurst(flight.x, flight.y, st >= 3 ? 'storm' : st === 2 ? 'gold' : 'cyan', 14 + st * 6, 42);
    vfx.spawnPopup(flight.x, flight.y, label, col, 1.05 + st * 0.08, suppressScore ? undefined : `+${bonusScore}`);
  }
  if (ev.triggeredRocketBlast) {
    const power = ev.rocketBlastPower ?? 0;
    if (ev.rocketBlastFull) {
      soundEngine.playSfx('rocket_blast', { pitch: 1.0, gain: 1.15 });
      camera.addTrauma(0.32 * flight.cameraPunch);
      camera.addZoomPunch(-0.10);
      const blastEvents: WorldEvent[] = [];
      applyDiveShockwaveToEntities(
        director.entities, flight, Math.max(82, ev.diveShockRadius),
        (pts) => { if (!suppressScore) director.score += pts; }, blastEvents, false, suppressScore
      );
      for (const be of blastEvents) if (be.vfxEvent) vfx.triggerVfxEvent(be.vfxEvent);
      vfx.spawnShockwave(flight.x, flight.y, 82, '#FF6B2B', 4.4, 0.48);
      vfx.spawnShockwave(flight.x, flight.y, 48, '#FFE066', 2.8, 0.34);
      vfx.spawnBurst(flight.x, flight.y, 'flame', 26, 54);
      vfx.spawnPopup(flight.x, flight.y, '火龙爆射!', '#FFE066', 1.2, suppressScore ? undefined : `+${bonusScore}`);
    } else if (power >= 0.35) {
      soundEngine.playSfx('rocket_blast', { pitch: 1.14, gain: 0.92 });
      camera.addTrauma(0.18 * flight.cameraPunch);
      camera.addZoomPunch(-0.07);
      vfx.spawnShockwave(flight.x, flight.y, 54, '#FF8A3D', 3.4, 0.38);
      vfx.spawnBurst(flight.x, flight.y, 'flame', 18, 44);
      vfx.spawnPopup(flight.x, flight.y, '火箭爆射!', '#FF8A3D', 1.1, suppressScore ? undefined : `+${bonusScore}`);
    } else {
      soundEngine.playSfx('boost', { pitch: 1.22, gain: 0.95 });
      camera.addZoomPunch(-0.045);
      vfx.spawnBurst(flight.x, flight.y, 'flame', 12, 34);
      vfx.spawnPopup(flight.x, flight.y, '火箭短喷', '#FFAA55', 0.98);
    }
  }
  if (ev.raptorSwoop) {
    soundEngine.playSfx('wing_flap', { pitch: 0.88, gain: 1.25 });
    camera.addTrauma(0.22 * flight.cameraPunch);
    camera.addZoomPunch(-0.085);
    const gustEvents: WorldEvent[] = [];
    applyDiveShockwaveToEntities(
      director.entities, flight, Math.max(76, ev.diveShockRadius),
      (pts) => { if (!suppressScore) director.score += pts; }, gustEvents, false, suppressScore
    );
    for (const ge of gustEvents) if (ge.vfxEvent) vfx.triggerVfxEvent(ge.vfxEvent);
    vfx.spawnShockwave(flight.x, flight.y, 72, '#FFE066', 3.8, 0.46);
    vfx.spawnShockwave(flight.x, flight.y, 44, '#24D8B8', 2.6, 0.36);
    vfx.spawnBurst(flight.x, flight.y, 'gold', 22, 46);
    vfx.spawnPopup(flight.x, flight.y, '鲲鹏扶摇!', '#FFE066', 1.2, suppressScore ? undefined : `+${bonusScore}`);
  } else if (ev.resonantFlap) {
    soundEngine.playSfx('wing_flap', { pitch: 1.04 + flight.modelRuntime.flapChainCount * 0.08 });
    camera.addZoomPunch(-0.04);
    vfx.spawnShockwave(flight.x, flight.y, 38, '#F5B82E', 2.4, 0.32);
    vfx.spawnBurst(flight.x, flight.y, 'feathers', 12, 34);
  }
}

export function stepAttractAutopilot(
  dt: number,
  waypointIdx: number,
  flight: FlightState,
  weather: WeatherState,
  modifiers: UpgradeEffects,
  camera: FlightCamera,
  vfx: VfxSystem
): number {
  let nextIdx = waypointIdx;
  const wp = ATTRACT_WAYPOINTS[nextIdx];
  if (Math.hypot(wp.x - flight.x, wp.y - flight.y) < 110) {
    nextIdx = (nextIdx + 1) % ATTRACT_WAYPOINTS.length;
  }
  const diff = normalizeAngle(Math.atan2(wp.y - flight.y, wp.x - flight.x) - flight.heading);
  const input: FlightInput = {
    steer: Math.max(-0.7, Math.min(0.7, diff * 1.4)),
    boost: false,
    climbEdge: false,
    diveEdge: false,
    directTier: nextIdx === 5 ? 'low' : 'mid',
  };
  stepFlightPhysics(flight, input, weather, modifiers, dt, wp);
  emitPlayerFlightTrails(flight, vfx);
  vfx.update(dt);
  camera.update(dt, {
    x: flight.x,
    y: flight.y,
    vx: flight.vx,
    vy: flight.vy,
    altitude: flight.altitude01,
    speedRatio: 0.35,
    bank: flight.bankAngle * 0.6,
  });
  return nextIdx;
}

export function settleRunAndBuildPostcard(params: {
  mode: GameMode;
  flight: FlightState;
  director: WorldDirector;
  progress: PersistedProgress;
  paintStrokes: PaintStroke[];
  runDiscoveryLines?: readonly EconomyRewardLine[];
  mapRenderer?: MapRenderer | null;
  onPostcardRefresh?: (imageDataUrl: string, portraitImageDataUrl?: string | null) => void;
}): { progress: PersistedProgress; postcard: PostcardSummary } {
  const { mode, flight, director, progress, paintStrokes, runDiscoveryLines, mapRenderer, onPostcardRefresh } = params;
  soundEngine.setMusicDucked(true);
  const expeditionSettlement = director.getExpeditionSettlement();
  const courierSettlement = director.getCourierSettlement();
  const isWin =
    director.outcome === 'express_victory' ||
    director.outcome === 'expedition_complete' ||
    director.outcome === 'courier_shift_complete' ||
    director.outcome === 'free_flight_complete' ||
    director.outcome === 'skywriting_complete';
  if (mode !== 'expedition' && mode !== 'courier') {
    if (isWin) soundEngine.playVictory();
    else soundEngine.playSfx('run_end');
  } else if (mode === 'courier') {
    if (isWin) soundEngine.playSfx('courier_shift_done');
    else soundEngine.playSfx('run_end');
  } else if (!isWin) {
    soundEngine.playSfx('run_end');
  }

  const distanceKm = Math.round(coarsePxToKm(flight.distancePx) * 10) / 10;
  const stampsEarned = Array.from(director.discoveredInRun);
  const enclavesFound = director.enclavesFound.map((e) => e.enclaveId);
  const stuntsPerformed = Array.from(director.stuntsInRun);
  const dailyObjCompleted = director.dailyObjectives.filter((o) => o.completed).length;

  const record = recordRunCompletion(progress, {
    mode,
    isWin,
    aircraftId: flight.aircraftId,
    outcome: director.outcome,
    score: director.score,
    maxCombo: director.maxCombo,
    deliveries: director.deliveries,
    distanceKm,
    dailySeed: director.dailySeed,
    dailyMedal: director.dailyMedal,
    dailyObjectivesCompleted: dailyObjCompleted,
    stampsEarned,
    enclavesFound,
    stuntsPerformed,
    expeditionSettlement,
    courierSettlement,
  });

  const econSettled = settleRunEconomyAndSave(record.progress, {
    mode,
    durationSec: director.durationSec,
    score: director.score,
    maxCombo: director.maxCombo,
    deliveries: director.deliveries,
    expressDifficultyId: director.getExpressDifficultyId(),
    expressVictory: director.outcome === 'express_victory',
    expressPrecisionDeliveries: director.getExpressPrecisionDeliveries(),
    expeditionSettlement,
    courierSettlement,
    newLandmarkIds: record.newStamps,
    newEnclaveIds: record.newEnclaves,
    newMuseumItemIds: record.newlyUnlockedMuseumItemIds,
    preCreditedDiscoveryLines: runDiscoveryLines,
  });

  const postcardData: FlightPostcardData = {
    outcome: director.outcome,
    score: director.score,
    grade: computeRunGrade(director.score),
    maxCombo: director.maxCombo,
    deliveries: director.deliveries,
    vaultsClaimed: director.vaultsClaimed,
    distanceKm,
    durationSec: director.durationSec,
    maxSpeedKmh: Math.round(director.maxSpeedKmh),
    aircraftId: flight.aircraftId,
    skinId: flight.skinId,
    aircraftRank: director.aircraftRank,
    actReached: director.stage.act,
    endlessOverdrive: director.endlessOverdrive,
    mode,
    dailySeed: director.dailySeed,
    dailyMedal: director.dailyMedal,
    dailyObjectivesCompleted: dailyObjCompleted,
    dailyObjectivesTotal: director.dailyObjectives.length,
    stampsEarned,
    enclavesFound,
    stuntsPerformed,
    trail: [...director.trail],
    paintStrokes,
    expeditionData: expeditionSettlement ?? null,
    skyCoinsEarned: econSettled.breakdown.totalSkyCoins,
    skywritingTitle: director.getSkywritingTitle(),
  };

  const summary = director.buildSummaryModel(postcardData);
  const rendered = renderFlightPostcard(postcardData, mapRenderer, summary);
  const portraitRendered =
    mode === 'skywriting' ? renderSkywritingPortraitPostcard(postcardData, mapRenderer, summary) : null;
  const portraitDataUrl = portraitRendered?.dataUrl ?? null;
  const lootIconIds = expeditionSettlement
    ? Array.from(
        new Set([
          ...expeditionSettlement.keptItems.map((i) => i.itemId),
          ...expeditionSettlement.lostItems.map((i) => i.itemId),
        ])
      )
    : [];
  const initialPendingTiles = rendered.pendingTiles + (portraitRendered?.pendingTiles ?? 0);
  const needsAsyncRefresh = (initialPendingTiles > 0 && Boolean(mapRenderer)) || lootIconIds.length > 0;
  if (needsAsyncRefresh && onPostcardRefresh) {
    const jobs: Promise<unknown>[] = [];
    if (initialPendingTiles > 0 && mapRenderer) {
      jobs.push(mapRenderer.cache.waitForIdle(6000));
    }
    if (lootIconIds.length > 0) {
      jobs.push(preloadLootIcons(lootIconIds));
    }
    void Promise.all(jobs).then(async () => {
      let sharp = renderFlightPostcard(postcardData, mapRenderer, summary);
      let sharpPortrait =
        mode === 'skywriting' ? renderSkywritingPortraitPostcard(postcardData, mapRenderer, summary) : null;
      if (sharp.dataUrl) onPostcardRefresh(sharp.dataUrl, sharpPortrait?.dataUrl ?? null);
      if (mapRenderer && sharp.pendingTiles + (sharpPortrait?.pendingTiles ?? 0) > 0) {
        await mapRenderer.cache.waitForIdle(4000);
        sharp = renderFlightPostcard(postcardData, mapRenderer, summary);
        sharpPortrait =
          mode === 'skywriting' ? renderSkywritingPortraitPostcard(postcardData, mapRenderer, summary) : null;
        if (sharp.dataUrl) onPostcardRefresh(sharp.dataUrl, sharpPortrait?.dataUrl ?? null);
      }
    });
  }

  return {
    progress: econSettled.progress,
    postcard: {
      data: postcardData,
      summary,
      isNewBestScore: record.isNewBestScore,
      newStamps: record.newStamps,
      newlyMasteredAircraft: record.newlyMasteredAircraft,
      imageDataUrl: rendered.dataUrl,
      portraitImageDataUrl: portraitDataUrl,
      expeditionSettlement,
      courierSettlement,
      economySettlement: econSettled.breakdown,
    },
  };
}
