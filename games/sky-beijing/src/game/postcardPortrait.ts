/**
 * Vertical 1080×1920 Skywriting mobile wallpaper / short-video cover PNG renderer,
 * plus clipboard copy (`navigator.clipboard.write`) and Web Share API (`navigator.share`) helpers.
 */

import { getAircraftSprite as getImageAircraftSprite } from '../art/imageSprites';
import { BEIJING_PALETTE } from '../art/palette';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import type { MapRenderer } from '../engine';
import type { FlightPostcardData } from '../types';
import type { ModeSummaryModel } from './modes/types';
import { drawBeijingTrailMap } from './postcardMap';
import { drawAspectFittedImage } from './postcardSeal';

const PORTRAIT_W = 1080;
const PORTRAIT_H = 1920;

export function renderSkywritingPortraitPostcard(
  data: FlightPostcardData,
  mapRenderer?: MapRenderer | null,
  summary?: ModeSummaryModel
): { dataUrl: string | null; pendingTiles: number } {
  if (typeof document === 'undefined') return { dataUrl: null, pendingTiles: 0 };
  const canvas = document.createElement('canvas');
  canvas.width = PORTRAIT_W;
  canvas.height = PORTRAIT_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl: null, pendingTiles: 0 };

  const paintStrokes = (data.paintStrokes ?? []).filter((s) => s.points.length >= 2);
  const enclavesFound = data.enclavesFound ?? [];
  const craft = AIRCRAFT_BY_ID[data.aircraftId];
  const title = data.skywritingTitle?.trim() || '云端航迹画卷';
  const dateLabel = new Date().toISOString().slice(0, 10);

  // 1. Background lacquer & gold border
  ctx.fillStyle = '#0E1320';
  ctx.fillRect(0, 0, PORTRAIT_W, PORTRAIT_H);

  ctx.strokeStyle = '#E5B454';
  ctx.lineWidth = 5;
  ctx.strokeRect(22, 22, PORTRAIT_W - 44, PORTRAIT_H - 44);

  // Top & bottom airmail stripes
  const step = 36;
  for (let px = 30; px < PORTRAIT_W - 30; px += step) {
    const even = Math.floor((px - 30) / step) % 2 === 0;
    ctx.fillStyle = even ? '#D99B38' : '#B86BFF';
    const segW = Math.min(22, PORTRAIT_W - 30 - px);
    ctx.fillRect(px, 30, segW, 10);
    ctx.fillRect(px, PORTRAIT_H - 40, segW, 10);
  }

  // 2. Header
  ctx.fillStyle = BEIJING_PALETTE.imperialGoldLight;
  ctx.font = '900 44px "PingFang SC", "JetBrains Mono", sans-serif';
  ctx.fillText('云端飞翼 · 天际彩绘', 58, 114);

  ctx.fillStyle = '#A8B3C5';
  ctx.font = '600 21px "JetBrains Mono", "PingFang SC", sans-serif';
  ctx.fillText(`CLOUD WINGS STUDIO   |   ${dateLabel}`, 58, 152);

  // Vermilion seal on top right
  const sx = PORTRAIT_W - 134;
  const sy = 64;
  ctx.save();
  ctx.fillStyle = 'rgba(194, 66, 43, 0.2)';
  ctx.fillRect(sx, sy, 76, 76);
  ctx.strokeStyle = BEIJING_PALETTE.vermilionLight;
  ctx.lineWidth = 3;
  ctx.strokeRect(sx + 1, sy + 1, 74, 74);
  ctx.fillStyle = BEIJING_PALETTE.vermilionLight;
  ctx.font = '900 28px "Songti SC", "PingFang SC", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('彩绘', sx + 38, sy + 39);
  ctx.restore();

  // 3. Large vertical Beijing Map + Artwork Viewport (964 × 1240)
  const mapScope = drawBeijingTrailMap(
    ctx,
    58,
    188,
    PORTRAIT_W - 116,
    1240,
    data,
    paintStrokes,
    enclavesFound,
    mapRenderer
  );

  // 4. Bottom Artwork Caption & Flight Telemetry Card
  const cardY = 1460;
  const cardW = PORTRAIT_W - 116;
  const cardH = 356;
  ctx.fillStyle = '#181F30';
  ctx.fillRect(58, cardY, cardW, cardH);
  ctx.strokeStyle = 'rgba(243, 199, 94, 0.48)';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(58, cardY, cardW, cardH);

  // Artwork title
  ctx.fillStyle = '#FFF6DF';
  ctx.font = '900 42px "PingFang SC", "JetBrains Mono", sans-serif';
  ctx.fillText(title.slice(0, 20), 92, cardY + 74);

  // Palette dots
  const uniqueColors = Array.from(new Set(paintStrokes.map((s) => s.color))).slice(0, 8);
  uniqueColors.forEach((col, i) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(98 + i * 28, cardY + 112, 8.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });

  // Prominent aircraft showcase
  const pngSprite = getImageAircraftSprite(data.aircraftId, data.skinId);
  if (pngSprite) {
    const spotCx = 58 + cardW - 96;
    const spotCy = cardY + 96;
    const spotGrad = ctx.createRadialGradient(spotCx, spotCy, 12, spotCx, spotCy, 74);
    spotGrad.addColorStop(0, 'rgba(245, 196, 81, 0.24)');
    spotGrad.addColorStop(1, 'rgba(24, 31, 48, 0)');
    ctx.fillStyle = spotGrad;
    ctx.beginPath();
    ctx.arc(spotCx, spotCy, 74, 0, Math.PI * 2);
    ctx.fill();
    drawAspectFittedImage(ctx, pngSprite, spotCx - 66, spotCy - 66, 132, 132);
  }
  ctx.fillStyle = BEIJING_PALETTE.imperialGoldLight;
  ctx.font = '800 24px "PingFang SC", sans-serif';
  ctx.fillText(`执飞机型 · ${craft.nameZh}`, 92, cardY + 168);

  // 3 compact metrics
  const metrics = summary?.metrics.slice(0, 3) ?? [
    { labelZh: '成片笔触', value: `${paintStrokes.length} 笔`, color: '#F5B82E' },
    { labelZh: '执飞里程', value: `${data.distanceKm.toFixed(1)} km`, color: '#68E4CD' },
    { labelZh: '航迹色彩', value: `${uniqueColors.length} 色`, color: '#C075FF' },
  ];
  const cellW = Math.floor((cardW - 88) / 3);
  metrics.forEach((m, idx) => {
    const cx = 92 + idx * (cellW + 16);
    const cy = cardY + 196;
    ctx.fillStyle = '#111624';
    ctx.fillRect(cx, cy, cellW, 118);
    ctx.strokeStyle = 'rgba(243, 199, 94, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx, cy, cellW, 118);
    ctx.fillStyle = '#8F9BB0';
    ctx.font = '600 18px "PingFang SC", sans-serif';
    ctx.fillText(m.labelZh, cx + 18, cy + 40);
    ctx.fillStyle = m.color ?? '#F5B82E';
    ctx.font = '900 32px "JetBrains Mono", "PingFang SC", sans-serif';
    ctx.fillText(m.value.slice(0, 12), cx + 18, cy + 90);
  });

  // 5. Footer
  ctx.fillStyle = '#7E889C';
  ctx.font = '600 17px "JetBrains Mono", sans-serif';
  ctx.fillText('CLOUD WINGS · AERIAL ART · 1080×1920', 58, PORTRAIT_H - 60);

  try {
    return { dataUrl: canvas.toDataURL('image/png'), pendingTiles: mapScope.pendingTiles };
  } catch {
    return { dataUrl: null, pendingTiles: 0 };
  }
}

async function dataUrlToPngBlob(dataUrl: string): Promise<Blob> {
  const res = await fetch(dataUrl);
  return await res.blob();
}

export async function copyPostcardToClipboard(dataUrl: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return false;
  }
  try {
    const blob = await dataUrlToPngBlob(dataUrl);
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch {
    return false;
  }
}

export function canNativeSharePostcard(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined';
}

export async function sharePostcardImage(dataUrl: string, title = '云端飞翼 · 天际彩绘'): Promise<boolean> {
  if (!canNativeSharePostcard()) return false;
  try {
    const blob = await dataUrlToPngBlob(dataUrl);
    const file = new File([blob], `cloud-wings-${new Date().toISOString().slice(0, 10)}.png`, { type: 'image/png' });
    if (navigator.canShare && !navigator.canShare({ files: [file] })) return false;
    await navigator.share({ files: [file], title });
    return true;
  } catch {
    return false;
  }
}
