/**
 * Mode 2 World-Space Visual Signifiers:
 * - District subtle boundary rims & Forbidden City rotating searchlight cones
 * - Tactical World Interactables (Radar Relay, Locked Vault, Repair Buoy)
 * - Dynamic Mid-Raid World Events (Armored Convoy, Blackbox Drop, VIP Vault, Lockdown)
 * - Player stealth aura & heat/lockdown screen cues
 */

import { EXPEDITION_DISTRICTS } from '../data/expeditionDistricts';
import type { ExpeditionHudState } from '../game/types';
import type {
  ActiveInteractable,
  ActiveWorldEvent,
  SearchlightSweepState,
  WorldCoord,
} from '../types';
import { hexToRgba } from './palette';
import type { WorldToScreenFn } from './vfx';

export interface ExpeditionEffectsRenderParams {
  expedition: ExpeditionHudState;
  playerCoord: WorldCoord;
  w2s: WorldToScreenFn;
  zoom: number;
  cameraRoll: number;
  viewportW: number;
  viewportH: number;
  time: number;
}

const inView = (x: number, y: number, w: number, h: number, pad: number) =>
  x >= -pad && x <= w + pad && y >= -pad && y <= h + pad;

function drawTagPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  textColor: string,
  borderColor: string
): void {
  ctx.save();
  ctx.font = '700 10px "JetBrains Mono", "PingFang SC", sans-serif';
  const pw = ctx.measureText(text).width + 12;
  const ph = 17;
  ctx.fillStyle = 'rgba(10, 15, 26, 0.84)';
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

function drawProgressArc(
  ctx: CanvasRenderingContext2D,
  r: number,
  prog01: number,
  color: string,
  lineW = 3.5
): void {
  ctx.strokeStyle = 'rgba(9, 14, 24, 0.72)';
  ctx.lineWidth = lineW + 1.5;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineW;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, r, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * Math.max(0, Math.min(1, prog01)));
  ctx.stroke();
}

/** Ground layer: district perimeter hints, rotating searchlight sweep cones, and lockdown zones. */
export function renderExpeditionDistrictEffects(
  ctx: CanvasRenderingContext2D,
  p: ExpeditionEffectsRenderParams
): void {
  const { expedition, w2s, zoom, viewportW, viewportH, time } = p;

  // 1. Subtle district perimeter circles for inner/named districts
  for (const dist of EXPEDITION_DISTRICTS) {
    if (dist.id === 'greatwall_highlands') continue; // Outer mountain arc is too broad for a ground ring
    const centers = [{ coord: dist.center, radius: dist.radius }, ...(dist.extraCenters ?? [])];
    const isCurrent = expedition.currentDistrictId === dist.id;
    for (const c of centers) {
      const scr = w2s(c.coord.x, c.coord.y);
      const rPx = c.radius * zoom;
      if (!inView(scr.x, scr.y, viewportW, viewportH, rPx + 40)) continue;
      ctx.save();
      ctx.strokeStyle = hexToRgba(dist.accentColor, isCurrent ? 0.34 : 0.16);
      ctx.lineWidth = isCurrent ? 2.0 : 1.3;
      ctx.setLineDash([12, 9]);
      ctx.beginPath();
      ctx.arc(scr.x, scr.y, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }

  // 2. Forbidden City rotating searchlight sweep cones
  if (expedition.searchlights) {
    for (const sl of expedition.searchlights) {
      drawSearchlightCone(ctx, sl, p);
    }
  }

  // 3. Airspace Lockdown red hazard zone
  const ev = expedition.activeEvent;
  if (ev && ev.kind === 'airspace_lockdown' && (ev.phase === 'preview' || ev.phase === 'active')) {
    const scr = w2s(ev.coord.x, ev.coord.y);
    const rPx = ev.radius * zoom;
    if (inView(scr.x, scr.y, viewportW, viewportH, rPx + 60)) {
      const pulse = 0.5 + 0.5 * Math.sin(time * 5.2);
      const isActive = ev.phase === 'active';
      ctx.save();
      const grad = ctx.createRadialGradient(scr.x, scr.y, rPx * 0.1, scr.x, scr.y, rPx);
      grad.addColorStop(0, hexToRgba('#FF4655', isActive ? 0.16 : 0.06));
      grad.addColorStop(1, hexToRgba('#FF4655', isActive ? 0.04 : 0.01));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(scr.x, scr.y, rPx, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = hexToRgba('#FF4655', (isActive ? 0.72 : 0.45) + pulse * 0.2);
      ctx.lineWidth = isActive ? 2.8 : 1.8;
      ctx.setLineDash([10, 7]);
      ctx.beginPath();
      ctx.arc(scr.x, scr.y, rPx, time * 0.4, time * 0.4 + Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }
  }
}

function drawSearchlightCone(
  ctx: CanvasRenderingContext2D,
  sl: SearchlightSweepState,
  p: ExpeditionEffectsRenderParams
): void {
  const { w2s, zoom, cameraRoll, viewportW, viewportH, time } = p;
  const orig = w2s(sl.origin.x, sl.origin.y);
  const rangePx = sl.rangePx * zoom;
  if (!inView(orig.x, orig.y, viewportW, viewportH, rangePx + 40)) return;

  const angle = sl.angleRad - cameraRoll;
  const a0 = angle - sl.sweepHalfAngleRad;
  const a1 = angle + sl.sweepHalfAngleRad;
  const locked = sl.lockProgress01 > 0.04 || sl.alerted;
  const col = sl.alerted || sl.lockProgress01 > 0.55 ? '#FF4655' : '#F5B82E';

  ctx.save();
  ctx.translate(orig.x, orig.y);
  const grad = ctx.createRadialGradient(0, 0, 6, 0, 0, rangePx);
  grad.addColorStop(0, hexToRgba(col, locked ? 0.42 : 0.24));
  grad.addColorStop(0.75, hexToRgba(col, locked ? 0.18 : 0.09));
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.arc(0, 0, rangePx, a0, a1);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = hexToRgba(col, locked ? 0.82 : 0.42);
  ctx.lineWidth = locked ? 2.2 : 1.3;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(Math.cos(a0) * rangePx, Math.sin(a0) * rangePx);
  ctx.moveTo(0, 0);
  ctx.lineTo(Math.cos(a1) * rangePx, Math.sin(a1) * rangePx);
  ctx.stroke();

  // Emitter hub
  const pulse = 0.5 + 0.5 * Math.sin(time * 6);
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.arc(0, 0, 4.5 + pulse * 1.5, 0, Math.PI * 2);
  ctx.fill();

  if (sl.lockProgress01 > 0.04) {
    drawProgressArc(ctx, 18, sl.lockProgress01, '#FF4655', 3);
  }
  ctx.restore();
}

/** Ground/mid layer: Radar Relays, Locked Vaults, and Repair Sky-Buoys. */
export function renderExpeditionInteractablesLayer(
  ctx: CanvasRenderingContext2D,
  p: ExpeditionEffectsRenderParams
): void {
  const { expedition } = p;
  if (!expedition.interactables) return;
  for (const item of expedition.interactables) {
    drawInteractable(ctx, item, p);
  }
}

function drawInteractable(
  ctx: CanvasRenderingContext2D,
  item: ActiveInteractable,
  p: ExpeditionEffectsRenderParams
): void {
  const { w2s, zoom, viewportW, viewportH, time } = p;
  const scr = w2s(item.coord.x, item.coord.y);
  const radPx = Math.max(24, item.radius * zoom);
  if (!inView(scr.x, scr.y, viewportW, viewportH, radPx + 80)) return;

  ctx.save();
  ctx.translate(scr.x, scr.y);
  if (item.used) {
    ctx.globalAlpha = 0.35;
    ctx.strokeStyle = '#6C7A92';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const pulse = 0.5 + 0.5 * Math.sin(time * 4.4);
  const col = item.accentColor;

  // Soft range dashed ring when active or nearby
  const dist = Math.hypot(p.playerCoord.x - item.coord.x, p.playerCoord.y - item.coord.y);
  if (item.active || dist <= item.radius * 2.8) {
    ctx.strokeStyle = hexToRgba(col, item.active ? 0.85 : 0.4);
    ctx.lineWidth = item.active ? 2.2 : 1.4;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, radPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Distinct geometric icon per interactable kind (no Chinese character box!)
  ctx.fillStyle = 'rgba(11, 17, 30, 0.86)';
  ctx.strokeStyle = col;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, 15 + pulse * 1.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (item.kind === 'radar_relay') {
    // Concentric sonar arcs
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.8;
    for (let i = 0; i < 2; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, 5 + i * 4.5, time * 2.4, time * 2.4 + Math.PI * 1.15);
      ctx.stroke();
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
    ctx.fill();
  } else if (item.kind === 'locked_vault') {
    // Vault keyhole/octagonal lock emblem
    ctx.strokeStyle = col;
    ctx.lineWidth = 2;
    ctx.strokeRect(-6, -3, 12, 9);
    ctx.beginPath();
    ctx.arc(0, -3, 4, Math.PI, 0);
    ctx.stroke();
  } else {
    // Repair buoy crisp cross
    ctx.fillStyle = col;
    ctx.fillRect(-7, -2.2, 14, 4.4);
    ctx.fillRect(-2.2, -7, 4.4, 14);
  }

  if (item.progress01 > 0.01) {
    drawProgressArc(ctx, 22, item.progress01, col, 3.6);
  }
  ctx.restore();

  if (item.active || dist <= item.radius * 3.2) {
    const label = item.kind === 'radar_relay' ? '雷达中继' : item.kind === 'locked_vault' ? '加密金库' : '补给浮标';
    drawTagPill(ctx, scr.x, scr.y + 26, `${label} · ${item.statusLabelZh}`, '#F0F6FF', col);
  }
}

/** Mid/top layer: Dynamic World Events (moving convoy, blackbox drop, VIP unlock) + player stealth ring. */
export function renderExpeditionWorldEventLayer(
  ctx: CanvasRenderingContext2D,
  p: ExpeditionEffectsRenderParams
): void {
  const { expedition, w2s, playerCoord, zoom, viewportW, viewportH, time } = p;

  // 1. Active World Event visuals
  const ev = expedition.activeEvent;
  if (ev && (ev.phase === 'preview' || ev.phase === 'active')) {
    drawWorldEventVisual(ctx, ev, p);
  }

  // 2. Player Stealth / High-Heat Ring
  const heat = expedition.heat;
  if (heat) {
    const pScr = w2s(playerCoord.x, playerCoord.y);
    if (inView(pScr.x, pScr.y, viewportW, viewportH, 80)) {
      if (heat.coolingActive || heat.signature01 <= 0.24) {
        ctx.save();
        ctx.strokeStyle = hexToRgba('#4CD98A', 0.45 + 0.18 * Math.sin(time * 4));
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.arc(pScr.x, pScr.y, 34, time * 0.8, time * 0.8 + Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      } else if (heat.tier === 'red_alert') {
        const pulse = 0.5 + 0.5 * Math.sin(time * 8);
        ctx.save();
        ctx.strokeStyle = hexToRgba('#FF4655', 0.55 + pulse * 0.35);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(pScr.x, pScr.y, 36 + pulse * 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
    }
  }
  void zoom;
}

function drawWorldEventVisual(
  ctx: CanvasRenderingContext2D,
  ev: ActiveWorldEvent,
  p: ExpeditionEffectsRenderParams
): void {
  const { w2s, zoom, cameraRoll, viewportW, viewportH, time } = p;
  const col = ev.accentColor;

  // Convoy dashed route
  if (ev.kind === 'supply_convoy' && ev.routeCoords && ev.routeCoords.length >= 2) {
    ctx.save();
    ctx.strokeStyle = hexToRgba(col, 0.45);
    ctx.lineWidth = 2.2;
    ctx.setLineDash([10, 7]);
    ctx.lineDashOffset = -time * 32;
    ctx.beginPath();
    ev.routeCoords.forEach((pt, i) => {
      const s = w2s(pt.x, pt.y);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  const scr = w2s(ev.coord.x, ev.coord.y);
  const radPx = Math.max(26, ev.radius * zoom);
  if (!inView(scr.x, scr.y, viewportW, viewportH, radPx + 100)) return;

  const pulse = 0.5 + 0.5 * Math.sin(time * 5.6);
  ctx.save();
  ctx.translate(scr.x, scr.y);

  if (ev.kind === 'supply_convoy') {
    const rot = (ev.headingRad ?? 0) - cameraRoll + Math.PI * 0.5;
    // Hijack zone ring
    ctx.strokeStyle = hexToRgba(col, 0.55 + pulse * 0.25);
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, radPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Armored carrier diamond silhouette
    ctx.save();
    ctx.rotate(rot);
    ctx.fillStyle = '#F5B82E';
    ctx.strokeStyle = '#091018';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(0, -18);
    ctx.lineTo(13, 2);
    ctx.lineTo(9, 16);
    ctx.lineTo(-9, 16);
    ctx.lineTo(-13, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    if (ev.progress01 > 0.01) drawProgressArc(ctx, 26, ev.progress01, '#FF8A54', 3.5);
    ctx.restore();
    const hpText = ev.hull != null && ev.maxHull != null ? ` ${Math.ceil(ev.hull)}/${ev.maxHull}` : '';
    drawTagPill(ctx, scr.x, scr.y - 30, `装甲补给队${hpText}`, '#FFF4D0', col);
    return;
  }

  if (ev.kind === 'blackbox_drop' || ev.kind === 'vip_vault_unlock') {
    ctx.strokeStyle = hexToRgba(col, 0.8 + pulse * 0.2);
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, 24 + pulse * 14, 0, Math.PI * 2);
    ctx.stroke();
    drawProgressArc(ctx, 20, ev.progress01, col, 3.2);
    ctx.restore();
    const suffix = ev.phase === 'preview' ? `${Math.ceil(ev.remainingSec)}s 抵达` : `${Math.ceil(ev.remainingSec)}s`;
    drawTagPill(ctx, scr.x, scr.y - 30, `${ev.titleZh} · ${suffix}`, '#FFFFFF', col);
    return;
  }

  ctx.restore();
}
