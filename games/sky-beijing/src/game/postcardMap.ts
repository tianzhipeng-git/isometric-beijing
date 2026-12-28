/**
 * Clean Beijing pixel-art map viewport, hairline ring-road/axis cartography,
 * landmark pins, Enclave discovery markers, flight trail, and luminous calligraphic
 * Sky-Canvas artwork renderer for settlement postcards.
 */

import { BEIJING_PALETTE } from '../art/palette';
import { BEIJING_ENCLAVES, ENCLAVE_BY_ID, LANDMARKS } from '../data/landmarks';
import type { MapRenderer } from '../engine';
import {
  MAP_CONSTANTS,
  type FlightPostcardData,
  type PaintStroke,
  type WorldCoord,
} from '../types';

type ProjFn = (wx: number, wy: number) => { px: number; py: number };

const RING_ROADS: readonly {
  label: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  radius: number;
  color: string;
  dashed?: boolean;
}[] = [
  { label: '内环', x0: 7020, y0: 10185, x1: 7555, y1: 10655, radius: 32, color: 'rgba(245, 206, 118, 0.24)' },
  { label: '中环', x0: 6810, y0: 9975, x1: 7765, y1: 10855, radius: 56, color: 'rgba(232, 188, 96, 0.19)' },
  { label: '外环', x0: 6535, y0: 9705, x1: 8045, y1: 11105, radius: 85, color: 'rgba(217, 165, 76, 0.16)' },
  { label: '远环', x0: 6016, y0: 9344, x1: 8448, y1: 11776, radius: 130, color: 'rgba(217, 165, 76, 0.24)', dashed: true },
];

function measurePaintBounds(
  paintStrokes: readonly PaintStroke[]
): { minX: number; maxX: number; minY: number; maxY: number } | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of paintStrokes) {
    for (const pt of s.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  return Number.isFinite(minX) ? { minX, maxX, minY, maxY } : null;
}

export function computeDynamicBounds(
  trail: readonly WorldCoord[],
  paintStrokes: readonly PaintStroke[],
  enclavesFound: readonly string[]
): { minX: number; maxX: number; minY: number; maxY: number; isGreaterBeijing: boolean } {
  const [fx, fy, fw, fh] = MAP_CONSTANTS.FINE_BOUNDS;
  const hard = MAP_CONSTANTS.HARD_WORLD_BOUNDS;
  let minX = fx - 100;
  let maxX = fx + fw + 100;
  let minY = fy - 100;
  let maxY = fy + fh + 100;

  const art = paintStrokes.length > 0 ? measurePaintBounds(paintStrokes) : null;
  if (art) {
    const cx = (art.minX + art.maxX) * 0.5;
    const cy = (art.minY + art.maxY) * 0.5;
    const rawW = Math.max(40, art.maxX - art.minX);
    const rawH = Math.max(40, art.maxY - art.minY);
    const padX = Math.max(16, rawW * 0.14);
    const padY = Math.max(16, rawH * 0.14);
    minX = cx - rawW * 0.5 - padX;
    maxX = cx + rawW * 0.5 + padX;
    minY = cy - rawH * 0.5 - padY;
    maxY = cy + rawH * 0.5 + padY;
  } else {
    const points: WorldCoord[] = [...trail];
    for (const id of enclavesFound) {
      const enc = ENCLAVE_BY_ID[id];
      if (enc) points.push(enc.coord);
    }
    if (points.length > 0) {
      let pMinX = Infinity;
      let pMaxX = -Infinity;
      let pMinY = Infinity;
      let pMaxY = -Infinity;
      for (const pt of points) {
        if (pt.x < pMinX) pMinX = pt.x;
        if (pt.x > pMaxX) pMaxX = pt.x;
        if (pt.y < pMinY) pMinY = pt.y;
        if (pt.y > pMaxY) pMaxY = pt.y;
      }
      const roamedOuter =
        pMinX < fx - 320 || pMaxX > fx + fw + 320 || pMinY < fy - 320 || pMaxY > fy + fh + 320;
      if (roamedOuter) {
        minX = Math.min(fx - 260, pMinX);
        maxX = Math.max(fx + fw + 260, pMaxX);
        minY = Math.min(fy - 260, pMinY);
        maxY = Math.max(fy + fh + 260, pMaxY);
        const span = Math.max(maxX - minX, maxY - minY);
        const pad = Math.max(360, span * 0.12);
        minX -= pad; maxX += pad; minY -= pad; maxY += pad;
      }
    }
  }

  minX = Math.max(hard.minX, minX);
  maxX = Math.min(hard.maxX, maxX);
  minY = Math.max(hard.minY, minY);
  maxY = Math.min(hard.maxY, maxY);

  const isGreaterBeijing =
    maxX - minX > fw + 900 || maxY - minY > fh + 900 || enclavesFound.length > 0;
  return { minX, maxX, minY, maxY, isGreaterBeijing };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const cr = Math.min(r, w * 0.45, h * 0.45);
  ctx.beginPath();
  ctx.moveTo(x + cr, y);
  ctx.lineTo(x + w - cr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + cr);
  ctx.lineTo(x + w, y + h - cr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
  ctx.lineTo(x + cr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - cr);
  ctx.lineTo(x, y + cr);
  ctx.quadraticCurveTo(x, y, x + cr, y);
  ctx.closePath();
}

/** Ultra-subtle cartographic hairlines (ring roads, Chang'an Ave, Central Axis) — zero blobs/ellipses. */
function drawSubtleAxisAndRings(
  ctx: CanvasRenderingContext2D,
  proj: ProjFn,
  scale: number,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  ctx.save();
  ctx.font = '600 9.5px "PingFang SC", sans-serif';

  for (const ring of RING_ROADS) {
    const p0 = proj(ring.x0, ring.y0);
    const p1 = proj(ring.x1, ring.y1);
    const rw = p1.px - p0.px;
    const rh = p1.py - p0.py;
    if (rw < 18 || rh < 18) continue;
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = 0.9;
    ctx.setLineDash(ring.dashed ? [5, 5] : []);
    drawRoundedRectPath(ctx, p0.px, p0.py, rw, rh, ring.radius * scale);
    ctx.stroke();
    ctx.setLineDash([]);

    const lx = p1.px - 24;
    const ly = p0.py + 11;
    if (lx > x + 6 && lx < x + w - 24 && ly > y + 10 && ly < y + h - 8 && rw > 62) {
      ctx.fillStyle = 'rgba(245, 214, 140, 0.45)';
      ctx.fillText(ring.label, lx, ly);
    }
  }

  // Subtle Chang'an Avenue hairline
  const caW = proj(6040, 10508);
  const caE = proj(8420, 10508);
  ctx.strokeStyle = 'rgba(243, 199, 94, 0.22)';
  ctx.lineWidth = 1.0;
  ctx.beginPath();
  ctx.moveTo(caW.px, caW.py);
  ctx.lineTo(caE.px, caE.py);
  ctx.stroke();

  // Subtle Beijing Central Axis hairline
  const axN = proj(7284, 9440);
  const axS = proj(7289, 11060);
  ctx.strokeStyle = 'rgba(232, 96, 72, 0.32)';
  ctx.lineWidth = 1.15;
  ctx.setLineDash([6, 5]);
  ctx.beginPath();
  ctx.moveTo(axN.px, axN.py);
  ctx.lineTo(axS.px, axS.py);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawLandmarksLayer(
  ctx: CanvasRenderingContext2D,
  proj: ProjFn,
  visitedSet: Set<string>,
  hasPainting: boolean,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const placedLabels: { x: number; y: number; w: number; h: number }[] = [];
  const tryPlaceLabel = (lx: number, ly: number, text: string, color: string) => {
    const tw = text.length * 10.5 + 8;
    const th = 14;
    if (lx < x + 6 || lx + tw > x + w - 8 || ly - th < y + 6 || ly > y + h - 42) return;
    for (const box of placedLabels) {
      if (lx < box.x + box.w && lx + tw > box.x && ly - th < box.y + box.h && ly > box.y) return;
    }
    placedLabels.push({ x: lx, y: ly - th, w: tw, h: th });
    ctx.fillStyle = 'rgba(13, 19, 32, 0.72)';
    ctx.fillRect(lx - 3, ly - 11, tw - 2, 14);
    ctx.fillStyle = color;
    ctx.fillText(text, lx, ly);
  };

  ctx.save();
  ctx.font = '700 10.5px "PingFang SC", sans-serif';
  const ordered = [...LANDMARKS].sort((a, b) => {
    const score = (lm: (typeof LANDMARKS)[number]) =>
      (visitedSet.has(lm.id) ? 4 : 0) + (lm.centralAxis ? 2 : 0) + (lm.regionTier === 'core' ? 1 : 0);
    return score(b) - score(a);
  });

  for (const lm of ordered) {
    const p = proj(lm.coord.x, lm.coord.y);
    if (p.px < x + 6 || p.px > x + w - 6 || p.py < y + 6 || p.py > y + h - 6) continue;
    const hit = visitedSet.has(lm.id);
    ctx.fillStyle = 'rgba(10, 15, 24, 0.72)';
    ctx.beginPath();
    ctx.arc(p.px, p.py, hit ? 4.8 : 2.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = hit ? BEIJING_PALETTE.vermilionLight : 'rgba(243, 214, 142, 0.65)';
    ctx.beginPath();
    ctx.arc(p.px, p.py, hit ? 3.5 : 1.9, 0, Math.PI * 2);
    ctx.fill();

    if (hit || hasPainting || lm.centralAxis) {
      const label = hit ? lm.sealGlyph : lm.nameZh.slice(0, 4);
      tryPlaceLabel(
        p.px + 6,
        p.py + 4,
        label,
        hit ? '#FFF3D1' : 'rgba(232, 224, 200, 0.76)'
      );
    }
  }
  ctx.restore();
}

export interface PostcardMapTransform {
  bounds: { minX: number; maxX: number; minY: number; maxY: number; isGreaterBeijing: boolean };
  scale: number;
  offsetX: number;
  offsetY: number;
  safeRect: { x: number; y: number; w: number; h: number };
  proj: ProjFn;
}

/** Pure postcard stroke width helper (shared with framing fuzz verification). */
export function computePostcardStrokeWidthPx(
  brushWidth: number,
  scale: number,
  mapW: number,
  mapH: number
): number {
  const vpFactor = Math.max(0.95, Math.min(1.65, Math.min(mapW, mapH) / 520));
  const zoomFactor = Math.pow(Math.max(0.18, scale), 0.55);
  const minPx = Math.max(3.2, 3.2 * vpFactor);
  const maxPx = Math.round(14.5 * vpFactor);
  const raw = (brushWidth || 8) * zoomFactor * 0.85 * vpFactor;
  return Math.max(minPx, Math.min(maxPx, raw));
}

/** Pure postcard map framing transform (shared with framing fuzz verification). */
export function computePostcardMapTransform(
  x: number,
  y: number,
  w: number,
  h: number,
  trail: readonly WorldCoord[],
  paintStrokes: readonly PaintStroke[],
  enclavesFound: readonly string[]
): PostcardMapTransform {
  const bounds = computeDynamicBounds(trail, paintStrokes, enclavesFound);
  const art = paintStrokes.length > 0 ? measurePaintBounds(paintStrokes) : null;
  if (art) {
    const artW = Math.max(40, art.maxX - art.minX);
    const artH = Math.max(40, art.maxY - art.minY);
    const artCx = (art.minX + art.maxX) * 0.5;
    const artCy = (art.minY + art.maxY) * 0.5;
    const padX = Math.max(24, Math.round(w * 0.06));
    const padTop = Math.max(24, Math.round(h * 0.06));
    const padBottom = Math.max(54, Math.round(h * 0.08));
    const safeRect = { x: x + padX, y: y + padTop, w: Math.max(80, w - padX * 2), h: Math.max(80, h - padTop - padBottom) };
    const scale = Math.max(0.05, Math.min(8.5, Math.min((safeRect.w * 0.86) / artW, (safeRect.h * 0.86) / artH)));
    const offsetX = safeRect.x + safeRect.w * 0.5 - (artCx - bounds.minX) * scale;
    const offsetY = safeRect.y + safeRect.h * 0.5 - (artCy - bounds.minY) * scale;
    const proj: ProjFn = (wx, wy) => ({ px: offsetX + (wx - bounds.minX) * scale, py: offsetY + (wy - bounds.minY) * scale });
    return { bounds, scale, offsetX, offsetY, safeRect, proj };
  }

  const worldW = Math.max(400, bounds.maxX - bounds.minX);
  const worldH = Math.max(400, bounds.maxY - bounds.minY);
  const scale = Math.min((w - 52) / worldW, (h - 52) / worldH);
  const offsetX = x + (w - worldW * scale) * 0.5;
  const offsetY = y + (h - worldH * scale) * 0.5;
  const safeRect = { x: x + 26, y: y + 26, w: w - 52, h: h - 52 };
  const proj: ProjFn = (wx, wy) => ({
    px: offsetX + (wx - bounds.minX) * scale,
    py: offsetY + (wy - bounds.minY) * scale,
  });
  return { bounds, scale, offsetX, offsetY, safeRect, proj };
}

function drawCalligraphicPaintStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: readonly PaintStroke[],
  proj: ProjFn,
  scale: number,
  mapW: number,
  mapH: number
): void {
  for (const stroke of strokes) {
    if (stroke.points.length < 2) continue;
    const pts = stroke.points.map((pt) => {
      const mapped = proj(pt.x, pt.y);
      return {
        px: mapped.px,
        py: mapped.py,
        w: computePostcardStrokeWidthPx(pt.width, scale, mapW, mapH),
      };
    });

    const baseWidth = computePostcardStrokeWidthPx(stroke.width, scale, mapW, mapH);
    let screenSpan = 0;
    for (let i = 1; i < pts.length; i++) {
      screenSpan += Math.hypot(pts[i].px - pts[i - 1].px, pts[i].py - pts[i - 1].py);
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (screenSpan < 0.5) {
      const p = pts[0];
      ctx.fillStyle = stroke.glowColor || stroke.color;
      ctx.shadowColor = stroke.color;
      ctx.shadowBlur = 12;
      ctx.globalAlpha = 0.45;
      ctx.beginPath();
      ctx.arc(p.px, p.py, baseWidth * 1.05, 0, Math.PI * 2);
      ctx.fill();

      ctx.shadowBlur = 6;
      ctx.globalAlpha = 0.97;
      ctx.fillStyle = stroke.color;
      ctx.beginPath();
      ctx.arc(p.px, p.py, baseWidth * 0.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#FFFDF5';
      ctx.beginPath();
      ctx.arc(p.px, p.py, Math.max(0.8, baseWidth * 0.17), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      continue;
    }

    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(pts[0].px, pts[0].py);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].px + pts[i + 1].px) * 0.5;
        const my = (pts[i].py + pts[i + 1].py) * 0.5;
        ctx.quadraticCurveTo(pts[i].px, pts[i].py, mx, my);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.px, last.py);
    };

    // Pass 1: Soft luminous halo
    ctx.strokeStyle = stroke.glowColor || stroke.color;
    ctx.shadowColor = stroke.color;
    ctx.shadowBlur = 14;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = baseWidth * 2.15;
    tracePath();
    ctx.stroke();

    // Pass 2: Calligraphic tapered brush segments
    ctx.shadowBlur = 6;
    ctx.globalAlpha = 0.97;
    ctx.strokeStyle = stroke.color;
    const n = pts.length;
    for (let i = 0; i < n - 1; i++) {
      const t = (i + 0.5) / (n - 1);
      const taper = n <= 3 ? 1 : Math.min(1, Math.min(t * 9 + 0.72, (1 - t) * 9 + 0.72));
      ctx.lineWidth = Math.max(2.0, pts[i].w * taper);
      ctx.beginPath();
      ctx.moveTo(pts[i].px, pts[i].py);
      ctx.lineTo(pts[i + 1].px, pts[i + 1].py);
      ctx.stroke();
    }

    // Pass 3: Luminous silk-ink specular core
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = '#FFFDF5';
    ctx.lineWidth = Math.max(1.1, baseWidth * 0.34);
    tracePath();
    ctx.stroke();
    ctx.restore();
  }
}

export function drawBeijingTrailMap(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  data: FlightPostcardData,
  paintStrokes: PaintStroke[],
  enclavesFound: string[],
  mapRenderer?: MapRenderer | null
): { isGreaterBeijing: boolean; pendingTiles: number } {
  const hasPainting = paintStrokes.length > 0;
  const { bounds, scale, offsetX, offsetY, proj } = computePostcardMapTransform(
    x, y, w, h, data.trail, paintStrokes, enclavesFound
  );

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  // Clean, coordinate-aligned Beijing map tiles with active map style & seamless void fill
  let pendingTiles = 0;
  if (mapRenderer) {
    const viewWorldRect: [number, number, number, number] = [
      bounds.minX - (offsetX - x) / scale,
      bounds.minY - (offsetY - y) / scale,
      w / scale,
      h / scale,
    ];
    pendingTiles = mapRenderer.renderCleanWorldRect(ctx, x, y, w, h, viewWorldRect).pendingTiles;
    ctx.fillStyle = hasPainting ? 'rgba(12, 18, 30, 0.22)' : 'rgba(12, 18, 30, 0.12)';
    ctx.fillRect(x, y, w, h);
  } else {
    // Fallback archival backdrop when no MapRenderer is available
    const bgGrad = ctx.createRadialGradient(x + w * 0.5, y + h * 0.5, 40, x + w * 0.5, y + h * 0.5, w * 0.72);
    bgGrad.addColorStop(0, '#1E2A3B');
    bgGrad.addColorStop(1, '#121A26');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(x, y, w, h);
  }

  // Ultra-faint cartographic graticule
  ctx.strokeStyle = 'rgba(243, 199, 94, 0.055)';
  ctx.lineWidth = 1;
  for (let gx = x + 70; gx < x + w; gx += 70) {
    ctx.beginPath(); ctx.moveTo(gx, y); ctx.lineTo(gx, y + h); ctx.stroke();
  }
  for (let gy = y + 70; gy < y + h; gy += 70) {
    ctx.beginPath(); ctx.moveTo(x, gy); ctx.lineTo(x + w, gy); ctx.stroke();
  }

  // 1. Hairline ring-road & Central Axis reference cues
  drawSubtleAxisAndRings(ctx, proj, scale, x, y, w, h);

  // 2. Discovered Enclave markers (clean star badge only — no translucent blob circles)
  const enclaveSet = new Set(enclavesFound);
  for (const enc of BEIJING_ENCLAVES) {
    if (!enclaveSet.has(enc.id)) continue;
    const p = proj(enc.coord.x, enc.coord.y);
    if (p.px < x + 6 || p.px > x + w - 6 || p.py < y + 6 || p.py > y + h - 6) continue;
    ctx.save();
    ctx.fillStyle = '#F5B82E';
    ctx.beginPath();
    ctx.arc(p.px, p.py, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(13, 19, 32, 0.78)';
    const label = `★ ${enc.nameZh}`;
    ctx.font = '800 11px "PingFang SC", sans-serif';
    const lw = ctx.measureText(label).width;
    ctx.fillRect(p.px + 8, p.py - 8, lw + 8, 16);
    ctx.fillStyle = '#FFE48F';
    ctx.fillText(label, p.px + 12, p.py + 4);
    ctx.restore();
  }

  // 3. Landmarks with de-overlapped pins & crisp labels
  drawLandmarksLayer(ctx, proj, new Set(data.stampsEarned), hasPainting, x, y, w, h);

  // 4. Flight Trail (omitted in skywriting mode to avoid pen-up positioning clutter over artwork)
  if (data.mode !== 'skywriting' && data.trail.length >= 2) {
    const first = proj(data.trail[0].x, data.trail[0].y);
    const last = proj(data.trail[data.trail.length - 1].x, data.trail[data.trail.length - 1].y);
    ctx.save();
    if (hasPainting) {
      ctx.strokeStyle = 'rgba(243, 199, 94, 0.28)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 5]);
    } else {
      const grad = ctx.createLinearGradient(first.px, first.py, last.px, last.py);
      grad.addColorStop(0, BEIJING_PALETTE.jadeWaterLight);
      grad.addColorStop(0.55, BEIJING_PALETTE.imperialGoldLight);
      grad.addColorStop(1, BEIJING_PALETTE.vermilionLight);
      ctx.strokeStyle = grad;
      ctx.lineWidth = 3.5;
    }
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(first.px, first.py);
    for (let i = 1; i < data.trail.length; i++) {
      const pt = proj(data.trail[i].x, data.trail[i].y);
      ctx.lineTo(pt.px, pt.py);
    }
    ctx.stroke();
    ctx.restore();

    if (!hasPainting) {
      ctx.fillStyle = BEIJING_PALETTE.jadeWaterLight;
      ctx.beginPath(); ctx.arc(first.px, first.py, 5.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = BEIJING_PALETTE.imperialGoldLight;
      ctx.beginPath(); ctx.arc(last.px, last.py, 6.5, 0, Math.PI * 2); ctx.fill();
    }
  }

  // 5. Luminous Calligraphic Sky-Canvas Artwork Overlay
  if (hasPainting) {
    drawCalligraphicPaintStrokes(ctx, paintStrokes, proj, scale, w, h);
    const paletteUsed = Array.from(new Set(paintStrokes.map((s) => s.color))).slice(0, 8);
    const badgeW = 192 + paletteUsed.length * 14;
    const bx = x + 14;
    const by = y + h - 40;
    ctx.fillStyle = 'rgba(13, 19, 32, 0.84)';
    ctx.fillRect(bx, by, badgeW, 28);
    ctx.strokeStyle = 'rgba(245, 184, 46, 0.6)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(bx, by, badgeW, 28);
    ctx.fillStyle = '#FFE48F';
    ctx.font = '700 12px "PingFang SC", sans-serif';
    ctx.fillText(`云端航迹画卷 · ${paintStrokes.length} 笔`, bx + 10, by + 18);
    paletteUsed.forEach((col, i) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(bx + 182 + i * 14, by + 14, 4.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  ctx.restore();

  ctx.strokeStyle = hasPainting ? 'rgba(245, 184, 46, 0.72)' : 'rgba(243, 199, 94, 0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
  return { isGreaterBeijing: bounds.isGreaterBeijing, pendingTiles };
}
