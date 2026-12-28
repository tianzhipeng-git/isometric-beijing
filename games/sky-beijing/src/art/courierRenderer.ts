/**
 * Mode 4 "京城专送" (`courier`) World-Space Canvas Renderer.
 * Renders the animated multi-stop route polyline with flow chevrons, amber Pickup Hubs,
 * emerald Dropoff Hubs, cyan Supply Depots, hover capture arcs/beams, and crisp
 * screen-edge next-stop guidance across all 5 altitude tiers.
 */

import {
  CARGO_TRAIT_META,
  type CourierActiveCapture,
  type CourierActiveDepot,
  type CourierHudState,
  type CourierWaypoint,
  type WorldCoord,
} from '../types';
import { getEntitySprite } from './imageSprites';
import { hexToRgba } from './palette';
import type { WorldToScreenFn } from './vfx';

export interface CourierWorldRenderParams {
  courier: CourierHudState;
  playerCoord: WorldCoord;
  w2s: WorldToScreenFn;
  zoom: number;
  viewportW: number;
  viewportH: number;
  time: number;
  altitude01: number;
}

const LOW_ALT_THRESHOLD = 0.34;
const PICKUP_PRIMARY = '#F5B82E';
const PICKUP_GLOW = '#FFAE34';
const DROPOFF_PRIMARY = '#3CE69A';
const DROPOFF_URGENT = '#FF4655';
const DEPOT_PRIMARY = '#38D8FF';
const GOLD_ACCENT = '#F3C75E';

const inView = (x: number, y: number, w: number, h: number, pad: number): boolean =>
  x >= -pad && x <= w + pad && y >= -pad && y <= h + pad;

function drawGlow(ctx: CanvasRenderingContext2D, r0: number, r1: number, color: string, a0: number): void {
  const g = ctx.createRadialGradient(0, 0, r0, 0, 0, r1);
  g.addColorStop(0, hexToRgba(color, a0));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r1, 0, Math.PI * 2);
  ctx.fill();
}

function drawArcProgress(
  ctx: CanvasRenderingContext2D,
  r: number,
  prog01: number,
  color: string,
  trackW: number,
  arcW: number
): number {
  ctx.strokeStyle = 'rgba(10, 14, 24, 0.78)';
  ctx.lineWidth = trackW;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();

  const endA = -Math.PI * 0.5 + Math.PI * 2 * Math.max(0, Math.min(1, prog01));
  ctx.strokeStyle = color;
  ctx.lineWidth = arcW;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, 0, r, -Math.PI * 0.5, endA);
  ctx.stroke();
  return endA;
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
  const pw = ctx.measureText(text).width + 13;
  const ph = fontSize + 7;
  ctx.fillStyle = 'rgba(10, 15, 26, 0.86)';
  ctx.strokeStyle = hexToRgba(borderColor, 0.88);
  ctx.lineWidth = 1.25;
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

function drawStopMedallion(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  orderNum: number,
  bgColor: string,
  traitColor: string,
  isPrimary: boolean
): void {
  const r = isPrimary ? 11.5 : 9.5;
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#0A101C';
  ctx.strokeStyle = bgColor;
  ctx.lineWidth = isPrimary ? 2.2 : 1.7;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#FFF9E8';
  ctx.font = `800 ${isPrimary ? 11 : 9.5}px "JetBrains Mono", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(orderNum), 0, 0.5);

  ctx.fillStyle = traitColor;
  ctx.strokeStyle = '#0A101C';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(r * 0.72, r * 0.72, isPrimary ? 4.2 : 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/** Layer 1 (under aircraft): Animated planned route polyline, supply depots, pickup & dropoff hubs. */
export function renderCourierWorld(ctx: CanvasRenderingContext2D, p: CourierWorldRenderParams): void {
  const { courier } = p;
  drawPlannedRoutePolyline(ctx, p);
  for (const depot of courier.depots) drawSupplyDepot(ctx, depot, p);

  // Secondary stops first so Stop #1 renders crisply on top
  const landmarkStack = new Map<string, number>();
  for (let i = courier.waypoints.length - 1; i >= 0; i--) {
    const wp = courier.waypoints[i];
    const stackIdx = landmarkStack.get(wp.landmarkId) ?? 0;
    landmarkStack.set(wp.landmarkId, stackIdx + 1);
    drawWaypointHub(ctx, wp, i + 1, i === 0, stackIdx, p);
  }
}

function drawPlannedRoutePolyline(ctx: CanvasRenderingContext2D, p: CourierWorldRenderParams): void {
  const { courier, playerCoord, w2s, viewportW, viewportH, time } = p;
  const coords: readonly WorldCoord[] =
    courier.routePreviewCoords.length >= 2
      ? courier.routePreviewCoords
      : courier.waypoints.length > 0
        ? [playerCoord, ...courier.waypoints.map((w) => w.coord)]
        : [];
  if (coords.length < 2) return;

  const pts = coords.map((c) => w2s(c.x, c.y));
  const firstWp = courier.waypoints[0];
  const primaryColor = !firstWp
    ? GOLD_ACCENT
    : firstWp.kind === 'pickup'
      ? PICKUP_PRIMARY
      : firstWp.urgent || firstWp.slaRemainingSec < 15
        ? DROPOFF_URGENT
        : DROPOFF_PRIMARY;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    if (
      Math.max(a.x, b.x) < -80 || Math.min(a.x, b.x) > viewportW + 80 ||
      Math.max(a.y, b.y) < -80 || Math.min(a.y, b.y) > viewportH + 80
    ) continue;

    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 12) continue;

    const isFirst = i === 0;
    const legWp = courier.waypoints[i];
    const legColor = isFirst ? primaryColor : legWp?.kind === 'dropoff' ? DROPOFF_PRIMARY : GOLD_ACCENT;

    // Outer luminous halo
    ctx.strokeStyle = hexToRgba(legColor, isFirst ? 0.28 : 0.16);
    ctx.lineWidth = isFirst ? 9 : 6;
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();

    // Animated dashed core flow
    ctx.strokeStyle = hexToRgba(legColor, isFirst ? 0.88 : 0.56);
    ctx.lineWidth = isFirst ? 2.6 : 1.9;
    ctx.setLineDash(isFirst ? [13, 9] : [8, 9]);
    ctx.lineDashOffset = -time * (isFirst ? 56 : 34);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();

    // Directional flow chevrons
    const angle = Math.atan2(dy, dx);
    const spacing = isFirst ? 76 : 112;
    const offset = (time * (isFirst ? 58 : 34)) % spacing;
    let drawn = 0;
    ctx.setLineDash([]);
    ctx.strokeStyle = hexToRgba(isFirst ? '#FFF7D6' : legColor, isFirst ? 0.92 : 0.62);
    ctx.lineWidth = isFirst ? 2.1 : 1.6;
    const chev = isFirst ? 6.5 : 5;

    for (let d = Math.max(28, offset); d < segLen - 26 && drawn < 14; d += spacing) {
      const t = d / segLen;
      const cx = a.x + dx * t;
      const cy = a.y + dy * t;
      if (!inView(cx, cy, viewportW, viewportH, 24)) continue;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.moveTo(-chev, -chev * 0.72);
      ctx.lineTo(chev * 0.55, 0);
      ctx.lineTo(-chev, chev * 0.72);
      ctx.stroke();
      ctx.restore();
      drawn++;
    }
  }
  ctx.restore();
}

function drawSupplyDepot(ctx: CanvasRenderingContext2D, depot: CourierActiveDepot, p: CourierWorldRenderParams): void {
  const { w2s, zoom, viewportW, viewportH, time, playerCoord } = p;
  const scr = w2s(depot.coord.x, depot.coord.y);
  const radPx = Math.max(24, Math.min(130, depot.radius * zoom));
  if (!inView(scr.x, scr.y, viewportW, viewportH, radPx + 96)) return;

  const pulse = 0.5 + 0.5 * Math.sin(time * (depot.isReady ? 3.8 : 1.8));
  const sz = Math.max(38, Math.min(144, radPx * 1.32));
  const sprite = getEntitySprite('supply-depot');

  ctx.save();
  ctx.translate(scr.x, scr.y);
  drawGlow(ctx, radPx * 0.12, radPx * 1.18, DEPOT_PRIMARY, depot.isReady ? 0.28 + pulse * 0.1 : 0.11);

  if (sprite) {
    ctx.globalAlpha = depot.isReady ? 0.95 : 0.52;
    ctx.drawImage(sprite, -sz * 0.5, -sz * 0.5, sz, sz);
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = hexToRgba(DEPOT_PRIMARY, depot.isReady ? 0.26 : 0.12);
    ctx.beginPath(); ctx.arc(0, 0, sz * 0.4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = hexToRgba(GOLD_ACCENT, 0.8); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(8, 0); ctx.moveTo(0, -8); ctx.lineTo(0, 8); ctx.stroke();
  }

  if (depot.isReady) {
    ctx.strokeStyle = hexToRgba(DEPOT_PRIMARY, 0.78 + pulse * 0.2);
    ctx.lineWidth = 2.3;
    ctx.setLineDash([10, 6]);
    ctx.beginPath(); ctx.arc(0, 0, radPx * (0.94 + pulse * 0.04), -time * 0.65, -time * 0.65 + Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = hexToRgba(GOLD_ACCENT, 0.45 + pulse * 0.2);
    ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.arc(0, 0, radPx * 0.76, 0, Math.PI * 2); ctx.stroke();
  } else {
    const readyFrac = depot.cooldownMaxSec > 0 ? 1 - depot.cooldownRemainingSec / depot.cooldownMaxSec : 0;
    drawArcProgress(ctx, radPx * 0.9, readyFrac, hexToRgba(DEPOT_PRIMARY, 0.72), 4, 2.8);
  }
  ctx.restore();

  const dist = Math.hypot(playerCoord.x - depot.coord.x, playerCoord.y - depot.coord.y);
  if (zoom >= 0.75 || dist < depot.radius * 7 || !depot.isReady) {
    const label = depot.isReady ? `${depot.nameZh} · 补给` : `${depot.nameZh} · ${Math.ceil(depot.cooldownRemainingSec)}s`;
    drawPill(ctx, scr.x, scr.y + radPx * 0.8 + 10, label, depot.isReady ? '#CCF7FF' : '#94B8C6', depot.isReady ? DEPOT_PRIMARY : '#527080', 9.5);
  }
}

function drawWaypointHub(
  ctx: CanvasRenderingContext2D,
  wp: CourierWaypoint,
  stopIndex: number,
  isPrimary: boolean,
  stackIdx: number,
  p: CourierWorldRenderParams
): void {
  const { w2s, zoom, viewportW, viewportH, time, altitude01, courier } = p;
  const scr = w2s(wp.coord.x, wp.coord.y);
  const radPx = Math.max(isPrimary ? 28 : 22, Math.min(138, (wp.kind === 'pickup' ? 64 : 68) * zoom));
  if (!inView(scr.x, scr.y, viewportW, viewportH, radPx + 140)) return;

  const isPickup = wp.kind === 'pickup';
  const isUrgent = wp.urgent || wp.slaRemainingSec < 15;
  const primary = isPickup ? PICKUP_PRIMARY : isUrgent ? DROPOFF_URGENT : DROPOFF_PRIMARY;
  const traitMeta = CARGO_TRAIT_META[wp.trait];
  const pulse = 0.5 + 0.5 * Math.sin(time * (isUrgent ? 7.2 : isPrimary ? 4.4 : 2.8) + stopIndex);
  const sz = Math.max(isPrimary ? 44 : 34, Math.min(156, radPx * (isPrimary ? 1.44 : 1.24)));
  const sprite = getEntitySprite(isPickup ? 'pickup-hub' : 'dropoff-hub');

  ctx.save();
  ctx.translate(scr.x, scr.y);

  // Upward beacon pillar readable across all 5 altitude tiers
  if (isPrimary || isUrgent) {
    const pillarH = Math.max(58, Math.min(148, 72 + (1.35 - Math.min(1.35, altitude01)) * 42));
    const pillarW = Math.max(9, radPx * 0.24);
    const pg = ctx.createLinearGradient(0, 0, 0, -pillarH);
    pg.addColorStop(0, hexToRgba(primary, 0.42 + pulse * 0.16));
    pg.addColorStop(0.55, hexToRgba(isPickup ? PICKUP_GLOW : GOLD_ACCENT, 0.16));
    pg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = pg;
    ctx.beginPath();
    ctx.moveTo(-pillarW, 0); ctx.lineTo(-pillarW * 0.34, -pillarH);
    ctx.lineTo(pillarW * 0.34, -pillarH); ctx.lineTo(pillarW, 0); ctx.closePath();
    ctx.fill();
  }

  drawGlow(ctx, radPx * 0.14, radPx * (isPrimary ? 1.32 : 1.08), primary, isPrimary ? 0.36 + pulse * 0.12 : 0.22);

  if (!isPickup && isUrgent) {
    const wave = (time * 1.45) % 1;
    ctx.strokeStyle = hexToRgba(DROPOFF_URGENT, (1 - wave) * 0.85);
    ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(0, 0, radPx * (0.72 + wave * 0.82), 0, Math.PI * 2); ctx.stroke();
  }

  if (sprite) {
    ctx.globalAlpha = isPrimary ? 0.96 : 0.8;
    ctx.drawImage(sprite, -sz * 0.5, -sz * 0.5, sz, sz);
    ctx.globalAlpha = 1;
  } else {
    ctx.fillStyle = hexToRgba(primary, 0.26);
    ctx.beginPath(); ctx.arc(0, 0, sz * 0.42, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = primary; ctx.lineWidth = 2.4; ctx.stroke();
  }

  const rot = time * (isPickup ? 0.85 : -0.95);
  ctx.strokeStyle = hexToRgba(primary, isPrimary ? 0.84 + pulse * 0.16 : 0.58);
  ctx.lineWidth = isPrimary ? 2.8 : 1.9;
  ctx.setLineDash(isPickup ? [14, 7] : [9, 6]);
  ctx.beginPath(); ctx.arc(0, 0, radPx * (0.95 + pulse * 0.045), rot, rot + Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);

  if (isPrimary) {
    ctx.strokeStyle = hexToRgba(GOLD_ACCENT, 0.72);
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(0, 0, radPx * 0.78, -rot * 1.3, -rot * 1.3 + Math.PI * 1.35); ctx.stroke();
  }

  const cap = courier.activeCapture;
  if (cap && (cap.targetId === wp.orderId || cap.targetId === wp.id) && cap.kind === wp.kind && cap.progress01 > 0.005) {
    drawArcProgress(ctx, radPx * 1.08, cap.progress01, primary, 5.5, 4);
  }
  ctx.restore();

  const medOffset = Math.max(18, radPx * 0.76);
  drawStopMedallion(ctx, scr.x + medOffset * 0.78, scr.y - medOffset * 0.72, stopIndex, primary, traitMeta.color, isPrimary);

  const verb = isPickup ? '取' : '送';
  const slaStr = isPrimary || isUrgent ? ` ${Math.max(0, Math.ceil(wp.slaRemainingSec))}s` : '';
  drawPill(
    ctx, scr.x, scr.y + radPx * 0.82 + 10 + stackIdx * 20,
    `#${stopIndex} ${verb} · ${wp.nameZh}${slaStr}`,
    isUrgent ? '#FFD0D5' : isPickup ? '#FFF0C2' : '#D5FFEC',
    primary,
    isPrimary ? 10.5 : 9.5
  );
}

/** Layer 2 (above aircraft): Active capture light column & screen-edge next-stop guidance cue. */
export function renderCourierOverlayLayer(ctx: CanvasRenderingContext2D, p: CourierWorldRenderParams): void {
  if (p.courier.activeCapture) drawActiveCaptureOverlay(ctx, p.courier.activeCapture, p);
  const nextWp = p.courier.waypoints[0];
  if (nextWp) drawNextStopGuidance(ctx, nextWp, p);
}

function drawActiveCaptureOverlay(
  ctx: CanvasRenderingContext2D,
  cap: CourierActiveCapture,
  p: CourierWorldRenderParams
): void {
  const { courier, w2s, zoom, viewportW, viewportH, time } = p;
  let coord: WorldCoord | null = null;
  let worldR = 68;
  if (cap.kind === 'depot') {
    const dep = courier.depots.find((d) => d.id === cap.targetId);
    if (dep) { coord = dep.coord; worldR = dep.radius; }
  } else {
    const wp = courier.waypoints.find((w) => w.orderId === cap.targetId || w.id === cap.targetId);
    if (wp) { coord = wp.coord; worldR = wp.kind === 'pickup' ? 64 : 68; }
  }
  if (!coord) return;

  const scr = w2s(coord.x, coord.y);
  const radPx = Math.max(30, Math.min(118, worldR * zoom * 0.86));
  if (!inView(scr.x, scr.y, viewportW, viewportH, radPx + 240)) return;

  const col = cap.blockedReason
    ? DROPOFF_URGENT
    : cap.kind === 'pickup' ? PICKUP_PRIMARY : cap.kind === 'dropoff' ? DROPOFF_PRIMARY : DEPOT_PRIMARY;

  ctx.save();
  ctx.translate(scr.x, scr.y);
  if (cap.blockedReason) {
    const flash = 0.5 + 0.5 * Math.sin(time * 10);
    ctx.strokeStyle = hexToRgba(DROPOFF_URGENT, 0.55 + flash * 0.4);
    ctx.lineWidth = 3.2;
    ctx.beginPath(); ctx.arc(0, 0, radPx * (1.02 + flash * 0.06), 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
    drawPill(ctx, scr.x, scr.y - radPx - 16, cap.blockedReason, '#FFD8DC', DROPOFF_URGENT, 11);
    return;
  }

  const prog = Math.max(0, Math.min(1, cap.progress01));
  if (prog > 0.01) {
    const beamH = 140 + prog * 95;
    const beamW = Math.max(14, radPx * (0.34 + prog * 0.28));
    const bg = ctx.createLinearGradient(0, 0, 0, -beamH);
    bg.addColorStop(0, hexToRgba(col, 0.55 + prog * 0.25));
    bg.addColorStop(0.55, hexToRgba(GOLD_ACCENT, 0.24 + prog * 0.16));
    bg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(-beamW, 0); ctx.lineTo(-beamW * 0.36, -beamH);
    ctx.lineTo(beamW * 0.36, -beamH); ctx.lineTo(beamW, 0); ctx.closePath();
    ctx.fill();

    const endA = drawArcProgress(ctx, radPx, prog, col, 6.5, 4.5);
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath(); ctx.arc(Math.cos(endA) * radPx, Math.sin(endA) * radPx, 3.2, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();

  const verb = cap.kind === 'pickup' ? '取件装仓' : cap.kind === 'dropoff' ? '低空交付' : '中转补给';
  drawPill(ctx, scr.x, scr.y - radPx - 16, `${verb} ${Math.round(prog * 100)}%`, '#FFFFFF', col, 11);
}

function drawNextStopGuidance(
  ctx: CanvasRenderingContext2D,
  wp: CourierWaypoint,
  p: CourierWorldRenderParams
): void {
  const { w2s, viewportW, viewportH, time, altitude01, playerCoord } = p;
  const scr = w2s(wp.coord.x, wp.coord.y);
  const padLeft = 72;
  const padRight = 210;
  const padTop = 92;
  const padBottom = 94;

  const isPickup = wp.kind === 'pickup';
  const isUrgent = wp.urgent || wp.slaRemainingSec < 15;
  const accent = isPickup ? PICKUP_PRIMARY : isUrgent ? DROPOFF_URGENT : DROPOFF_PRIMARY;
  const needDescend = altitude01 > LOW_ALT_THRESHOLD;

  if (scr.x >= padLeft && scr.x <= viewportW - padRight * 0.45 && scr.y >= padTop && scr.y <= viewportH - padBottom) {
    if (needDescend && Math.hypot(playerCoord.x - wp.coord.x, playerCoord.y - wp.coord.y) < 220) {
      drawPill(ctx, scr.x, scr.y - 46 + Math.sin(time * 7) * 3, '↓ 降至低空', '#FFE8A3', accent, 10);
    }
    return;
  }

  const cx = viewportW * 0.5;
  const cy = viewportH * 0.5;
  const angle = Math.atan2(scr.y - cy, scr.x - cx);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let t = Infinity;
  if (cos > 0.001) t = Math.min(t, (viewportW - padRight - cx) / cos);
  else if (cos < -0.001) t = Math.min(t, -(cx - padLeft) / cos);
  if (sin > 0.001) t = Math.min(t, (viewportH - padBottom - cy) / sin);
  else if (sin < -0.001) t = Math.min(t, -(cy - padTop) / sin);
  if (!Number.isFinite(t) || t <= 0) return;

  const ex = cx + cos * t;
  const ey = cy + sin * t;
  const pulse = 0.5 + 0.5 * Math.sin(time * (isUrgent ? 8 : 4.2));

  ctx.save();
  ctx.translate(ex, ey);
  ctx.rotate(angle);
  ctx.fillStyle = accent;
  ctx.strokeStyle = '#091018';
  ctx.lineWidth = 1.8;
  const tip = 14 + pulse * 2.5;
  ctx.beginPath();
  ctx.moveTo(tip, 0); ctx.lineTo(tip - 11, -7.5); ctx.lineTo(tip - 7.5, 0); ctx.lineTo(tip - 11, 7.5);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();

  const text = `#1${isPickup ? '取' : '送'} ${wp.nameZh} ${wp.distanceKm.toFixed(1)}km${needDescend && wp.distanceKm < 1.2 ? ' ↓低空' : ''}`;
  ctx.save();
  ctx.font = '700 10.5px "JetBrains Mono", "PingFang SC", sans-serif';
  const tw = ctx.measureText(text).width + 24;
  const th = 22;
  const rx = Math.max(padLeft + tw * 0.5 - 32, Math.min(viewportW - padRight - tw * 0.5 + 32, ex - cos * 38));
  const ry = Math.max(padTop + th * 0.5 - 16, Math.min(viewportH - padBottom - th * 0.5 + 16, ey - sin * 28));

  ctx.fillStyle = 'rgba(10, 15, 26, 0.88)';
  ctx.strokeStyle = hexToRgba(accent, 0.85 + pulse * 0.15);
  ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.roundRect(rx - tw * 0.5, ry - th * 0.5, tw, th, 11); ctx.fill(); ctx.stroke();

  ctx.fillStyle = CARGO_TRAIT_META[wp.trait].color;
  ctx.beginPath(); ctx.arc(rx - tw * 0.5 + 10, ry, 3.6, 0, Math.PI * 2); ctx.fill();

  ctx.fillStyle = isUrgent ? '#FFD0D5' : '#F8F2DE';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rx - tw * 0.5 + 18, ry + 0.5);
  ctx.restore();
}
