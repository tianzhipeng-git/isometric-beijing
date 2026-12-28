/**
 * Scene rendering pass for Sky Beijing:
 * composites DZI MapRenderer, organic curved wind corridors, persistent Sky-Canvas
 * contrail paintings, thermal columns, Enclave mystery portals, Expedition Sky Vault
 * beacons, telegraphed hazards, stratosphere cloud deck, altitude-sorted world entities
 * (incl. seeded procedural cumulonimbus storms), banked/pitched aircraft with bespoke
 * palette-matched exhaust, and snow/stratosphere/Power-Dive screen FX.
 */

import {
  renderCourierOverlayLayer,
  renderCourierWorld,
  type CourierWorldRenderParams,
} from '../art/courierRenderer';
import {
  renderExpeditionGroundLayer,
  renderExpeditionOverlayLayer,
  renderExpeditionRivalsLayer,
  type ExpeditionWorldRenderParams,
} from '../art/expeditionRenderer';
import { getSkyProfile, lerpColor, lerpSkyProfile } from '../art/palette';
import { drawAircraft, drawWorldEntity } from '../art/pixelSprites';
import { renderSkyCanvasStrokes } from '../art/skyCanvasRenderer';
import { type VfxSystem, type WorldToScreenFn } from '../art/vfx';
import { drawParallaxAtmosphereLayer } from '../art/weatherVfx';
import { drawOrganicWindCorridor } from '../art/windStreamRenderer';
import {
  drawEnhancedAircraft,
  drawEnhancedWorldEntity,
  drawHazardTelegraph,
} from '../art/worldSprites';
import {
  drawEnclaveMysteryPortal,
  drawExpeditionVaultBeacon,
  drawThermalColumn,
} from '../art/zoneMarkers';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { getEntityDef } from '../data/entities';
import { resolveSkin } from '../data/skins';
import {
  BEIJING_ENCLAVES,
  LANDMARK_BY_ID,
  THERMAL_ZONES,
  WIND_CORRIDORS,
} from '../data/landmarks';
import type { FlightCamera } from '../engine/camera';
import { ATMOSPHERE_PRESETS, type AtmosphereStyle, type MapRenderer } from '../engine/mapRenderer';
import type { PaintStroke, UpgradeEffects, WeatherPhase } from '../types';
import type { FlightState } from './physics';
import { STATUS_EFFECT_IDS, getStatusEffectRemaining, hasStatusEffect } from './statusEffects';
import {
  dispatchFlightEventFx,
  dispatchWorldEventFx,
  type WorldEventFxResult,
} from './sceneFxDispatch';
import type { GameStatus } from './types';
import type { WorldDirector } from './worldDirector';

export { dispatchFlightEventFx, dispatchWorldEventFx, type WorldEventFxResult };

export interface SceneRenderParams {
  ctx: CanvasRenderingContext2D;
  camera: FlightCamera;
  mapRenderer: MapRenderer;
  vfx: VfxSystem;
  flight: FlightState;
  director: WorldDirector;
  modifiers: UpgradeEffects;
  status: GameStatus;
  elapsedSec: number;
  damageFlash: number;
  viewportW: number;
  viewportH: number;
  dpr: number;
  paintStrokes?: readonly PaintStroke[];
}

function interpolateMapAtmosphere(
  from: WeatherPhase,
  to: WeatherPhase,
  blend: number
): AtmosphereStyle {
  const a = ATMOSPHERE_PRESETS[from] ?? ATMOSPHERE_PRESETS.noon;
  const b = ATMOSPHERE_PRESETS[to] ?? ATMOSPHERE_PRESETS.noon;
  const t = Math.max(0, Math.min(1, blend));
  if (t <= 0.001) return a;
  if (t >= 0.999) return b;
  return {
    backdropColor: lerpColor(a.backdropColor, b.backdropColor, t),
    tintColor: lerpColor(a.tintColor, b.tintColor, t),
    tintAlpha: a.tintAlpha + (b.tintAlpha - a.tintAlpha) * t,
    tintComposite: t < 0.5 ? a.tintComposite : b.tintComposite,
    hazeColor: lerpColor(a.hazeColor, b.hazeColor, t),
    hazeMaxAlpha: a.hazeMaxAlpha + (b.hazeMaxAlpha - a.hazeMaxAlpha) * t,
    cloudShadowAlpha: a.cloudShadowAlpha + (b.cloudShadowAlpha - a.cloudShadowAlpha) * t,
    cloudSpeedX: a.cloudSpeedX + (b.cloudSpeedX - a.cloudSpeedX) * t,
    cloudSpeedY: a.cloudSpeedY + (b.cloudSpeedY - a.cloudSpeedY) * t,
    vignetteColor: lerpColor(a.vignetteColor, b.vignetteColor, t),
    vignetteAlpha: a.vignetteAlpha + (b.vignetteAlpha - a.vignetteAlpha) * t,
  };
}

export function renderGameScene(p: SceneRenderParams): void {
  const {
    ctx, camera, mapRenderer, vfx, flight, director, modifiers, status,
    elapsedSec, damageFlash, viewportW, viewportH, dpr, paintStrokes,
  } = p;
  const weather = director.weather;
  const skyProfile = lerpSkyProfile(getSkyProfile(weather.phase), getSkyProfile(weather.nextPhase), weather.blend);

  const blendedMapAtmo = interpolateMapAtmosphere(weather.phase, weather.nextPhase, weather.blend);
  mapRenderer.render(ctx, camera, {
    altitude: flight.altitude01,
    elapsedTime: elapsedSec,
    atmosphere: weather.phase,
    atmosphereOverride: blendedMapAtmo,
    dpr,
  });

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const w2s: WorldToScreenFn = (wx: number, wy: number) => camera.worldToScreen(wx, wy);

  // 1. Organic Curved Wind Corridors
  for (const corridor of WIND_CORRIDORS) {
    if (corridor.points.length < 2) continue;
    const scrPts = corridor.points.map((pt) => w2s(pt.x, pt.y));
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const sp of scrPts) {
      if (sp.x < minX) minX = sp.x;
      if (sp.x > maxX) maxX = sp.x;
      if (sp.y < minY) minY = sp.y;
      if (sp.y > maxY) maxY = sp.y;
    }
    const pad = Math.max(90, corridor.halfWidth * camera.zoom + 40);
    if (maxX < -pad || minX > viewportW + pad || maxY < -pad || minY > viewportH + pad) continue;
    drawOrganicWindCorridor(
      ctx,
      scrPts,
      corridor.halfWidth * camera.zoom,
      elapsedSec,
      corridor.bidirectional,
      corridor.accentColor
    );
  }

  // 2. Persistent Free-Flight Sky-Canvas Contrail Painting (World-Space)
  if (paintStrokes && paintStrokes.length > 0) {
    renderSkyCanvasStrokes(ctx, paintStrokes, {
      worldToScreen: w2s,
      zoom: camera.zoom,
      viewportW,
      viewportH,
      time: elapsedSec,
    });
  }

  // 3. Thermal Columns
  for (const tz of THERMAL_ZONES) {
    const scr = w2s(tz.coord.x, tz.coord.y);
    const r = tz.radius * camera.zoom;
    if (scr.x + r < -40 || scr.x - r > viewportW + 40 || scr.y + r < -40 || scr.y - r > viewportH + 40) continue;
    drawThermalColumn(ctx, scr.x, scr.y, r, elapsedSec, flight.inThermal);
  }

  // 4. Beijing Enclave Mystery Portals (SE detached islands)
  for (const enclave of BEIJING_ENCLAVES) {
    const scr = w2s(enclave.coord.x, enclave.coord.y);
    const r = Math.max(28, Math.min(180, enclave.radius * camera.zoom * 0.52));
    if (scr.x + r < -80 || scr.x - r > viewportW + 80 || scr.y + r < -80 || scr.y - r > viewportH + 80) continue;
    const discovered = director.enclaveSystem.hasDiscoveredInRun(enclave.id);
    drawEnclaveMysteryPortal(ctx, scr.x, scr.y, r, elapsedSec, discovered, enclave.nameZh);
  }

  // 5. Telegraphed Hazards (Lightning warning reticles & Organic Crosswind Gust fronts)
  for (const telegraph of director.telegraphs) {
    drawHazardTelegraph(ctx, telegraph, w2s, camera.zoom, elapsedSec);
  }

  // 6. Lower-Layer Parallax Stratosphere Cloud Deck & Airflow Streaks (zero flat white ovals!)
  drawParallaxAtmosphereLayer(ctx, {
    camX: camera.x, camY: camera.y, vx: flight.vx, vy: flight.vy, zoom: camera.zoom,
    viewportW, viewportH, time: elapsedSec, altitude01: flight.altitude01,
    profile: skyProfile, layer: 'under', suppressStreaks: status !== 'playing',
  });

  // 7. Polymorphic Mode Objective Markers (Delivery Beacons, Sky Vaults, etc.)
  const expeditionState = status !== 'title' ? director.getExpeditionState({ x: flight.x, y: flight.y }) : null;
  const expeditionRenderParams: ExpeditionWorldRenderParams | null = expeditionState
    ? {
        expedition: expeditionState,
        playerCoord: { x: flight.x, y: flight.y },
        playerHeading: flight.heading,
        playerAlt01: flight.altitude01,
        aircraftId: flight.aircraftId,
        w2s,
        zoom: camera.zoom,
        cameraRoll: camera.roll,
        viewportW,
        viewportH,
        time: elapsedSec,
        raidElapsedSec: director.durationSec,
        shadowAlphaMul: skyProfile.shadowAlphaMul,
      }
    : null;

  const courierState = status !== 'title' ? director.getCourierState({ x: flight.x, y: flight.y }) : null;
  const courierRenderParams: CourierWorldRenderParams | null = courierState
    ? {
        courier: courierState,
        playerCoord: { x: flight.x, y: flight.y },
        w2s,
        zoom: camera.zoom,
        viewportW,
        viewportH,
        time: elapsedSec,
        altitude01: flight.altitude01,
      }
    : null;

  if (status !== 'title') {
    const markers = director.getMarkers({ x: flight.x, y: flight.y });
    for (const marker of markers) {
      if (
        marker.visual === 'extract_point' ||
        marker.visual === 'extract_lever' ||
        marker.visual === 'loot_crate' ||
        marker.visual === 'courier_pickup' ||
        marker.visual === 'courier_dropoff' ||
        marker.visual === 'courier_depot'
      ) {
        continue;
      }
      const scr = w2s(marker.coord.x, marker.coord.y);
      const r = marker.radius * (1 + modifiers.deliveryRadiusMult) * camera.zoom;
      if (marker.visual === 'vault_beacon') {
        if (scr.x + r < -100 || scr.x - r > viewportW + 100 || scr.y + r < -100 || scr.y - r > viewportH + 260) continue;
        drawExpeditionVaultBeacon(
          ctx,
          scr.x,
          scr.y,
          Math.max(24, r),
          marker.vaultTier ?? 'core',
          elapsedSec,
          marker.badgeText ?? ''
        );
      } else {
        if (scr.x + r < -80 || scr.x - r > viewportW + 80 || scr.y + r < -80 || scr.y - r > viewportH + 80) continue;
        drawWorldEntity(ctx, 'delivery_beacon', scr.x, scr.y, elapsedSec, {
          radiusPx: Math.max(24, r),
          scale: Math.max(0.88, Math.min(1.38, camera.zoom * 0.56)),
          urgent: Boolean(marker.urgent),
          color: marker.color,
        });
      }
    }
  }

  if (expeditionRenderParams) {
    renderExpeditionGroundLayer(ctx, expeditionRenderParams);
  }
  if (courierRenderParams) {
    renderCourierWorld(ctx, courierRenderParams);
  }

  // 8. Altitude-sorted world entities (Procedural seeded storms + Nano Banana PNGs)
  const below: typeof director.entities = [];
  const above: typeof director.entities = [];
  for (const ent of director.entities) {
    if (ent.altitude01 <= flight.altitude01 + 0.08) below.push(ent);
    else above.push(ent);
  }

  const drawEntityList = (list: typeof director.entities) => {
    for (const ent of list) {
      const def = getEntityDef(ent.type, ent.isSkyCache);
      const scr = w2s(ent.x, ent.y);
      const pad = def.visual.cullPad;
      if (scr.x < -pad || scr.x > viewportW + pad || scr.y < -pad || scr.y > viewportH + pad) continue;
      const altDiff = Math.abs(ent.altitude01 - flight.altitude01);
      const sameBand = altDiff <= (def.capabilities.altTolerance ?? 0.28);
      // Continuous smoothstep alpha instead of binary 1.0/0.48 pop when climbing/diving
      const tAlpha = Math.max(0, Math.min(1, (0.42 - altDiff) / 0.28));
      const smoothBand = tAlpha * tAlpha * (3 - 2 * tAlpha);
      let lifeAlpha = 1;
      if (ent.maxAge !== undefined && (def.spawn.fadeInSec || def.spawn.fadeOutSec)) {
        const fi = def.spawn.fadeInSec ? Math.max(0, Math.min(1, ent.age / (def.spawn.fadeInSec + 0.7))) : 1;
        const fo = def.spawn.fadeOutSec ? Math.max(0, Math.min(1, (ent.maxAge - ent.age) / (def.spawn.fadeOutSec + 1.0))) : 1;
        const sFi = fi * fi * (3 - 2 * fi);
        const sFo = fo * fo * (3 - 2 * fo);
        lifeAlpha = Math.min(sFi, sFo);
      }
      const alpha = (0.44 + 0.56 * smoothBand) * lifeAlpha;
      if (alpha <= 0.01) continue;
      const scale = Math.max(0.72, Math.min(1.48, camera.zoom * 0.48)) * (0.85 + Math.min(1.2, ent.altitude01) * 0.26);
      drawEnhancedWorldEntity(ctx, ent.type, scr.x, scr.y, elapsedSec, {
        scale,
        heading: ent.heading,
        altitude01: ent.altitude01,
        sameBand,
        alpha,
        seed: ent.seed,
        isSkyCache: ent.isSkyCache || ent.type === 'sky_cache',
        radiusPx: def.visual.customRender === 'storm_cell' ? Math.max(16, ent.radius * camera.zoom * 1.15) : undefined,
        fallbackDraw: () =>
          drawWorldEntity(ctx, ent.type, scr.x, scr.y, elapsedSec, {
            scale,
            heading: ent.heading,
            altitude01: ent.altitude01,
            alpha,
          }),
      });
    }
  };

  drawEntityList(below);

  // 9. World VFX (tapered contrails, shockwaves, lightning bolts, chain-zaps, rooftop sparks, water wake)
  vfx.renderWorldEffects(ctx, w2s, camera.zoom);

  if (expeditionRenderParams) {
    renderExpeditionRivalsLayer(ctx, expeditionRenderParams);
  }

  // 10. Player Aircraft (2.5D Banking + Climb/Dive Pitch + Bespoke Palette-Matched Exhaust)
  const diveSurgeRem = getStatusEffectRemaining(flight.activeEffects, STATUS_EFFECT_IDS.DIVE_SURGE);
  const waterExitSurging = hasStatusEffect(flight.activeEffects, STATUS_EFFECT_IDS.WATER_EXIT_SURGE);
  const playerScr = w2s(flight.x, flight.y);
  const blinkHide = flight.damageBlinkTimer > 0 && Math.floor(elapsedSec * 16) % 2 === 0;
  if (!blinkHide) {
    const activeSkill = flight.skill.isActive ? flight.skill.id : null;
    const rt = flight.modelRuntime;
    drawEnhancedAircraft(ctx, {
      aircraftId: flight.aircraftId,
      skinId: flight.skinId,
      flightModel: flight.flightModel,
      x: playerScr.x,
      y: playerScr.y,
      heading: flight.heading - camera.roll,
      bank: flight.bankAngle,
      altitude01: flight.altitude01,
      pitchAngle: flight.pitchAngle,
      altVelocity: flight.altVelocity,
      altTransitionPulse: flight.altTransitionPulse,
      visualSlipAngle: flight.visualSlipAngle,
      mechanicCharge01: flight.mechanicCharge01,
      mechanicStage: flight.mechanicStage,
      mechanicActive: flight.mechanicActive,
      wingFlapPhase: flight.wingFlapPhase,
      rotorSpinRad: flight.rotorSpinRad,
      hoverFactor01: flight.hoverFactor01,
      speedShieldActive: flight.invulnTimer > 0 && flight.damageBlinkTimer <= 0 && !flight.skill.isActive,
      slingshotActive: flight.flightModel === 'drift_slingshot' && rt.slingshotTimer > 0,
      rocketCharging: flight.flightModel === 'pulse_ballistic' && rt.rocketCharging,
      rocketCharge01: rt.rocketCharge01,
      rocketBlastTimer: rt.rocketBlastTimer,
      rocketBlastPower: rt.rocketBlastPower,
      flapStrokeActive: flight.flightModel === 'ornithopter' && rt.flapStrokeTimer > 0,
      kunpengActive: flight.flightModel === 'ornithopter' && rt.kunpengBurstTimer > 0,
      time: elapsedSec,
      boosting: flight.boosting,
      airbraking: flight.airbrakeActive,
      diveSurging: diveSurgeRem > 0,
      powerDiving: flight.powerDiveActive,
      machFactor: flight.machFactor,
      shields: flight.shields,
      rank: director.aircraftRank,
      activeSkill,
      skillProgress01:
        flight.skill.activeDuration > 0
          ? Math.max(0, Math.min(1, 1 - flight.skill.activeRemaining / flight.skill.activeDuration))
          : 0,
      magnetRadiusPx: modifiers.magnetTetherRadius > 0 ? modifiers.magnetTetherRadius * camera.zoom : 0,
      scale: 1.16,
      shadowAlphaMul: skyProfile.shadowAlphaMul,
      fallbackDraw: () =>
        drawAircraft(ctx, {
          aircraftId: flight.aircraftId,
          skinId: flight.skinId,
          x: playerScr.x,
          y: playerScr.y,
          heading: flight.heading - camera.roll,
          bank: flight.bankAngle,
          altitude01: flight.altitude01,
          time: elapsedSec,
          boosting: flight.boosting,
          diveSurging: diveSurgeRem > 0,
          shieldActive: flight.shields > 0,
          scale: 1.16,
          shadowAlphaMul: skyProfile.shadowAlphaMul,
        }),
    });
  }

  drawEntityList(above);

  if (expeditionRenderParams) {
    renderExpeditionOverlayLayer(ctx, expeditionRenderParams);
  }
  if (courierRenderParams) {
    renderCourierOverlayLayer(ctx, courierRenderParams);
  }

  // 11. Upper-Layer High-Parallax Wind Streaks (active flight only, keeps Title crisp)
  if (status === 'playing') {
    drawParallaxAtmosphereLayer(ctx, {
      camX: camera.x, camY: camera.y, vx: flight.vx, vy: flight.vy, zoom: camera.zoom,
      viewportW, viewportH, time: elapsedSec, altitude01: flight.altitude01,
      profile: skyProfile, layer: 'over',
    });
  }

  // 12. Floating popups & screen-space snow / stratosphere / Power Dive / speedline overlays
  vfx.renderPopups(ctx, w2s);

  const craft = AIRCRAFT_BY_ID[flight.aircraftId];
  const playerSkin = resolveSkin(flight.aircraftId, flight.skinId);
  const powerDiveIntensity = flight.powerDiveActive
    ? 1.0
    : diveSurgeRem > 0
      ? Math.min(0.75, diveSurgeRem * 0.4)
      : 0;
  vfx.renderScreenEffects(ctx, viewportW, viewportH, {
    speed01: Math.min(1.4, flight.speed / craft.handling.stats.boostSpeed),
    altitude01: flight.altitude01,
    boosting: flight.boosting || diveSurgeRem > 0 || waterExitSurging,
    skimmingWater: flight.skimmingWater,
    damageFlash,
    lightningFlash: weather.lightningFlash,
    combo: director.combo,
    time: elapsedSec,
    profile: skyProfile,
    inWindCorridor: flight.inWindCorridor,
    machFactor: flight.machFactor,
    feverActive: director.feverActive || flight.feverActive,
    activeSkill: flight.skill.isActive ? flight.skill.id : null,
    activeSkillRimColor: flight.skill.isActive ? playerSkin.vfx?.skillColor : undefined,
    suppressSpeedlines: status !== 'playing',
    windX: weather.windX,
    windY: weather.windY,
    camX: camera.x,
    camY: camera.y,
    powerDiveIntensity,
  });

  ctx.restore();
}
