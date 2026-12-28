/**
 * Mode 2 "全境寻珍 · 云端摸金撤离" World-Space Canvas Renderer.
 * Composites district effects (searchlights/lockdowns), asymmetric extraction pads,
 * interactables, crates/bags (`expeditionCrateRenderer.ts`), combat layers, rivals,
 * world events, scan arcs, and extraction beams in 3 z-layers.
 */

import { AI_RIVAL_COMBAT_BY_ID } from '../data/expeditionCombat';
import { AI_RIVAL_BY_ID } from '../data/expeditionZones';
import type { ExpeditionHudState } from '../game/types';
import {
  LOOT_RARITY_META,
  type ActiveExtractionPoint,
  type AircraftId,
  type AiRivalState,
  type WorldCoord,
} from '../types';
import {
  renderExpeditionCombatOverlayLayer,
  renderExpeditionCombatUnderLayer,
  type ExpeditionCombatRenderParams,
} from './expeditionCombatRenderer';
import {
  drawArcProgress,
  drawExpeditionDroppedBag,
  drawExpeditionLootCrate,
} from './expeditionCrateRenderer';
import {
  renderExpeditionDistrictEffects,
  renderExpeditionInteractablesLayer,
  renderExpeditionWorldEventLayer,
  type ExpeditionEffectsRenderParams,
} from './expeditionWorldEffects';
import {
  getAircraftShadowCanvas,
  getAircraftSprite,
  getEntityShadowCanvas,
  getEntitySprite,
} from './imageSprites';
import { BEIJING_PALETTE, getShadowTransform, hexToRgba } from './palette';
import type { WorldToScreenFn } from './vfx';

export interface ExpeditionWorldRenderParams {
  expedition: ExpeditionHudState;
  playerCoord: WorldCoord;
  playerHeading?: number;
  playerAlt01?: number;
  aircraftId?: AircraftId;
  w2s: WorldToScreenFn;
  zoom: number;
  cameraRoll: number;
  viewportW: number;
  viewportH: number;
  time: number;
  raidElapsedSec: number;
  shadowAlphaMul: number;
}

const inView = (x: number, y: number, w: number, h: number, pad: number) =>
  x >= -pad && x <= w + pad && y >= -pad && y <= h + pad;

function toEffectsParams(p: ExpeditionWorldRenderParams): ExpeditionEffectsRenderParams {
  return {
    expedition: p.expedition, playerCoord: p.playerCoord, w2s: p.w2s, zoom: p.zoom,
    cameraRoll: p.cameraRoll, viewportW: p.viewportW, viewportH: p.viewportH, time: p.time,
  };
}

function toCombatParams(p: ExpeditionWorldRenderParams): ExpeditionCombatRenderParams {
  return {
    expedition: p.expedition, playerCoord: p.playerCoord,
    playerHeading: p.playerHeading ?? -Math.PI * 0.5, playerAlt01: p.playerAlt01 ?? 0.25,
    aircraftId: p.aircraftId ?? 'swallow-kite', w2s: p.w2s, zoom: p.zoom,
    cameraRoll: p.cameraRoll, viewportW: p.viewportW, viewportH: p.viewportH, time: p.time,
  };
}

function drawGlow(ctx: CanvasRenderingContext2D, r0: number, r1: number, color: string, a0: number): void {
  const g = ctx.createRadialGradient(0, 0, r0, 0, 0, r1);
  g.addColorStop(0, hexToRgba(color, a0));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r1, 0, Math.PI * 2);
  ctx.fill();
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  textColor: string,
  borderColor: string,
  fontSize = 10
): void {
  ctx.save();
  ctx.font = `700 ${fontSize}px "JetBrains Mono", "PingFang SC", sans-serif`;
  const pw = ctx.measureText(text).width + 12;
  const ph = fontSize + 7;
  ctx.fillStyle = 'rgba(11, 16, 28, 0.84)';
  ctx.strokeStyle = hexToRgba(borderColor, 0.85);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x - pw * 0.5, y - ph * 0.5, pw, ph, ph * 0.5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

/** Layer 1 (under aircraft): Districts/searchlights, asymmetric extractions, interactables, crates, bags, combat under-layer. */
export function renderExpeditionGroundLayer(ctx: CanvasRenderingContext2D, p: ExpeditionWorldRenderParams): void {
  const { expedition, raidElapsedSec } = p;
  const fxParams = toEffectsParams(p);

  renderExpeditionDistrictEffects(ctx, fxParams);
  for (const pt of expedition.extractionPoints) {
    drawExtractionPad(ctx, pt, p, expedition.cargo.totalWeight, raidElapsedSec);
  }
  renderExpeditionInteractablesLayer(ctx, fxParams);

  const redSignals = expedition.redSignalCrateIds.length > 0 ? new Set(expedition.redSignalCrateIds) : null;
  for (const crate of expedition.crates) {
    drawExpeditionLootCrate(
      ctx,
      crate,
      p,
      expedition.scanState.activeCrateId === crate.id,
      Boolean(redSignals && !crate.depleted && redSignals.has(crate.id))
    );
  }
  for (const bag of expedition.droppedBags) drawExpeditionDroppedBag(ctx, bag, p);

  renderExpeditionCombatUnderLayer(ctx, toCombatParams(p));
}

function drawExtractionPad(
  ctx: CanvasRenderingContext2D,
  pt: ActiveExtractionPoint,
  p: ExpeditionWorldRenderParams,
  cargoWeightKg: number,
  raidElapsedSec: number
): void {
  const { w2s, zoom, viewportW, viewportH, time } = p;
  const pad = w2s(pt.coord.x, pt.coord.y);
  const radPx = Math.max(26, pt.radius * zoom);
  const needsLever = pt.kind === 'smuggler_key' && !pt.leverActivated;
  const overweight = pt.kind === 'lightweight_glider' && pt.maxCargoWeight != null && cargoWeightKg > pt.maxCargoWeight;
  const flareWaiting = pt.kind === 'contested_flare' && pt.flareActive && (pt.flareCountdownSec ?? 0) > 0;
  const paused = Boolean(pt.lockdownPaused);
  const openReady = pt.isOpen && !needsLever && !overweight && !flareWaiting && !paused;

  const primary = paused
    ? '#7B889E'
    : overweight || flareWaiting
      ? '#FF6B4A'
      : pt.kind === 'contested_flare'
        ? '#FF8A54'
        : pt.kind === 'smuggler_key'
          ? (openReady ? '#38E8D8' : '#F5B82E')
          : pt.kind === 'lightweight_glider'
            ? '#1EE0C2'
            : (openReady ? '#4CD98A' : '#F5B82E');

  if (needsLever && pt.leverCoord) {
    const lev = w2s(pt.leverCoord.x, pt.leverCoord.y);
    if (
      Math.max(pad.x, lev.x) >= -80 && Math.min(pad.x, lev.x) <= viewportW + 80 &&
      Math.max(pad.y, lev.y) >= -80 && Math.min(pad.y, lev.y) <= viewportH + 80
    ) {
      ctx.save();
      ctx.strokeStyle = hexToRgba('#38E8D8', 0.6);
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.lineDashOffset = -time * 28;
      ctx.beginPath();
      ctx.moveTo(lev.x, lev.y);
      ctx.lineTo(pad.x, pad.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
    if (inView(lev.x, lev.y, viewportW, viewportH, 80)) {
      const lp = 0.5 + 0.5 * Math.sin(time * 5.2);
      ctx.save();
      ctx.translate(lev.x, lev.y);
      ctx.strokeStyle = hexToRgba('#38B8FF', 0.8 + lp * 0.2);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, 18 + lp * 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#38E8D8';
      ctx.strokeStyle = '#091018';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -11); ctx.lineTo(11, 0); ctx.lineTo(0, 11); ctx.lineTo(-11, 0); ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      drawPill(ctx, lev.x, lev.y + 22, '暗巷拉闸', '#C8FFF6', '#38E8D8');
    }
  }

  if (!inView(pad.x, pad.y, viewportW, viewportH, radPx + 100)) return;
  const pulse = 0.5 + 0.5 * Math.sin(time * (flareWaiting ? 8.0 : openReady ? 4.2 : 2.6));
  ctx.save();
  ctx.translate(pad.x, pad.y);
  drawGlow(ctx, radPx * 0.15, radPx * 1.22, primary, openReady ? 0.34 : 0.22);
  const sprite = getEntitySprite('extract-helipad');
  const sz = Math.max(46, Math.min(180, radPx * 1.42));
  if (sprite) {
    ctx.globalAlpha = paused ? 0.35 : openReady ? 0.94 : 0.72;
    ctx.drawImage(sprite, -sz * 0.5, -sz * 0.5, sz, sz);
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = hexToRgba(primary, 0.22);
    ctx.beginPath();
    ctx.arc(0, 0, sz * 0.42, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = hexToRgba(primary, 0.78 + pulse * 0.2);
  ctx.lineWidth = openReady || flareWaiting ? 2.8 : 2.0;
  ctx.setLineDash(openReady ? [12, 6] : [5, 6]);
  ctx.beginPath();
  ctx.arc(0, 0, radPx * (0.96 + pulse * 0.04), time * 0.7, time * 0.7 + Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  const rem = Math.max(0, Math.ceil(pt.openAfterSec - raidElapsedSec));
  const tag = paused
    ? '封锁暂闭'
    : flareWaiting
      ? `信号坚守 ${Math.ceil(pt.flareCountdownSec ?? 0)}s`
      : needsLever
        ? '密钥/拉闸'
        : !pt.isOpen && rem > 0
          ? `${rem}s 开放`
          : pt.kind === 'lightweight_glider' && pt.maxCargoWeight != null
            ? `≤${pt.maxCargoWeight}kg`
            : pt.kind === 'contested_flare'
              ? '信号强撤'
              : pt.kind === 'smuggler_key'
                ? '静默快撤'
                : '安全走廊';
  drawPill(ctx, pad.x, pad.y + radPx * 0.78 + 8, `${pt.nameZh} · ${tag}`, openReady ? '#C8FFE0' : '#FFE48F', primary);
}

/** Layer 2 (aircraft layer): AI rivals, world event convoy, and player stealth/heat aura. */
export function renderExpeditionRivalsLayer(ctx: CanvasRenderingContext2D, p: ExpeditionWorldRenderParams): void {
  const { expedition, w2s, cameraRoll, viewportW, viewportH, time, shadowAlphaMul } = p;
  for (const rival of expedition.rivals) {
    const scr = w2s(rival.coord.x, rival.coord.y);
    const isHostile =
      rival.archetype === 'ace_hunter' ||
      rival.behavior === 'attacking' ||
      rival.behavior === 'telegraphing';
    if (inView(scr.x, scr.y, viewportW, viewportH, 100)) {
      drawAiRival(ctx, rival, scr.x, scr.y, cameraRoll, time, shadowAlphaMul, isHostile);
    }
  }
  renderExpeditionWorldEventLayer(ctx, toEffectsParams(p));
}

function drawAiRival(
  ctx: CanvasRenderingContext2D,
  rival: AiRivalState,
  sx: number,
  sy: number,
  cameraRoll: number,
  time: number,
  shadowAlphaMul: number,
  isHostile: boolean
): void {
  const isAce = rival.archetype === 'ace_hunter' || rival.spritePath.includes('hunter-interceptor');
  const profile = AI_RIVAL_COMBAT_BY_ID[rival.profileId] ?? AI_RIVAL_BY_ID[rival.profileId];
  const rot = rival.headingRad - cameraRoll + Math.PI * 0.5;
  const sz = (isAce ? 54 : rival.archetype === 'gunship' ? 52 : 46) * (0.9 + Math.min(1, rival.altNorm) * 0.22);

  if (rival.behavior === 'downed') {
    const fade = Math.min(1, Math.max(0.12, rival.respawnTimerSec / 18));
    ctx.save();
    ctx.translate(sx, sy);
    for (let i = 0; i < 3; i++) {
      const ph = (time * 0.8 + i * 0.33) % 1;
      ctx.fillStyle = `rgba(90, 96, 112, ${(1 - ph) * 0.38 * fade})`;
      ctx.beginPath();
      ctx.arc(Math.cos(i * 2.2) * 8, -ph * 26, 6 + ph * 11, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  const sprite = isAce
    ? getEntitySprite('hunter-interceptor')
    : (profile ? getAircraftSprite(profile.aircraftId) : null) ?? getEntitySprite('hunter-interceptor');
  const shadow = isAce
    ? getEntityShadowCanvas('hunter-interceptor')
    : (profile ? getAircraftShadowCanvas(profile.aircraftId) : null) ?? getEntityShadowCanvas('hunter-interceptor');
  const sh = getShadowTransform(rival.altNorm, 1.0);
  if (shadow) {
    ctx.save();
    ctx.translate(sx + sh.dx, sy + sh.dy);
    ctx.rotate(rot);
    ctx.globalAlpha = sh.alpha * shadowAlphaMul;
    const ssz = sz * sh.scale;
    ctx.drawImage(shadow, -ssz * 0.5, -ssz * 0.5, ssz, ssz);
    ctx.restore();
  }

  ctx.save();
  ctx.translate(sx, sy);
  const pulse = 0.5 + 0.5 * Math.sin(time * 8.5);
  if (rival.stunTimerSec > 0) {
    drawGlow(ctx, sz * 0.14, sz * 0.78, '#38E8D8', 0.42);
  } else if (isHostile || isAce) {
    drawGlow(ctx, sz * 0.14, sz * 0.85, '#FF4655', isHostile ? 0.38 + pulse * 0.2 : 0.24);
  } else {
    drawGlow(ctx, sz * 0.14, sz * 0.68, '#FF5A4E', 0.16);
  }

  // Persistent crimson hostile base ring so all rivals are unmistakably enemies
  ctx.strokeStyle =
    rival.stunTimerSec > 0
      ? hexToRgba('#38E8D8', 0.78)
      : hexToRgba(isHostile || isAce ? '#FF4655' : '#FF5A4E', isHostile || isAce ? 0.68 + pulse * 0.26 : 0.56);
  ctx.lineWidth = isHostile || isAce ? 2.1 : 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, sz * 0.5, 0, Math.PI * 2);
  ctx.stroke();

  if (rival.carryingRed) {
    ctx.strokeStyle = hexToRgba('#F5B82E', 0.85);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.arc(0, 0, sz * 0.59, time * 1.4, time * 1.4 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.rotate(rot);
  if (sprite) {
    ctx.drawImage(sprite, -sz * 0.5, -sz * 0.5, sz, sz);
  } else {
    ctx.fillStyle = isHostile ? '#FF4655' : '#FF5A4E';
    ctx.strokeStyle = BEIJING_PALETTE.inkOutline;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, -sz * 0.42); ctx.lineTo(sz * 0.34, sz * 0.36); ctx.lineTo(0, sz * 0.18); ctx.lineTo(-sz * 0.34, sz * 0.36); ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Sharp nose red chevron indicator (distinguishes player-model rivals immediately)
  const tipY = -sz * 0.56;
  ctx.fillStyle = isHostile || isAce ? '#FF4655' : '#FF5A4E';
  ctx.strokeStyle = '#091018';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(0, tipY - 5);
  ctx.lineTo(5.5, tipY + 3.5);
  ctx.lineTo(0, tipY + 1);
  ctx.lineTo(-5.5, tipY + 3.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Layer 3 (top world overlay): Combat overlay (projectiles/flares/HP bars), scan arc, extraction beams, alert vignette. */
export function renderExpeditionOverlayLayer(ctx: CanvasRenderingContext2D, p: ExpeditionWorldRenderParams): void {
  const { expedition, w2s, zoom, viewportW, viewportH, time } = p;

  renderExpeditionCombatOverlayLayer(ctx, toCombatParams(p));

  const { scanState } = expedition;
  if (scanState.activeCrateId && scanState.progress01 > 0.005) {
    const crate = expedition.crates.find((c) => c.id === scanState.activeCrateId);
    const scr = crate ? w2s(crate.coord.x, crate.coord.y) : null;
    if (scr && inView(scr.x, scr.y, viewportW, viewportH, 120)) {
      const prog = Math.max(0, Math.min(1, scanState.progress01));
      const r = Math.max(28, 34 * Math.max(0.9, zoom * 0.56));
      const rare = scanState.currentRarity;
      const isRed = rare === 'red' && prog > 0.28;
      const isGold = rare === 'gold' && prog > 0.34;
      const col = isRed
        ? (Math.sin(time * 14) > 0 ? '#FF4655' : '#F5B82E')
        : isGold ? '#F5B82E' : rare === 'purple' && prog > 0.45 ? '#B86BFF' : '#38E8D8';
      ctx.save();
      ctx.translate(scr.x, scr.y);
      if (isRed || isGold) {
        const p01 = 0.5 + 0.5 * Math.sin(time * (isRed ? 13 : 8));
        ctx.strokeStyle = hexToRgba(col, 0.32 + p01 * 0.42);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(0, 0, r + 6 + p01 * 8, 0, Math.PI * 2);
        ctx.stroke();
      }
      const endA = drawArcProgress(ctx, r, prog, col, 6, 4.2);
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(Math.cos(endA) * r, Math.sin(endA) * r, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      drawPill(ctx, scr.x, scr.y - r - 12, `搜索 ${scanState.totalRevealed}/${scanState.totalSlots}`, '#FFFFFF', col);
    }
  }

  for (const pt of expedition.extractionPoints) {
    if (pt.hoverProgressSec <= 0.01) continue;
    const scr = w2s(pt.coord.x, pt.coord.y);
    const radPx = Math.max(30, pt.radius * zoom * 0.76);
    if (!inView(scr.x, scr.y, viewportW, viewportH, radPx + 360)) continue;
    const prog01 = Math.max(0, Math.min(1, pt.hoverProgressSec / Math.max(0.1, pt.hoverDurationSec)));
    const beamH = 220 + prog01 * 140;
    const beamW = Math.max(18, radPx * (0.45 + prog01 * 0.35));

    ctx.save();
    ctx.translate(scr.x, scr.y);
    const bg = ctx.createLinearGradient(0, 0, 0, -beamH);
    bg.addColorStop(0, hexToRgba('#4CD98A', 0.65 + prog01 * 0.25));
    bg.addColorStop(0.5, hexToRgba('#F5B82E', 0.34 + prog01 * 0.22));
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-beamW, 0); ctx.lineTo(-beamW * 0.4, -beamH); ctx.lineTo(beamW * 0.4, -beamH); ctx.lineTo(beamW, 0); ctx.closePath();
    ctx.fill();

    const spine = ctx.createLinearGradient(0, 0, 0, -beamH * 0.92);
    spine.addColorStop(0, 'rgba(255, 252, 224, 0.95)');
    spine.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.strokeStyle = spine;
    ctx.lineWidth = Math.max(3, beamW * 0.16);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -beamH * 0.92);
    ctx.stroke();

    drawArcProgress(ctx, radPx, prog01, prog01 > 0.75 ? '#F5B82E' : '#4CD98A', 7, 5);
    ctx.restore();
    drawPill(ctx, scr.x, scr.y - radPx - 14, `撤离中 ${Math.max(0, pt.hoverDurationSec - pt.hoverProgressSec).toFixed(1)}s`, '#E9FFF5', '#4CD98A', 11);
  }

  if (expedition.bountyActive || expedition.heat?.tier === 'red_alert') {
    const g = ctx.createRadialGradient(
      viewportW * 0.5, viewportH * 0.5, Math.min(viewportW, viewportH) * 0.36,
      viewportW * 0.5, viewportH * 0.5, Math.hypot(viewportW, viewportH) * 0.56
    );
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, hexToRgba(LOOT_RARITY_META.red.color, 0.15 + 0.06 * Math.sin(time * 6.4)));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, viewportW, viewportH);
  }
}
