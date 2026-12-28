/**
 * Expedition (摸金模式) shareable 1200x675 postcard layout:
 * Left column: settlement ledger, large high-clarity loot showcase grid, and 4 non-duplicate KPIs.
 * Right column: Greater Beijing trail map above a visual-first aircraft & seal showcase footer.
 * Top-right focal centerpiece: handcrafted embossed Wax Seal (火漆蜡封) for the run rating.
 */

import {
  getAircraftSprite as getImageAircraftSprite,
  getLootIconImage,
} from '../art/imageSprites';
import { getAircraftSprite as getPixelAircraftSprite } from '../art/pixelSprites';
import { BEIJING_PALETTE } from '../art/palette';
import { AIRCRAFT_BY_ID } from '../data/aircraft';
import { RAID_DIFFICULTY_BY_ID, TACTICAL_GEAR_BY_ID } from '../data/expeditionZones';
import { BEIJING_ENCLAVES, ENCLAVE_BY_ID, LANDMARK_BY_ID } from '../data/landmarks';
import type { MapRenderer } from '../engine';
import {
  AIRCRAFT_RANK_META,
  LOOT_RARITY_META,
  type FlightPostcardData,
  type PaintStroke,
  type PostcardExpeditionData,
  type PostcardLootEntry,
} from '../types';
import type { ModeSummaryModel } from './modes/types';
import { drawBeijingTrailMap } from './postcardMap';
import { drawAspectFittedImage, drawRatingWaxSeal } from './postcardSeal';
import { getSkillSpec } from './skills/registry';

export interface ExpeditionPostcardSealDrawers {
  stuntNameZh: Record<string, string>;
  drawVermilionSeal: (ctx: CanvasRenderingContext2D, x: number, y: number, size: number, glyph: string) => void;
  drawEnclaveSeal: (ctx: CanvasRenderingContext2D, x: number, y: number, size: number, glyph: string, accentColor: string) => void;
}

const fmtYuan = (n: number): string => `¥${Math.abs(Math.round(n)).toLocaleString('zh-CN')}`;
const fmtSignedYuan = (n: number): string => {
  const r = Math.round(n);
  return `${r > 0 ? '+' : r < 0 ? '-' : ''}¥${Math.abs(r).toLocaleString('zh-CN')}`;
};

function sortLoot(items: readonly PostcardLootEntry[]): PostcardLootEntry[] {
  return [...items].sort((a, b) => {
    const diff = LOOT_RARITY_META[b.rarity].sortOrder - LOOT_RARITY_META[a.rarity].sortOrder;
    return diff !== 0 ? diff : b.value - a.value;
  });
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function drawLootCard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  item: PostcardLootEntry,
  lost: boolean
): void {
  const meta = LOOT_RARITY_META[item.rarity];
  ctx.save();

  // Base card surface
  ctx.fillStyle = lost ? 'rgba(18, 17, 26, 0.92)' : '#131826';
  ctx.fillRect(x, y, w, h);

  if (!lost) {
    // Subtle top-down rarity tint
    ctx.fillStyle = meta.badgeBg;
    ctx.fillRect(x, y, w, h);
  }

  // Border
  ctx.strokeStyle = lost ? 'rgba(255, 110, 100, 0.42)' : meta.color;
  ctx.lineWidth = lost ? 1.2 : 1.75;
  if (lost) ctx.setLineDash([4, 3]);
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  ctx.setLineDash([]);

  // Generous artwork zone (fills ~68-72% of card height so every loot icon is large & crisp)
  const footerH = h >= 115 ? 36 : 31;
  const artPadX = 8;
  const artPadTop = 6;
  const artBoxW = w - artPadX * 2;
  const artBoxH = Math.max(38, h - footerH - artPadTop);
  const artCx = x + w * 0.5;
  const artCy = y + artPadTop + artBoxH * 0.5;

  // Radial rarity spotlight behind artwork so dark/detailed icons stand out clearly
  if (!lost) {
    const glowR = Math.min(artBoxW, artBoxH) * 0.62;
    const rad = ctx.createRadialGradient(artCx, artCy, 2, artCx, artCy, glowR);
    rad.addColorStop(0, meta.glowColor);
    rad.addColorStop(1, 'rgba(19, 24, 38, 0)');
    ctx.fillStyle = rad;
    ctx.beginPath();
    ctx.arc(artCx, artCy, glowR, 0, Math.PI * 2);
    ctx.fill();
  }

  const img = getLootIconImage(item.itemId);
  if (img) {
    if (lost) ctx.globalAlpha = 0.55;
    drawAspectFittedImage(ctx, img, x + artPadX, y + artPadTop, artBoxW, artBoxH);
    ctx.globalAlpha = 1;
  } else {
    const fallbackSize = Math.min(artBoxW, artBoxH) * 0.68;
    ctx.fillStyle = lost ? 'rgba(255,255,255,0.08)' : meta.badgeBg;
    ctx.fillRect(artCx - fallbackSize * 0.5, artCy - fallbackSize * 0.5, fallbackSize, fallbackSize);
    ctx.fillStyle = lost ? '#9CA3AF' : meta.textColor;
    ctx.font = `800 ${Math.round(fallbackSize * 0.45)}px "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.nameZh.slice(0, 1), artCx, artCy);
    ctx.textBaseline = 'alphabetic';
  }

  // Compact "安全" tag in top-left corner (drawn above artwork)
  if (!lost && item.container === 'safe') {
    ctx.fillStyle = '#F5B82E';
    ctx.fillRect(x + 4, y + 4, 28, 14);
    ctx.fillStyle = '#1B1103';
    ctx.font = '800 9.5px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('安全', x + 18, y + 14);
    ctx.textAlign = 'left';
  }

  // Compact bottom text strip (subtle dark backdrop for effortless legibility)
  ctx.fillStyle = 'rgba(11, 15, 24, 0.72)';
  ctx.fillRect(x + 1, y + h - footerH, w - 2, footerH - 1);

  ctx.textAlign = 'center';
  ctx.fillStyle = lost ? '#A89DA0' : '#F4EEDB';
  ctx.font = h >= 115 ? '700 11.5px "PingFang SC", sans-serif' : '700 10.5px "PingFang SC", sans-serif';
  ctx.fillText(fitText(ctx, item.nameZh, w - 10), x + w * 0.5, y + h - (h >= 115 ? 20 : 17));

  ctx.fillStyle = lost ? '#FF8A80' : meta.textColor;
  ctx.font = h >= 115 ? '800 11px "JetBrains Mono", sans-serif' : '700 10px "JetBrains Mono", sans-serif';
  ctx.fillText(fmtYuan(item.value), x + w * 0.5, y + h - 5);
  ctx.restore();
}

export function drawExpeditionPostcardBody(
  ctx: CanvasRenderingContext2D,
  data: FlightPostcardData,
  summary: ModeSummaryModel,
  exp: PostcardExpeditionData,
  paintStrokes: PaintStroke[],
  enclavesFound: string[],
  mapRenderer: MapRenderer | null | undefined,
  drawers: ExpeditionPostcardSealDrawers
): ReturnType<typeof drawBeijingTrailMap> {
  // === LEFT COLUMN: Raid Settlement Manifest (486 x 502) ===
  const lx = 42;
  const ly = 116;
  const lw = 486;
  const lh = 502;
  const innerX = lx + 14;
  const innerW = lw - 28;

  ctx.fillStyle = '#171C2B';
  ctx.fillRect(lx, ly, lw, lh);
  ctx.strokeStyle = 'rgba(243, 199, 94, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(lx, ly, lw, lh);

  // 1. Header Strip: Status + Difficulty + SkyCoins (rating is showcased as a grand wax seal!)
  const diffName = RAID_DIFFICULTY_BY_ID[exp.difficultyId]?.nameZh ?? '全境摸金';
  const statusColor = exp.extracted ? '#4CD98A' : '#FF6B6B';
  ctx.fillStyle = exp.extracted ? 'rgba(24, 196, 176, 0.2)' : 'rgba(201, 59, 43, 0.24)';
  ctx.fillRect(innerX, ly + 12, innerW, 28);
  ctx.strokeStyle = exp.extracted ? 'rgba(93, 232, 214, 0.55)' : 'rgba(255, 107, 107, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(innerX, ly + 12, innerW, 28);

  ctx.fillStyle = statusColor;
  ctx.font = '800 13.5px "PingFang SC", sans-serif';
  ctx.fillText(exp.extracted ? '撤离成功' : '撤离失败', innerX + 10, ly + 31);
  ctx.fillStyle = '#CFC5A8';
  ctx.font = '700 12px "PingFang SC", sans-serif';
  ctx.fillText(`·  ${diffName}`, innerX + 74, ly + 31);

  if (typeof data.skyCoinsEarned === 'number' && data.skyCoinsEarned > 0) {
    const coinText = `航券 +${Math.round(data.skyCoinsEarned).toLocaleString('zh-CN')}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#F5C451';
    ctx.font = '800 12.5px "JetBrains Mono", "PingFang SC", sans-serif';
    ctx.fillText(coinText, innerX + innerW - 10, ly + 31);
    ctx.textAlign = 'left';
  }

  // 2. Financial Ledger: Extracted Value | Loadout Cost | Net Profit/Loss
  const boxY = ly + 46;
  const boxH = 52;
  const boxGap = 8;
  const boxW = Math.floor((innerW - boxGap * 2) / 3);
  const costSub =
    exp.entryCost > 0 && exp.gearCost > 0
      ? '入场+装备'
      : exp.entryCost > 0
        ? '入场费'
        : exp.gearCost > 0
          ? '战术装备'
          : '免入场';

  const ledgerCells = [
    {
      label: exp.extracted ? '带出总值' : '安全箱保底',
      value: `+${fmtYuan(exp.totalExtractedValue)}`,
      sub: `${exp.keptItems.length} 件藏品`,
      color: '#F5B82E',
    },
    {
      label: '战备投入',
      value: exp.totalCost > 0 ? `-${fmtYuan(exp.totalCost)}` : '¥0',
      sub: costSub,
      color: '#FFB37A',
    },
    {
      label: '本局总盈亏',
      value: fmtSignedYuan(exp.netProfit),
      sub: exp.netProfit >= 0 ? '净盈利' : '净亏损',
      color: exp.netProfit >= 0 ? '#4CD98A' : '#FF766B',
    },
  ];

  ledgerCells.forEach((cell, i) => {
    const cx = innerX + i * (boxW + boxGap);
    ctx.fillStyle = '#111522';
    ctx.fillRect(cx, boxY, boxW, boxH);
    ctx.strokeStyle = i === 2
      ? (exp.netProfit >= 0 ? 'rgba(76, 217, 138, 0.55)' : 'rgba(255, 118, 107, 0.55)')
      : 'rgba(243, 199, 94, 0.24)';
    ctx.lineWidth = i === 2 ? 1.5 : 1;
    ctx.strokeRect(cx, boxY, boxW, boxH);

    ctx.fillStyle = '#9BA6B8';
    ctx.font = '600 10.5px "PingFang SC", sans-serif';
    ctx.fillText(cell.label, cx + 8, boxY + 15);

    ctx.fillStyle = cell.color;
    ctx.font = '800 15px "JetBrains Mono", sans-serif';
    ctx.fillText(fitText(ctx, cell.value, boxW - 14), cx + 8, boxY + 34);

    ctx.fillStyle = '#7C879C';
    ctx.font = '600 9.5px "PingFang SC", sans-serif';
    ctx.fillText(cell.sub, cx + 8, boxY + 47);
  });

  // Equipped gear strip
  const gearNames = exp.equippedGear
    .map((id) => TACTICAL_GEAR_BY_ID[id]?.nameZh ?? id)
    .filter(Boolean);
  ctx.fillStyle = '#8F9BB0';
  ctx.font = '600 10.5px "PingFang SC", sans-serif';
  const gearLine =
    gearNames.length > 0
      ? `携带战备：${gearNames.join(' · ')}`
      : '携带战备：无（轻装跑刀）';
  ctx.fillText(fitText(ctx, gearLine, innerW), innerX, ly + 114);

  // 3. Kept Loot Showcase Grid (dynamically sized so icons are large and easy to read)
  const sortedKept = sortLoot(exp.keptItems);
  const sortedLost = sortLoot(exp.lostItems);
  const hasLost = sortedLost.length > 0;

  const keptHeadY = ly + 134;
  const cardGap = 8;
  let cols: number;
  let keptMaxRows: number;
  let keptCardH: number;

  if (hasLost) {
    cols = 4;
    keptMaxRows = 2;
    keptCardH = 88;
  } else if (sortedKept.length <= 3) {
    cols = Math.max(1, sortedKept.length);
    keptMaxRows = 1;
    keptCardH = 166;
  } else if (sortedKept.length <= 6) {
    cols = 3;
    keptMaxRows = 2;
    keptCardH = 136;
  } else if (sortedKept.length <= 8) {
    cols = 4;
    keptMaxRows = 2;
    keptCardH = 136;
  } else {
    cols = 4;
    keptMaxRows = 3;
    keptCardH = 91;
  }

  const cardW = Math.floor((innerW - cardGap * (cols - 1)) / cols);
  const maxKeptCards = cols * keptMaxRows;
  const shownKept = sortedKept.slice(0, maxKeptCards);
  const extraKept = Math.max(0, sortedKept.length - shownKept.length);

  ctx.fillStyle = '#CFC5A8';
  ctx.font = '800 12px "PingFang SC", sans-serif';
  const keptTitle = `${exp.extracted ? '带出藏品' : '安全箱保底'}（${sortedKept.length}）${extraKept > 0 ? ` · 另+${extraKept}件` : ''}`;
  ctx.fillText(keptTitle, innerX, keptHeadY);

  if (shownKept.length > 0) {
    const gridStartY = keptHeadY + 8;
    shownKept.forEach((item, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      drawLootCard(
        ctx,
        innerX + col * (cardW + cardGap),
        gridStartY + row * (keptCardH + 7),
        cardW,
        keptCardH,
        item,
        false
      );
    });
  } else {
    ctx.fillStyle = 'rgba(207, 197, 168, 0.45)';
    ctx.font = '600 12.5px "PingFang SC", sans-serif';
    ctx.fillText('本局未带出藏品', innerX, keptHeadY + 36);
  }

  // 4. Lost Loot Row (only when failed with cargo bay items lost)
  if (hasLost) {
    const lostCols = 4;
    const lostCardW = Math.floor((innerW - cardGap * (lostCols - 1)) / lostCols);
    const lostHeadY = ly + 334;
    const shownLost = sortedLost.slice(0, lostCols);
    const extraLost = Math.max(0, sortedLost.length - shownLost.length);
    ctx.fillStyle = '#D9A7A2';
    ctx.font = '800 12px "PingFang SC", sans-serif';
    const lostTitle = `货舱遗失（${sortedLost.length}）${extraLost > 0 ? ` · 另+${extraLost}件` : ''}`;
    ctx.fillText(lostTitle, innerX, lostHeadY);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FF766B';
    ctx.font = '800 12px "JetBrains Mono", sans-serif';
    ctx.fillText(`-${fmtYuan(exp.lostValue)}`, innerX + innerW, lostHeadY);
    ctx.textAlign = 'left';

    shownLost.forEach((item, idx) => {
      drawLootCard(
        ctx,
        innerX + idx * (lostCardW + cardGap),
        lostHeadY + 7,
        lostCardW,
        78,
        item,
        true
      );
    });
  }

  // 5. Bottom 4-Cell Run Metrics Strip (zero duplicate 带出总值)
  const metricY = ly + lh - 68;
  const metricH = 54;
  const metricW = Math.floor((innerW - cardGap * 3) / 4);
  summary.metrics.slice(0, 4).forEach((m, idx) => {
    const mx = innerX + idx * (metricW + cardGap);
    ctx.fillStyle = '#121725';
    ctx.fillRect(mx, metricY, metricW, metricH);
    ctx.strokeStyle = 'rgba(243, 199, 94, 0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(mx, metricY, metricW, metricH);

    ctx.fillStyle = '#8F9BB0';
    ctx.font = '600 10.5px "PingFang SC", sans-serif';
    ctx.fillText(m.labelZh, mx + 8, metricY + 18);

    ctx.fillStyle = m.color ?? '#F5B82E';
    ctx.font = '800 13px "JetBrains Mono", "PingFang SC", sans-serif';
    ctx.fillText(fitText(ctx, m.value, metricW - 14), mx + 8, metricY + 40);
  });

  // === RIGHT COLUMN: Beijing Trail Map + Prominent Aircraft & Seals Footer (614 x 502) ===
  const rx = 544;
  const rw = 614;
  const mapH = 354;
  const mapScope = drawBeijingTrailMap(
    ctx, rx, ly, rw, mapH, data, paintStrokes, enclavesFound, mapRenderer
  );

  const footY = ly + mapH + 10;
  const footH = lh - mapH - 10; // 138px generous showcase height
  ctx.fillStyle = '#1A2030';
  ctx.fillRect(rx, footY, rw, footH);
  ctx.strokeStyle = 'rgba(243, 199, 94, 0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(rx, footY, rw, footH);

  // Hero Aircraft Showcase (left side of footer: large sprite + clean two-line Chinese label)
  const craft = AIRCRAFT_BY_ID[data.aircraftId];
  const rankMeta = AIRCRAFT_RANK_META[data.aircraftRank - 1] ?? AIRCRAFT_RANK_META[0];
  const craftBoxX = rx + 14;
  const craftBoxY = footY + 11;
  const craftBoxSize = 116;

  // Subtle dark-gold spotlight medallion behind aircraft
  const spotCx = craftBoxX + craftBoxSize * 0.5;
  const spotCy = craftBoxY + craftBoxSize * 0.5;
  const spotGrad = ctx.createRadialGradient(spotCx, spotCy, 8, spotCx, spotCy, craftBoxSize * 0.56);
  spotGrad.addColorStop(0, 'rgba(245, 196, 81, 0.22)');
  spotGrad.addColorStop(0.65, 'rgba(30, 42, 66, 0.55)');
  spotGrad.addColorStop(1, 'rgba(20, 26, 40, 0)');
  ctx.fillStyle = spotGrad;
  ctx.beginPath();
  ctx.arc(spotCx, spotCy, craftBoxSize * 0.56, 0, Math.PI * 2);
  ctx.fill();

  const pngSprite = getImageAircraftSprite(data.aircraftId, data.skinId);
  if (pngSprite) {
    drawAspectFittedImage(ctx, pngSprite, craftBoxX + 3, craftBoxY + 3, craftBoxSize - 6, craftBoxSize - 6);
  } else {
    const pixelSprite = getPixelAircraftSprite(data.aircraftId, 'level', 0, 3);
    if (pixelSprite) {
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      drawAspectFittedImage(ctx, pixelSprite.canvas, craftBoxX + 6, craftBoxY + 6, craftBoxSize - 12, craftBoxSize - 12);
      ctx.restore();
    }
  }

  // Concise two-layer aircraft info (zero English subtitle, zero verbose stunt dump)
  const textX = craftBoxX + craftBoxSize + 14;
  ctx.fillStyle = BEIJING_PALETTE.imperialGoldLight;
  ctx.font = '800 22px "PingFang SC", sans-serif';
  ctx.fillText(craft.nameZh, textX, footY + 58);

  ctx.fillStyle = '#B8C4D8';
  ctx.font = '700 13px "PingFang SC", "JetBrains Mono", sans-serif';
  const subLine = `Lv.${rankMeta.rank} ${rankMeta.titleZh} · ${getSkillSpec(craft.skillId).nameZh}`;
  ctx.fillText(fitText(ctx, subLine, 196), textX, footY + 86);

  // Vertical divider
  const divX = rx + 346;
  ctx.strokeStyle = 'rgba(243, 199, 94, 0.25)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(divX, footY + 16);
  ctx.lineTo(divX, footY + footH - 16);
  ctx.stroke();

  // Stamps & Enclaves (right side of footer)
  const sealX = divX + 18;
  ctx.fillStyle = '#8F9BB0';
  ctx.font = '600 12px "PingFang SC", "JetBrains Mono", sans-serif';
  const sealHeader =
    enclavesFound.length > 0
      ? `云端印章 (${data.stampsEarned.length}) · 孤岛 (${enclavesFound.length}/${BEIJING_ENCLAVES.length})`
      : `云端印章 (${data.stampsEarned.length})`;
  ctx.fillText(sealHeader, sealX, footY + 34);

  let sealSlot = 0;
  for (const enclaveId of enclavesFound) {
    if (sealSlot >= 4) break;
    const enc = ENCLAVE_BY_ID[enclaveId];
    if (!enc) continue;
    drawers.drawEnclaveSeal(ctx, sealX + sealSlot * 58, footY + 50, 52, enc.sealGlyph, enc.accentColor);
    sealSlot++;
  }
  for (const lmId of data.stampsEarned) {
    if (sealSlot >= 4) break;
    const lm = LANDMARK_BY_ID[lmId];
    if (!lm) continue;
    drawers.drawVermilionSeal(ctx, sealX + sealSlot * 58, footY + 50, 52, lm.sealGlyph);
    sealSlot++;
  }
  if (sealSlot === 0) {
    ctx.fillStyle = 'rgba(207, 197, 168, 0.45)';
    ctx.font = '600 12.5px "PingFang SC", sans-serif';
    ctx.fillText('飞越全境地标以盖印留念', sealX, footY + 82);
  }

  // === FOCAL CENTERPIECE: Embossed Rating Wax Seal (火漆蜡封) ===
  // Stamped proudly at top-right overlapping the archival header & map corner
  const rating = exp.extracted ? exp.rating : undefined;
  if (rating) {
    drawRatingWaxSeal(ctx, 1104, 76, 46, rating.grade, {
      subtitleZh: rating.titleZh,
      tiltDeg: -10,
    });
  } else if (!exp.extracted) {
    drawRatingWaxSeal(ctx, 1104, 76, 42, '失利', {
      themeKey: 'FAIL',
      tiltDeg: -8,
      showRibbons: false,
    });
  }

  return mapScope;
}
