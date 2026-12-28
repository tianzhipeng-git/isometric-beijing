/**
 * Mode 2 Expedition World-Space Aerial Combat Renderer.
 * Draws player aiming cone & lock reticle, enemy attack telegraphs (flak cones,
 * strafe corridors, ECM rings, laser/missile locks), rival HP/shield/armor micro-bars,
 * projectiles, flare decoys, and Perfect Counter timing ring.
 */

import {
  AI_RIVAL_ARCHETYPE_LABEL,
  COMBAT_CONSTANTS,
  getAircraftCombatAffinity,
  getExpeditionWeaponSpec,
} from '../data/expeditionCombat';
import type { ExpeditionHudState } from '../game/types';
import type {
  AircraftId,
  AiRivalState,
  CombatProjectile,
  CombatTelegraph,
  FlareDecoy,
  WorldCoord,
} from '../types';
import { getActiveQualityProfile } from '../engine/mobileProfile';
import { hexToRgba } from './palette';
import type { WorldToScreenFn } from './vfx';

export interface ExpeditionCombatRenderParams {
  expedition: ExpeditionHudState;
  playerCoord: WorldCoord;
  playerHeading: number;
  playerAlt01: number;
  aircraftId: AircraftId;
  w2s: WorldToScreenFn;
  zoom: number;
  cameraRoll: number;
  viewportW: number;
  viewportH: number;
  time: number;
}

const inView = (x: number, y: number, w: number, h: number, pad: number) =>
  x >= -pad && x <= w + pad && y >= -pad && y <= h + pad;

function drawMicroPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  textColor: string,
  borderColor: string
): void {
  ctx.save();
  ctx.font = '700 10px "JetBrains Mono", "PingFang SC", sans-serif';
  const pw = ctx.measureText(text).width + 10;
  const ph = 16;
  ctx.fillStyle = 'rgba(10, 14, 24, 0.86)';
  ctx.strokeStyle = hexToRgba(borderColor, 0.85);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x - pw * 0.5, y - ph * 0.5, pw, ph, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

/** Layer under aircraft: aiming cone (when engaged) & enemy attack telegraphs. */
export function renderExpeditionCombatUnderLayer(
  ctx: CanvasRenderingContext2D,
  p: ExpeditionCombatRenderParams
): void {
  const combat = p.expedition.combat;
  if (!combat) return;

  const weapon = getExpeditionWeaponSpec(combat.weaponId);
  const affinity = getAircraftCombatAffinity(p.aircraftId);
  const rangeWorld = weapon.rangePx * affinity.rangeMult;
  const nearHostile = p.expedition.rivals.some(
    (r) =>
      r.behavior !== 'downed' &&
      (r.coord.x - p.playerCoord.x) ** 2 + (r.coord.y - p.playerCoord.y) ** 2 <= (rangeWorld * 1.25) ** 2
  );

  // Draw subtle forward firing cone only when hostiles are near or heat/lock active
  if (nearHostile || combat.heat01 > 0.04 || combat.lockTargetId) {
    const scr = p.w2s(p.playerCoord.x, p.playerCoord.y);
    const radPx = Math.max(40, rangeWorld * p.zoom);
    const halfRad = (((weapon.coneDeg + affinity.coneBonusDeg) * Math.PI) / 180) * 0.5;
    const screenAngle = p.playerHeading - p.cameraRoll;
    const locked = Boolean(combat.lockTargetId && combat.lockProgress01 >= 0.99);
    const coneColor = combat.overheated ? '#FF4655' : locked ? weapon.accentColor : '#D6EEFF';

    ctx.save();
    ctx.translate(scr.x, scr.y);
    const g = ctx.createRadialGradient(0, 0, 14, 0, 0, radPx);
    g.addColorStop(0, hexToRgba(coneColor, locked ? 0.18 : 0.1));
    g.addColorStop(0.75, hexToRgba(coneColor, 0.04));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, radPx, screenAngle - halfRad, screenAngle + halfRad);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = hexToRgba(coneColor, locked ? 0.52 : 0.28);
    ctx.lineWidth = locked ? 1.8 : 1.2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(screenAngle - halfRad) * radPx, Math.sin(screenAngle - halfRad) * radPx);
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(screenAngle + halfRad) * radPx, Math.sin(screenAngle + halfRad) * radPx);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  // Draw enemy attack telegraphs
  const telegraphs = p.expedition.telegraphs ?? [];
  for (const tg of telegraphs) {
    drawCombatTelegraph(ctx, tg, p);
  }
}

function drawCombatTelegraph(
  ctx: CanvasRenderingContext2D,
  tg: CombatTelegraph,
  p: ExpeditionCombatRenderParams
): void {
  const scr = p.w2s(tg.origin.x, tg.origin.y);
  const rangePx = Math.max(30, tg.rangePx * p.zoom);
  if (!inView(scr.x, scr.y, p.viewportW, p.viewportH, rangePx + 120)) return;

  const screenAngle = tg.angleRad - p.cameraRoll;
  const pulse = 0.5 + 0.5 * Math.sin(p.time * (tg.inCounterWindow ? 24 : 11));
  const strokeCol = tg.inCounterWindow ? '#FFF5C0' : tg.color;

  ctx.save();
  ctx.translate(scr.x, scr.y);

  if (tg.kind === 'flak_cone') {
    const half = tg.coneHalfAngleRad ?? 0.44;
    ctx.fillStyle = hexToRgba(tg.color, 0.1 + tg.progress01 * 0.24);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, rangePx, screenAngle - half, screenAngle + half);
    ctx.closePath();
    ctx.fill();

    // Inner fill wedge sweeping outward with progress01
    ctx.fillStyle = hexToRgba(strokeCol, 0.18 + pulse * 0.14);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, rangePx * tg.progress01, screenAngle - half, screenAngle + half);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = hexToRgba(strokeCol, 0.85);
    ctx.lineWidth = tg.inCounterWindow ? 2.6 : 1.8;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, rangePx, screenAngle - half, screenAngle + half);
    ctx.closePath();
    ctx.stroke();
  } else if (tg.kind === 'strafe_corridor') {
    const halfW = Math.max(14, (tg.widthPx ?? 74) * p.zoom * 0.5);
    ctx.rotate(screenAngle);
    ctx.fillStyle = hexToRgba(tg.color, 0.12 + tg.progress01 * 0.22);
    ctx.fillRect(0, -halfW, rangePx, halfW * 2);
    ctx.fillStyle = hexToRgba(strokeCol, 0.24);
    ctx.fillRect(0, -halfW, rangePx * tg.progress01, halfW * 2);

    ctx.strokeStyle = hexToRgba(strokeCol, 0.9);
    ctx.lineWidth = tg.inCounterWindow ? 2.6 : 1.8;
    ctx.setLineDash([10, 6]);
    ctx.lineDashOffset = -p.time * 48;
    ctx.strokeRect(0, -halfW, rangePx, halfW * 2);
    ctx.setLineDash([]);
  } else if (tg.kind === 'ecm_ring') {
    ctx.fillStyle = hexToRgba('#38E8F5', 0.08 + tg.progress01 * 0.14);
    ctx.beginPath();
    ctx.arc(0, 0, rangePx * tg.progress01, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = hexToRgba(strokeCol, 0.78 + pulse * 0.2);
    ctx.lineWidth = 2.2;
    ctx.setLineDash([8, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, rangePx, p.time * 1.4, p.time * 1.4 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    // laser_sight & missile_lock sightline
    const endX = Math.cos(screenAngle) * rangePx;
    const endY = Math.sin(screenAngle) * rangePx;
    ctx.strokeStyle = hexToRgba(strokeCol, 0.55 + tg.progress01 * 0.42);
    ctx.lineWidth = tg.inCounterWindow ? 2.8 : 1.6;
    ctx.setLineDash(tg.kind === 'missile_lock' ? [8, 5] : []);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

/** Layer over aircraft: projectiles, flares, enemy HP/shield bars, lock reticle & counter ring. */
export function renderExpeditionCombatOverlayLayer(
  ctx: CanvasRenderingContext2D,
  p: ExpeditionCombatRenderParams
): void {
  const { expedition, w2s, viewportW, viewportH, time, cameraRoll } = p;
  const combat = expedition.combat;

  // 1. Active countermeasure deflection field around player + flare decoys
  if (combat && combat.flareActiveRemainingSec > 0) {
    drawActiveFlareField(ctx, p, combat.flareActiveRemainingSec, combat.perfectCounterFeedbackSec > 0);
  }
  for (const fl of expedition.flares ?? []) {
    drawFlareDecoy(ctx, fl, p);
  }

  // 2. Projectiles
  for (const proj of expedition.projectiles ?? []) {
    drawCombatProjectile(ctx, proj, p);
  }

  // 3. Rival HP / Shield / Armor / Exposed / Stun overlays & player lock brackets
  for (const rival of expedition.rivals) {
    if (rival.behavior === 'downed') continue;
    const scr = w2s(rival.coord.x, rival.coord.y);
    if (!inView(scr.x, scr.y, viewportW, viewportH, 100)) continue;
    drawRivalCombatPlates(ctx, rival, scr.x, scr.y, cameraRoll, time, p);
  }

  // 4. Player Perfect Counter timing ring & incoming lock brackets
  if (combat && (combat.counterWindowActive || combat.incomingLockWarning || combat.perfectCounterFeedbackSec > 0)) {
    const pScr = w2s(p.playerCoord.x, p.playerCoord.y);
    ctx.save();
    ctx.translate(pScr.x, pScr.y);
    if (combat.perfectCounterFeedbackSec > 0) {
      const fade = Math.min(1, combat.perfectCounterFeedbackSec);
      ctx.strokeStyle = hexToRgba('#FFE48F', fade);
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, 38 + (1 - fade) * 24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      drawMicroPill(ctx, pScr.x, pScr.y - 44, '完美反制 · 破防', '#FFE48F', '#F5B82E');
    } else if (combat.counterWindowActive) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 28);
      ctx.strokeStyle = hexToRgba('#FFE48F', 0.85 + pulse * 0.15);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 34 + pulse * 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      drawMicroPill(ctx, pScr.x, pScr.y - 44, '按 [R] 完美反制', '#FFE48F', '#FF4655');
    } else {
      const b = 30 + Math.sin(time * 12) * 2.5;
      ctx.strokeStyle = hexToRgba('#FF4655', 0.82);
      ctx.lineWidth = 2;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(sx * b, sy * (b - 8));
          ctx.lineTo(sx * b, sy * b);
          ctx.lineTo(sx * (b - 8), sy * b);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
  }
}

function drawRivalCombatPlates(
  ctx: CanvasRenderingContext2D,
  rival: AiRivalState,
  sx: number,
  sy: number,
  cameraRoll: number,
  time: number,
  p: ExpeditionCombatRenderParams
): void {
  const combat = p.expedition.combat;
  const barW = rival.archetype === 'ace_hunter' || rival.archetype === 'gunship' ? 48 : 38;
  const topY = sy - 38;

  ctx.save();
  // Frontal armor arc on Gunship nose
  if (rival.frontalArmor) {
    const noseA = rival.headingRad - cameraRoll;
    ctx.strokeStyle = hexToRgba('#F5B82E', 0.82);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(sx, sy, 27, noseA - COMBAT_CONSTANTS.FRONTAL_ARMOR_HALF_RAD, noseA + COMBAT_CONSTANTS.FRONTAL_ARMOR_HALF_RAD);
    ctx.stroke();
  }

  // Hit flash / Exposed / Stunned rings
  if (rival.exposedTimerSec > 0) {
    ctx.strokeStyle = hexToRgba('#FFE48F', 0.9);
    ctx.lineWidth = 2.4;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(sx, sy, 31, time * 4, time * 4 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else if (rival.stunTimerSec > 0) {
    ctx.strokeStyle = hexToRgba('#38E8F5', 0.88);
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(sx, sy, 29, -time * 5, -time * 5 + Math.PI * 1.4);
    ctx.stroke();
  }

  // Player lock-on reticle & positional advantage badge
  if (combat && combat.lockTargetId === rival.id) {
    const prog = Math.max(0.15, combat.lockProgress01);
    const r = 34 - prog * 10;
    const locked = prog >= 0.99;
    ctx.strokeStyle = locked ? '#FF6B4A' : '#FFE48F';
    ctx.lineWidth = locked ? 2.4 : 1.7;
    ctx.beginPath();
    ctx.moveTo(sx, sy - r);
    ctx.lineTo(sx + r, sy);
    ctx.lineTo(sx, sy + r);
    ctx.lineTo(sx - r, sy);
    ctx.closePath();
    ctx.stroke();
  }

  // Hull bar
  const hp01 = Math.max(0, Math.min(1, rival.hull / Math.max(1, rival.maxHull)));
  ctx.fillStyle = 'rgba(8, 12, 20, 0.82)';
  ctx.fillRect(sx - barW * 0.5 - 1, topY - 1, barW + 2, 6);
  ctx.fillStyle = rival.hitFlashSec > 0 ? '#FFFFFF' : rival.exposedTimerSec > 0 ? '#FFE48F' : '#FF5A4E';
  ctx.fillRect(sx - barW * 0.5, topY, barW * hp01, 4);

  // Shield bar above hull if unit has shields
  if (rival.maxShield > 0) {
    const sh01 = Math.max(0, Math.min(1, rival.shield / rival.maxShield));
    ctx.fillStyle = 'rgba(8, 12, 20, 0.78)';
    ctx.fillRect(sx - barW * 0.5 - 1, topY - 6, barW + 2, 4);
    ctx.fillStyle = '#38E8F5';
    ctx.fillRect(sx - barW * 0.5, topY - 5, barW * sh01, 2.5);
  }
  ctx.restore();

  if (rival.exposedTimerSec > 0) {
    drawMicroPill(ctx, sx, topY - 15, '破防 +50%', '#FFE48F', '#F5B82E');
  } else if (rival.stunTimerSec > 0) {
    drawMicroPill(ctx, sx, topY - 15, '瘫痪', '#A8FFF4', '#38E8F5');
  } else if (combat?.lockTargetId === rival.id) {
    const isHigh = p.playerAlt01 - rival.altNorm >= COMBAT_CONSTANTS.HIGH_GROUND_DELTA;
    const tag = isHigh ? '高打低压制' : AI_RIVAL_ARCHETYPE_LABEL[rival.archetype];
    drawMicroPill(ctx, sx, topY - 15, tag, '#FFE48F', '#FF6B4A');
  }
}

function drawCombatProjectile(
  ctx: CanvasRenderingContext2D,
  proj: CombatProjectile,
  p: ExpeditionCombatRenderParams
): void {
  const scr = p.w2s(proj.coord.x, proj.coord.y);
  if (!inView(scr.x, scr.y, p.viewportW, p.viewportH, 60)) return;
  const ang = proj.headingRad - p.cameraRoll;

  ctx.save();
  ctx.translate(scr.x, scr.y);
  ctx.rotate(ang);

  const noBlur = getActiveQualityProfile().disableShadowBlur;
  if (proj.kind === 'emp_beam') {
    const traceEmp = () => {
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(-4, -5);
      ctx.lineTo(4, 5);
      ctx.lineTo(14, 0);
    };
    if (noBlur) {
      traceEmp();
      ctx.strokeStyle = 'rgba(56, 232, 245, 0.36)';
      ctx.lineWidth = 7.5;
      ctx.stroke();
      traceEmp();
      ctx.strokeStyle = '#A8FFF4';
      ctx.lineWidth = 3.0;
      ctx.stroke();
    } else {
      ctx.strokeStyle = '#A8FFF4';
      ctx.lineWidth = 3.2;
      ctx.shadowColor = '#38E8F5';
      ctx.shadowBlur = 10;
      traceEmp();
      ctx.stroke();
    }
  } else if (proj.kind === 'rail_slug') {
    if (noBlur) {
      ctx.beginPath();
      ctx.moveTo(-24, 0);
      ctx.lineTo(14, 0);
      ctx.strokeStyle = 'rgba(184, 107, 255, 0.42)';
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-24, 0);
      ctx.lineTo(14, 0);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.8;
      ctx.stroke();
    } else {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 3;
      ctx.shadowColor = '#B86BFF';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.moveTo(-24, 0);
      ctx.lineTo(14, 0);
      ctx.stroke();
    }
  } else if (proj.kind === 'homing_missile' || proj.kind === 'enemy_missile') {
    ctx.fillStyle = hexToRgba(proj.color, 0.35);
    ctx.beginPath();
    ctx.moveTo(-18, -3);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-18, 3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = proj.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-6, -4.5);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.strokeStyle = proj.color;
    ctx.lineWidth = proj.fromPlayer ? 3 : 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-10, 0);
    ctx.lineTo(7, 0);
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(5, 0, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawActiveFlareField(
  ctx: CanvasRenderingContext2D,
  p: ExpeditionCombatRenderParams,
  remainingSec: number,
  isPerfect: boolean
): void {
  const scr = p.w2s(p.playerCoord.x, p.playerCoord.y);
  const life01 = Math.max(0, Math.min(1, remainingSec / COMBAT_CONSTANTS.FLARE_ACTIVE_SEC));
  const fieldR = Math.max(46, Math.min(165, COMBAT_CONSTANTS.FLARE_DEFLECT_RADIUS_PX * p.zoom));
  const accent = isPerfect ? '#FFE48F' : '#38E8F5';

  ctx.save();
  ctx.translate(scr.x, scr.y);

  // Translucent tactical deflection dome glow
  const g = ctx.createRadialGradient(0, 0, fieldR * 0.25, 0, 0, fieldR);
  g.addColorStop(0, 'rgba(0, 0, 0, 0)');
  g.addColorStop(0.75, hexToRgba(accent, 0.08 * life01));
  g.addColorStop(1, hexToRgba(accent, 0.24 * life01));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, fieldR, 0, Math.PI * 2);
  ctx.fill();

  // Rotating dashed chaff/ECM deflection perimeter
  ctx.strokeStyle = hexToRgba(accent, 0.78 * life01);
  ctx.lineWidth = isPerfect ? 2.6 : 2;
  ctx.setLineDash([12, 8]);
  ctx.lineDashOffset = -p.time * 42;
  ctx.beginPath();
  ctx.arc(0, 0, fieldR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawFlareDecoy(
  ctx: CanvasRenderingContext2D,
  fl: FlareDecoy,
  p: ExpeditionCombatRenderParams
): void {
  const scr = p.w2s(fl.coord.x, fl.coord.y);
  if (!inView(scr.x, scr.y, p.viewportW, p.viewportH, 90)) return;
  const life01 = Math.max(0.08, Math.min(1, fl.remainingSec / COMBAT_CONSTANTS.FLARE_ACTIVE_SEC));
  const flicker = 0.85 + 0.15 * Math.sin(p.time * 36 + fl.coord.x * 0.1);
  const haloR = (fl.perfect ? 34 : 26) * (0.75 + 0.35 * life01);
  const velAng = Math.atan2(fl.vy, fl.vx) - p.cameraRoll;
  const tailLen = (fl.perfect ? 44 : 34) * life01;

  ctx.save();
  ctx.translate(scr.x, scr.y);

  // Smoky incandescent ejection trail behind the flare
  ctx.save();
  ctx.rotate(velAng);
  const trailGrad = ctx.createLinearGradient(0, 0, -tailLen, 0);
  trailGrad.addColorStop(0, hexToRgba('#FFF4D1', 0.85 * life01));
  trailGrad.addColorStop(0.4, hexToRgba(fl.perfect ? '#F5B82E' : '#FF8A3D', 0.55 * life01));
  trailGrad.addColorStop(1, 'rgba(180, 195, 220, 0)');
  ctx.strokeStyle = trailGrad;
  ctx.lineWidth = fl.perfect ? 6.5 : 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-tailLen, 0);
  ctx.stroke();
  ctx.restore();

  // Outer blazing thermal halo
  const g = ctx.createRadialGradient(0, 0, 2, 0, 0, haloR);
  g.addColorStop(0, `rgba(255, 253, 240, ${Math.min(1, life01 * 1.15)})`);
  g.addColorStop(0.32, hexToRgba(fl.perfect ? '#FFE48F' : '#FFB84D', life01 * 0.85));
  g.addColorStop(0.68, hexToRgba(fl.perfect ? '#F59E0B' : '#FF5A36', life01 * 0.4));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, haloR, 0, Math.PI * 2);
  ctx.fill();

  // Crisp 4-point diffraction starburst spikes
  const spike = (fl.perfect ? 17 : 13) * flicker * Math.max(0.45, life01);
  ctx.strokeStyle = `rgba(255, 252, 232, ${0.95 * life01})`;
  ctx.lineWidth = fl.perfect ? 2.4 : 1.9;
  ctx.beginPath();
  ctx.moveTo(-spike, 0);
  ctx.lineTo(spike, 0);
  ctx.moveTo(0, -spike);
  ctx.lineTo(0, spike);
  ctx.stroke();

  // White-hot core + shimmering cyan chaff sparkle
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(0, 0, fl.perfect ? 4.4 : 3.6, 0, Math.PI * 2);
  ctx.fill();

  const chaffAngle = p.time * 9 + fl.coord.y * 0.08;
  ctx.fillStyle = hexToRgba('#5DE8D6', 0.85 * life01);
  ctx.fillRect(Math.cos(chaffAngle) * 11 - 1.5, Math.sin(chaffAngle) * 11 - 1.5, 3, 3);
  ctx.fillRect(Math.cos(chaffAngle + 2.4) * 14 - 1, Math.sin(chaffAngle + 2.4) * 14 - 1, 2.5, 2.5);

  ctx.restore();
}
