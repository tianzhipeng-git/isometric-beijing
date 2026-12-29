/**
 * Builds the immutable HudSnapshot, screen-edge CompassTargets (for Express contracts
 * and Expedition Sky Vaults), and Full-Beijing Mini-Radar blips (including 2 Enclaves).
 */

import { getAircraftCompositeLevel, isAircraftUnlocked } from '../balance';
import { CRATE_BY_TIER } from '../data/expeditionZones';
import {
  BEIJING_ENCLAVES,
  LANDMARK_BY_ID,
  LANDMARKS,
  THERMAL_ZONES,
  WATER_ZONES,
} from '../data/landmarks';
import { findTianjinRegionAt } from '../data/tianjinRegions';
import type { FlightCamera } from '../engine/camera';
import type {
  CourierHudState,
  GameMode,
  SkyPaintState,
  UpgradeEffects,
} from '../types';
import type { ModeMarker } from './modes/types';
import { buildFlightMechanicHud } from './flightModels';
import { type FlightState, getUnlockedAltitudeBounds, speedToKmh } from './physics';
import { STATUS_EFFECT_IDS, getStatusEffectRemaining } from './statusEffects';
import { cloneProgress } from './storage';
import type {
  CompassTarget,
  ContractHudItem,
  ExpeditionHudState,
  GameStatus,
  HudSnapshot,
  PersistedProgress,
  PostcardSummary,
  RadarBlip,
} from './types';
import { coarsePxToKm, computeAircraftRank, type WorldDirector } from './worldDirector';

export interface HudBuildParams {
  status: GameStatus;
  mode: GameMode;
  flight: FlightState;
  director: WorldDirector;
  modifiers: UpgradeEffects;
  camera: FlightCamera;
  collectedUpgrades: ReadonlyMap<string, number>;
  paintState: SkyPaintState;
  mapOverviewReady?: boolean;
  pointerSteerEnabled: boolean;
  postcard: PostcardSummary | null;
  progress: PersistedProgress;
  viewportW: number;
  viewportH: number;
}

export function buildHudSnapshot(p: HudBuildParams): HudSnapshot {
  const {
    status,
    mode,
    flight,
    director,
    modifiers,
    camera,
    collectedUpgrades,
    paintState,
    pointerSteerEnabled,
    postcard,
    progress,
    viewportW,
    viewportH,
  } = p;
  const playerCoord = { x: flight.x, y: flight.y };
  const nearest = director.getNearestLandmark(playerCoord);
  const tianjinRegion = findTianjinRegionAt(playerCoord.x, playerCoord.y);
  const markers = director.getMarkers(playerCoord);
  const primaryMarkerId = markers.find((m) => m.isPrimary)?.id ?? null;
  const expeditionBeacons = director.getExpeditionBeacons(playerCoord);
  const expedition = director.getExpeditionState(playerCoord);
  const courier = director.getCourierState(playerCoord);

  const activeContracts: ContractHudItem[] = director.contracts.map((c) => {
    const lm = LANDMARK_BY_ID[c.landmarkId];
    const dx = lm.coord.x - flight.x;
    const dy = lm.coord.y - flight.y;
    return {
      ...c,
      landmarkNameZh: lm.nameZh,
      landmarkNameEn: lm.nameEn,
      district: lm.district,
      sealGlyph: lm.sealGlyph,
      distanceKm: Math.round(coarsePxToKm(Math.hypot(dx, dy)) * 10) / 10,
      bearingRad: Math.atan2(dy, dx),
      isPrimary: primaryMarkerId === c.id,
    };
  });

  // Asymmetric HUD-safe insets so wide compass pills never clip edges or overlap HUD rails.
  const padTop = Math.min(148, Math.max(72, Math.round(viewportH * 0.2)));
  const padBottom = Math.min(104, Math.max(64, Math.round(viewportH * 0.14)));
  const padLeft = Math.min(132, Math.max(64, Math.round(viewportW * 0.16)));
  const padRight = Math.min(158, Math.max(72, Math.round(viewportW * 0.18)));
  const safeMinX = padLeft;
  const safeMaxX = Math.max(safeMinX + 40, viewportW - padRight);
  const safeMinY = padTop;
  const safeMaxY = Math.max(safeMinY + 40, viewportH - padBottom);
  const safeCx = (safeMinX + safeMaxX) * 0.5;
  const safeCy = (safeMinY + safeMaxY) * 0.5;
  const safeHalfW = (safeMaxX - safeMinX) * 0.5;
  const safeHalfH = (safeMaxY - safeMinY) * 0.5;

  const projectCompass = (wx: number, wy: number) => {
    const scr = camera.worldToScreen(wx, wy);
    const onScreen =
      scr.x >= safeMinX && scr.x <= safeMaxX && scr.y >= safeMinY && scr.y <= safeMaxY;
    let sx = scr.x;
    let sy = scr.y;
    if (!onScreen) {
      const angle = Math.atan2(scr.y - safeCy, scr.x - safeCx);
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const scaleX = Math.abs(cos) > 1e-4 ? safeHalfW / Math.abs(cos) : Infinity;
      const scaleY = Math.abs(sin) > 1e-4 ? safeHalfH / Math.abs(sin) : Infinity;
      const t = Math.min(scaleX, scaleY);
      sx = Math.max(safeMinX, Math.min(safeMaxX, safeCx + cos * t));
      sy = Math.max(safeMinY, Math.min(safeMaxY, safeCy + sin * t));
    }
    return { screenX: Math.round(sx), screenY: Math.round(sy), onScreen };
  };

  const compassTargets: CompassTarget[] = markers.map((m) => {
    const dx = m.coord.x - flight.x;
    const dy = m.coord.y - flight.y;
    const proj = projectCompass(m.coord.x, m.coord.y);
    return {
      contractId: m.id,
      landmarkId: m.landmarkId,
      nameZh: m.nameZh,
      nameEn: m.nameEn,
      tier: m.compassTier,
      condition: m.condition,
      distanceKm: Math.round(coarsePxToKm(Math.hypot(dx, dy)) * 10) / 10,
      bearingRad: Math.atan2(dy, dx),
      screenX: proj.screenX,
      screenY: proj.screenY,
      onScreen: proj.onScreen,
      isPrimary: m.isPrimary,
    };
  });

  const radarBlips = buildRadarBlips(director, progress, markers, expedition, courier);
  const speed01 = Math.max(0, Math.min(1.6, flight.speed / flight.effectiveStats.boostSpeed));

  let totalUpgrades = 0;
  for (const stacks of collectedUpgrades.values()) totalUpgrades += stacks;
  const { rank: aircraftRank, nextRankUpgradesNeeded } = computeAircraftRank(totalUpgrades);

  const feverThreshold = director.getFeverThreshold(modifiers);
  const { minAlt: minAltitude01, maxAlt: maxAltitude01 } = getUnlockedAltitudeBounds(
    flight.unlockedAltitudeRange
  );
  const lightningWarningActive = director.telegraphs.some(
    (t) => t.kind === 'lightning_strike' && !t.triggered
  );
  const crosswindWarningActive = director.telegraphs.some((t) => t.kind === 'crosswind_gust');

  return {
    status,
    mode,
    rules: director.rules,
    outcome: director.outcome,
    aircraftId: flight.aircraftId,
    activeAircraftId: flight.aircraftId,
    skinId: flight.skinId,
    aircraftCompositeLevel: getAircraftCompositeLevel(progress.economy, flight.aircraftId),
    isTrialAircraft: !isAircraftUnlocked(progress.economy, flight.aircraftId),
    expressDifficultyId:
      mode === 'express' && status !== 'title'
        ? director.getExpressDifficultyId()
        : progress.economy.selectedExpressDifficulty,
    flightModel: flight.flightModel,
    mechanicHud: buildFlightMechanicHud(flight),
    dailySeed: director.dailySeed,

    stage: { ...director.stage },
    actTransitionBanner: director.actTransitionBanner ? { ...director.actTransitionBanner } : null,
    dailyObjectives: director.dailyObjectives.map((o) => ({ ...o })),
    dailyMedal: director.dailyMedal,
    expeditionBeacons,
    expedition,
    courier,
    skywriting: director.getSkywritingState(),
    vaultsClaimed: director.vaultsClaimed,
    vaultStreak: director.vaultStreak,
    enclavesFound: director.enclavesFound.map((e) => ({ ...e })),
    canContinueEndless: status === 'summary' && director.canContinueEndless(),

    score: director.score,
    combo: director.combo,
    maxCombo: director.maxCombo,
    maxComboCap: director.getMaxComboCap(modifiers),
    comboTimer: director.comboTimer,
    comboTimerMax: director.getComboTimerMax(modifiers),
    feverActive: director.feverActive,
    feverThreshold,
    feverProgress01: Math.min(1, director.combo / Math.max(1, feverThreshold)),
    aircraftRank,
    nextRankUpgradesNeeded,
    deliveries: director.deliveries,
    deliveriesToNextDraft: director.deliveriesToNextDraft,
    distanceKm: Math.round(coarsePxToKm(flight.distancePx) * 10) / 10,
    durationSec: director.durationSec,
    clockSec: director.clockSec,
    clockUrgent: director.clockSec !== null && director.clockSec <= 15,

    playerCoord,
    heading: flight.heading,
    bank: flight.bank,
    bankAngle: flight.bankAngle,
    pitchAngle: flight.pitchAngle,
    altVelocity: flight.altVelocity,
    altTransitionPulse: flight.altTransitionPulse,
    speedKmh: speedToKmh(flight.speed),
    speed01,
    machFactor: Math.round(flight.machFactor * 100) / 100,
    gForce: Math.round(flight.gForce * 10) / 10,
    altitudeTier: flight.altitudeTier,
    altitude01: flight.altitude01,
    altitudeMeters: flight.altitudeMeters,
    minAltitude01,
    maxAltitude01,
    canUltraLow: flight.unlockedAltitudeRange.canUltraLow,
    canStratosphere: flight.unlockedAltitudeRange.canStratosphere,
    unlockedAltitudeRange: { ...flight.unlockedAltitudeRange },
    canPowerDive: flight.canPowerDive,
    powerDiveCooldown: Math.round(flight.powerDiveCooldown * 10) / 10,
    diveReady: flight.canPowerDive,
    diveSurgeTimer: getStatusEffectRemaining(flight.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE),
    boost: flight.boost,
    boostMax: flight.boostMax,
    boosting: flight.boosting,
    airbrakeActive: flight.airbrakeActive,
    skimmingWater: flight.skimmingWater,
    inThermal: flight.inThermal,
    inWindCorridor: flight.inWindCorridor,
    corridorNameZh: flight.corridorNameZh,
    hull: flight.hull,
    maxHull: flight.maxHull,
    invulnTimer: flight.invulnTimer,
    shields: flight.shields,
    maxShields: flight.maxShields,
    skill: { ...flight.skill },

    paintState: { ...paintState },

    weather: { ...director.weather },
    activeTelegraphsCount: director.telegraphs.length,
    lightningWarningActive,
    crosswindWarningActive,
    currentDistrict: tianjinRegion ? tianjinRegion.districtName : nearest.landmark.district,
    nearestLandmarkId: tianjinRegion ? null : nearest.distPx <= 320 ? nearest.landmark.id : null,
    nearestLandmarkNameZh: tianjinRegion
      ? tianjinRegion.regionLabel
      : nearest.distPx <= 320
        ? nearest.landmark.nameZh
        : null,
    nearestLandmarkNameEn: tianjinRegion
      ? tianjinRegion.regionLabelEn
      : nearest.distPx <= 320
        ? nearest.landmark.nameEn
        : null,
    activeContracts,
    primaryContract: activeContracts.find((c) => c.isPrimary) ?? activeContracts[0] ?? null,
    compassTargets,
    radarBlips,

    collectedUpgrades: Array.from(collectedUpgrades.entries()).map(([id, stacks]) => ({
      id,
      stacks,
    })),
    draftChoices: [...director.draftChoices],
    activeBanner: director.activeBanner ? { ...director.activeBanner } : null,
    stuntsThisRun: Array.from(director.stuntsInRun),
    stampsThisRun: Array.from(director.discoveredInRun),

    mapOverviewReady: p.mapOverviewReady ?? true,
    pointerSteerEnabled,
    postcard,
    progress: cloneProgress(progress),
  };
}

function buildRadarBlips(
  director: WorldDirector,
  progress: PersistedProgress,
  markers: readonly ModeMarker[],
  expedition: ExpeditionHudState | null,
  courier: CourierHudState | null
): RadarBlip[] {
  const blips: RadarBlip[] = [];
  const markerByLandmark = new Map(markers.map((m) => [m.landmarkId, m]));
  const discoveredSet = new Set(progress.discoveredLandmarks);
  const discoveredEnclaves = new Set(progress.discoveredEnclaves);

  for (const wz of WATER_ZONES) {
    blips.push({ id: wz.id, kind: 'water', coord: wz.coord });
  }
  for (const tz of THERMAL_ZONES) {
    blips.push({ id: tz.id, kind: 'thermal', coord: tz.coord });
  }
  for (const enc of BEIJING_ENCLAVES) {
    const found =
      discoveredEnclaves.has(enc.id) || director.enclaveSystem.hasDiscoveredInRun(enc.id);
    blips.push({
      id: enc.id,
      kind: found ? 'enclave_found' : 'enclave_hint',
      coord: enc.coord,
      label: found ? enc.sealGlyph : '?',
      discovered: found,
      color: enc.accentColor,
    });
  }
  for (const lm of LANDMARKS) {
    const marker = markerByLandmark.get(lm.id);
    if (marker) {
      blips.push({
        id: marker.id,
        kind: marker.radarKind,
        coord: marker.coord,
        label: marker.label ?? lm.sealGlyph,
        discovered: discoveredSet.has(lm.id),
        tier: marker.compassTier,
        vaultTier: marker.vaultTier,
        color: marker.color,
      });
    } else {
      blips.push({
        id: lm.id,
        kind: 'landmark',
        coord: lm.coord,
        label: lm.sealGlyph,
        discovered: discoveredSet.has(lm.id),
      });
    }
  }
  if (expedition) {
    const redSignalSet = new Set(expedition.redSignalCrateIds);
    for (const crate of expedition.crates) {
      if (crate.depleted) continue;
      blips.push({
        id: crate.id,
        kind: 'loot_crate',
        coord: crate.coord,
        color: redSignalSet.has(crate.id) ? '#FF4655' : CRATE_BY_TIER[crate.tier].accentColor,
      });
    }
    if (expedition.interactables) {
      for (const it of expedition.interactables) {
        if (it.used) continue;
        blips.push({
          id: it.id,
          kind: it.kind,
          coord: it.coord,
          label: it.kind === 'radar_relay' ? 'R' : it.kind === 'locked_vault' ? 'V' : '+',
          color: it.accentColor,
        });
      }
    }
    if (
      expedition.activeEvent &&
      (expedition.activeEvent.phase === 'preview' || expedition.activeEvent.phase === 'active')
    ) {
      blips.push({
        id: expedition.activeEvent.id,
        kind: 'world_event',
        coord: expedition.activeEvent.coord,
        label: expedition.activeEvent.titleZh.slice(0, 2),
        color: expedition.activeEvent.accentColor,
      });
    }
    for (const pt of expedition.extractionPoints) {
      const glyph =
        pt.kind === 'contested_flare'
          ? 'F'
          : pt.kind === 'smuggler_key'
            ? 'K'
            : pt.kind === 'lightweight_glider'
              ? 'L'
              : 'H';
      const color = pt.lockdownPaused
        ? '#7B889E'
        : pt.kind === 'contested_flare'
          ? '#FF8A54'
          : pt.kind === 'smuggler_key'
            ? pt.leverActivated
              ? '#38E8D8'
              : '#F5B82E'
            : pt.kind === 'lightweight_glider'
              ? '#1EE0C2'
              : pt.isOpen
                ? '#4CD98A'
                : '#F5B82E';
      blips.push({
        id: pt.id,
        kind: 'extract_point',
        coord: pt.coord,
        label: glyph,
        color,
      });
      if (pt.kind === 'smuggler_key' && !pt.leverActivated && pt.leverCoord) {
        blips.push({
          id: `${pt.id}_lever`,
          kind: 'extract_lever',
          coord: pt.leverCoord,
          label: '闸',
          color: '#38B8FF',
        });
      }
    }
    for (const bag of expedition.droppedBags) {
      blips.push({
        id: bag.id,
        kind: 'dropped_loot',
        coord: bag.coord,
        color: bag.hasRed ? '#FF4655' : '#F5B82E',
      });
    }
    for (const rival of expedition.rivals) {
      if (rival.behavior === 'downed') continue;
      const isHunter =
        rival.archetype === 'ace_hunter' ||
        rival.behavior === 'attacking' ||
        rival.behavior === 'telegraphing';
      blips.push({
        id: rival.id,
        kind: isHunter ? 'ai_hunter' : 'ai_rival',
        coord: rival.coord,
        color: isHunter ? '#FF4655' : '#FF5A4E',
      });
    }
  }
  if (courier) {
    for (let i = 0; i < courier.waypoints.length; i++) {
      const wp = courier.waypoints[i];
      blips.push({
        id: `cwp_${wp.id}`,
        kind: wp.kind === 'pickup' ? 'courier_pickup' : 'courier_dropoff',
        coord: wp.coord,
        label: `${i + 1}`,
        color: wp.kind === 'pickup' ? '#F5B82E' : '#4CD98A',
      });
    }
    for (const d of courier.depots) {
      blips.push({
        id: `cdep_${d.id}`,
        kind: 'courier_depot',
        coord: d.coord,
        label: '补',
        color: d.isReady ? '#38C8FF' : '#7B98A6',
      });
    }
  }
  for (const ent of director.entities) {
    if (ent.type === 'storm_cell') {
      blips.push({ id: `ent_${ent.id}`, kind: 'storm', coord: { x: ent.x, y: ent.y } });
    } else if (ent.type === 'slalom_gate') {
      blips.push({ id: `ent_${ent.id}`, kind: 'slalom', coord: { x: ent.x, y: ent.y } });
    }
  }
  for (const t of director.telegraphs) {
    if (t.kind === 'lightning_strike' && !t.triggered) {
      blips.push({ id: `tel_${t.id}`, kind: 'lightning', coord: { x: t.x, y: t.y } });
    }
  }
  return blips;
}
