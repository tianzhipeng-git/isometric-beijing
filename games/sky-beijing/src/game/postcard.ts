/**
 * Renders a shareable 1200x675 Beijing Pixel Flight Postcard PNG onto an offscreen canvas.
 * Supports full unlocked Greater Beijing dynamic framing (postcardMap.ts), luminous
 * calligraphic Sky-Canvas artwork ("京城航迹画卷"), Enclave Discovery imperial stamps,
 * Expedition Daily Medals, all modes & outcomes, aircraft sprite, and vermilion seals.
 */

import { getAircraftSprite as getImageAircraftSprite } from '../art/imageSprites';
import { getAircraftSprite as getPixelAircraftSprite } from '../art/pixelSprites';
import { BEIJING_PALETTE } from '../art/palette';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { getSkillSpec } from './skills/registry';
import { BEIJING_ENCLAVES, ENCLAVE_BY_ID, LANDMARK_BY_ID } from '../data/landmarks';
import type { MapRenderer } from '../engine';
import {
  AIRCRAFT_RANK_META,
  type DailyMedal,
  type FlightPostcardData,
  type PaintStroke,
  type StuntId,
} from '../types';
import { getModeDef } from './modes/registry';
import type { ModeSummaryModel } from './modes/types';
import { drawExpeditionPostcardBody } from './postcardExpedition';
import { drawBeijingTrailMap } from './postcardMap';
import { drawAspectFittedImage, drawRatingWaxSeal } from './postcardSeal';

const CARD_W = 1200;
const CARD_H = 675;

const STUNT_NAME_ZH: Record<StuntId, string> = {
  central_axis: '中线穿风',
  thread_cbd: '摩天穿云',
  kunming_skim: '大湖掠水',
  supersonic_dive: '九天俯冲',
  stratosphere_drop: '天降陨星',
  hutong_skimmer: '穿巷贴地',
  ring_drift: '环线漂移',
  storm_graze: '雷云擦肩',
  hazard_smash: '铁翼破障',
  lightning_dodge: '避雷惊鸿',
  enclave_explorer: '孤岛秘境',
};

/**
 * Generates a PNG data URL for the completed run's Beijing Air Mail Flight Postcard.
 * Uses clean DZI map tiles from `mapRenderer` (never the live gameplay canvas).
 * Returns `{ dataUrl: null, pendingTiles: 0 }` when invoked without Canvas2D.
 */
export function renderFlightPostcard(
  data: FlightPostcardData,
  mapRenderer?: MapRenderer | null,
  summaryOverride?: ModeSummaryModel
): { dataUrl: string | null; pendingTiles: number } {
  if (typeof document === 'undefined') return { dataUrl: null, pendingTiles: 0 };
  const canvas = document.createElement('canvas');
  canvas.width = CARD_W;
  canvas.height = CARD_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { dataUrl: null, pendingTiles: 0 };

  const paintStrokes = (data.paintStrokes ?? []).filter((s) => s.points.length >= 2);
  const enclavesFound = data.enclavesFound ?? [];
  const modeDef = getModeDef(data.mode);
  const summary = summaryOverride ?? modeDef.createSession({ dailySeed: data.dailySeed }).buildSummaryModel(data);
  const hasPainting = Boolean(summary.isArtEdition) || paintStrokes.length > 0;

  // 1. Archival lacquer-and-gold frame
  ctx.fillStyle = '#101522';
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  ctx.strokeStyle = hasPainting ? '#E5B454' : BEIJING_PALETTE.imperialGold;
  ctx.lineWidth = 4;
  ctx.strokeRect(14, 14, CARD_W - 28, CARD_H - 28);
  drawAirmailStripes(ctx, 20, 20, CARD_W - 40, 8, hasPainting);
  drawAirmailStripes(ctx, 20, CARD_H - 28, CARD_W - 40, 8, hasPainting);

  // 2. Header bar + Sky-Canvas Art Seal + Outcome Ribbon
  const titleText = hasPainting ? '云端航迹画卷 · CLOUD WINGS CANVAS' : 'CLOUD WINGS · 云端飞翼';
  ctx.fillStyle = BEIJING_PALETTE.imperialGoldLight;
  ctx.font = '800 30px "PingFang SC", "JetBrains Mono", sans-serif';
  ctx.fillText(titleText, 42, 72);

  if (hasPainting) {
    const titleW = ctx.measureText(titleText).width;
    drawVermilionSeal(ctx, 56 + titleW, 43, 36, '画卷');
  }

  ctx.fillStyle = BEIJING_PALETTE.warmStone;
  ctx.font = '600 15px "JetBrains Mono", "PingFang SC", sans-serif';
  const dateLabel = data.dailySeed ?? new Date().toISOString().slice(0, 10);
  const modeHeader = hasPainting ? '天际画布珍藏版' : modeDef.postcardLabel;
  ctx.fillText(`${modeHeader}   |   ${dateLabel}`, 42, 98);

  const isExpeditionCard = data.mode === 'expedition' && Boolean(data.expeditionData);
  if (!isExpeditionCard && summary.ribbonText && summary.ribbonBg && summary.ribbonFg) {
    ctx.font = '800 16px "PingFang SC", "JetBrains Mono", sans-serif';
    const textW = ctx.measureText(summary.ribbonText).width;
    const rx = CARD_W - 42 - (textW + 34);
    const ry = 46;
    ctx.fillStyle = summary.ribbonBg;
    ctx.fillRect(rx, ry, textW + 34, 38);
    ctx.strokeStyle = '#FFF2C8';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx, ry, textW + 34, 38);
    ctx.fillStyle = summary.ribbonFg;
    ctx.fillText(summary.ribbonText, rx + 17, ry + 25);
  }

  // 3 & 4. Mode-specific Expedition Manifest or Standard Map + Telemetry Panel
  const mapScope =
    data.mode === 'expedition' && data.expeditionData
      ? drawExpeditionPostcardBody(
          ctx,
          data,
          summary,
          data.expeditionData,
          paintStrokes,
          enclavesFound,
          mapRenderer,
          { stuntNameZh: STUNT_NAME_ZH, drawVermilionSeal, drawEnclaveSeal }
        )
      : (() => {
          const scope = drawBeijingTrailMap(
            ctx, 42, 118, 710, 475, data, paintStrokes, enclavesFound, mapRenderer
          );
          drawTelemetryPanel(ctx, 776, 118, 382, 475, data, summary, hasPainting, enclavesFound);
          return scope;
        })();

  // 5. Footer
  ctx.fillStyle = '#7E889C';
  ctx.font = '600 13px "JetBrains Mono", "PingFang SC", sans-serif';
  const scopeLabel = mapScope.isGreaterBeijing
    ? 'CLOUD WINGS FULL MAP · 17408×17408 (12.5m/px)'
    : 'CLOUD WINGS AERIAL CHART · 12.5m/px';
  ctx.fillText(`CLOUD WINGS PIXEL-ART AERIAL EXPRESS · ${scopeLabel}`, 42, CARD_H - 42);

  try {
    return { dataUrl: canvas.toDataURL('image/png'), pendingTiles: mapScope.pendingTiles };
  } catch {
    return { dataUrl: null, pendingTiles: 0 };
  }
}

export function renderFlightPostcardDataUrl(
  data: FlightPostcardData,
  mapRenderer?: MapRenderer | null,
  summaryOverride?: ModeSummaryModel
): string | null {
  return renderFlightPostcard(data, mapRenderer, summaryOverride).dataUrl;
}

function drawTelemetryPanel(
  ctx: CanvasRenderingContext2D,
  panelX: number,
  panelY: number,
  panelW: number,
  panelH: number,
  data: FlightPostcardData,
  summary: ReturnType<ReturnType<typeof getModeDef>['createSession']>['buildSummaryModel'] extends (...args: never[]) => infer R ? R : never,
  hasPainting: boolean,
  enclavesFound: string[]
): void {
  const isSeal = summary.crestKind === 'seal';
  ctx.fillStyle = '#1A2030';
  ctx.fillRect(panelX, panelY, panelW, panelH);
  ctx.strokeStyle = 'rgba(243, 199, 94, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(panelX, panelY, panelW, panelH);

  // Rating Wax Seal centerpiece (or Imperial Seal Crest)
  if (isSeal) {
    drawRatingWaxSeal(ctx, panelX + 64, panelY + 62, 42, summary.crestText, {
      themeKey: summary.crestAccent === 'gold' ? 'SS' : 'S',
      tiltDeg: -6,
      showRibbons: false,
    });
  } else {
    drawRatingWaxSeal(ctx, panelX + 64, panelY + 62, 43, summary.crestText, {
      tiltDeg: -10,
      showRibbons: summary.crestText === 'S+' || summary.crestText === 'S',
    });
  }

  ctx.fillStyle = '#9BA6B8';
  ctx.font = '600 12px "PingFang SC", sans-serif';
  ctx.fillText(summary.headlineLabelZh, panelX + 124, panelY + 40);
  ctx.fillStyle = '#FFF6DF';
  ctx.font = '800 30px "JetBrains Mono", sans-serif';
  ctx.fillText(summary.headlineValue, panelX + 124, panelY + 78);
  if (summary.headlineSubtext) {
    ctx.fillStyle = '#68E4CD';
    ctx.font = '700 12px "PingFang SC", "JetBrains Mono", sans-serif';
    ctx.fillText(summary.headlineSubtext, panelX + 124, panelY + 100);
  }

  // Prominent Aircraft Showcase (larger sprite, clean Chinese text)
  const craft = AIRCRAFT_BY_ID[data.aircraftId];
  const rankMeta = AIRCRAFT_RANK_META[data.aircraftRank - 1] ?? AIRCRAFT_RANK_META[0];
  ctx.fillStyle = '#232B3E';
  ctx.fillRect(panelX + 20, panelY + 118, panelW - 40, 88);
  const spotCx = panelX + 68;
  const spotCy = panelY + 162;
  const spotGrad = ctx.createRadialGradient(spotCx, spotCy, 6, spotCx, spotCy, 42);
  spotGrad.addColorStop(0, 'rgba(245, 196, 81, 0.22)');
  spotGrad.addColorStop(1, 'rgba(35, 43, 62, 0)');
  ctx.fillStyle = spotGrad;
  ctx.beginPath();
  ctx.arc(spotCx, spotCy, 42, 0, Math.PI * 2);
  ctx.fill();

  const pngSprite = getImageAircraftSprite(data.aircraftId, data.skinId);
  if (pngSprite) {
    drawAspectFittedImage(ctx, pngSprite, panelX + 28, panelY + 122, 80, 80);
  } else {
    const pixelSprite = getPixelAircraftSprite(data.aircraftId, 'level', 0, 3);
    if (pixelSprite) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      drawAspectFittedImage(ctx, pixelSprite.canvas, panelX + 30, panelY + 124, 76, 76);
      ctx.restore();
    }
  }
  ctx.fillStyle = BEIJING_PALETTE.imperialGoldLight;
  ctx.font = '800 20px "PingFang SC", sans-serif';
  ctx.fillText(craft.nameZh, panelX + 118, panelY + 156);
  ctx.fillStyle = '#B8C4D8';
  ctx.font = '700 12.5px "PingFang SC", "JetBrains Mono", sans-serif';
  ctx.fillText(`Lv.${rankMeta.rank} ${rankMeta.titleZh} · ${getSkillSpec(craft.skillId).nameZh}`, panelX + 118, panelY + 182);

  // Mode-supplied 2x2 Stats grid
  summary.metrics.slice(0, 4).forEach((item, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const sx = panelX + 20 + col * 176;
    const sy = panelY + 218 + row * 56;
    ctx.fillStyle = '#151A28';
    ctx.fillRect(sx, sy, 166, 46);
    ctx.fillStyle = '#8F9BB0';
    ctx.font = '600 11px "PingFang SC", sans-serif';
    ctx.fillText(item.labelZh, sx + 10, sy + 17);
    ctx.fillStyle = item.color ?? '#F5B82E';
    ctx.font = '800 15px "JetBrains Mono", "PingFang SC", sans-serif';
    ctx.fillText(item.value.slice(0, 18), sx + 10, sy + 38);
  });

  // Stunts row (compact)
  ctx.fillStyle = '#8F9BB0';
  ctx.font = '600 12px "PingFang SC", sans-serif';
  ctx.fillText('云端特技', panelX + 20, panelY + 348);
  const stuntsText =
    data.stuntsPerformed.length > 0
      ? data.stuntsPerformed.map((id) => STUNT_NAME_ZH[id] ?? id).join(' · ')
      : hasPainting
        ? '天际丹青'
        : '云端巡航';
  ctx.fillStyle = '#E8E0C8';
  ctx.font = '700 13.5px "PingFang SC", sans-serif';
  ctx.fillText(stuntsText.slice(0, 28), panelX + 20, panelY + 369);

  // Vermilion Landmark Seals + Imperial Jade-Gold Enclave Discovery Stamps
  ctx.fillStyle = '#8F9BB0';
  ctx.font = '600 12px "PingFang SC", sans-serif';
  const sealHeader =
    enclavesFound.length > 0
      ? `云端印章 (${data.stampsEarned.length}) · 孤岛秘章 (${enclavesFound.length}/${BEIJING_ENCLAVES.length})`
      : `云端印章 (${data.stampsEarned.length})`;
  ctx.fillText(sealHeader, panelX + 20, panelY + 398);

  let sealSlot = 0;
  for (const enclaveId of enclavesFound) {
    if (sealSlot >= 6) break;
    const enc = ENCLAVE_BY_ID[enclaveId];
    if (!enc) continue;
    drawEnclaveSeal(ctx, panelX + 20 + sealSlot * 56, panelY + 410, 48, enc.sealGlyph, enc.accentColor);
    sealSlot++;
  }
  for (const lmId of data.stampsEarned) {
    if (sealSlot >= 6) break;
    const lm = LANDMARK_BY_ID[lmId];
    if (!lm) continue;
    drawVermilionSeal(ctx, panelX + 20 + sealSlot * 56, panelY + 410, 48, lm.sealGlyph);
    sealSlot++;
  }
  if (sealSlot === 0) {
    ctx.fillStyle = 'rgba(207, 197, 168, 0.45)';
    ctx.font = '600 13px "PingFang SC", sans-serif';
    ctx.fillText('飞越全境地标以盖印留念', panelX + 20, panelY + 438);
  }
}

function drawAirmailStripes(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  artMode: boolean
): void {
  const step = 28;
  for (let px = x; px < x + w; px += step) {
    const even = Math.floor((px - x) / step) % 2 === 0;
    ctx.fillStyle = artMode
      ? even ? '#D99B38' : '#B86BFF'
      : even ? BEIJING_PALETTE.vermilion : BEIJING_PALETTE.jadeWater;
    ctx.fillRect(px, y, Math.min(18, x + w - px), h);
  }
}

function drawVermilionSeal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  glyph: string
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(194, 66, 43, 0.16)';
  ctx.fillRect(x, y, size, size);
  ctx.strokeStyle = BEIJING_PALETTE.vermilionLight;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(x + 1, y + 1, size - 2, size - 2);
  ctx.fillStyle = BEIJING_PALETTE.vermilionLight;
  ctx.font = `800 ${Math.round(size * 0.34)}px "Songti SC", "PingFang SC", serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph.slice(0, 2), x + size * 0.5, y + size * 0.52);
  ctx.restore();
}

function drawEnclaveSeal(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  glyph: string,
  accentColor: string
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(245, 184, 46, 0.16)';
  ctx.fillRect(x, y, size, size);
  ctx.strokeStyle = '#F5B82E';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(x + 1, y + 1, size - 2, size - 2);
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.2;
  ctx.strokeRect(x + 4, y + 4, size - 8, size - 8);
  ctx.fillStyle = '#FFE48F';
  ctx.font = '800 15px "Songti SC", "PingFang SC", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(glyph.slice(0, 2), x + size * 0.5, y + size * 0.44);
  ctx.fillStyle = accentColor;
  ctx.font = '700 9px "PingFang SC", sans-serif';
  ctx.fillText('飞地', x + size * 0.5, y + size * 0.78);
  ctx.restore();
}

/** Triggers a browser PNG download of the rendered postcard. */
export function triggerPostcardDownload(
  dataUrl: string,
  filename = `cloud-wings-postcard-${new Date().toISOString().slice(0, 10)}.png`
): void {
  if (typeof document === 'undefined') return;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
