/**
 * Mode 2 Loot Crate & Dropped Loot Bag world-space render helpers
 * split from `expeditionRenderer.ts` so every renderer stays cleanly under 500 lines.
 */

import { CRATE_BY_TIER } from '../data/expeditionZones';
import type { ActiveCrate, CrateTier, DroppedLootBag, WorldCoord } from '../types';
import { getEntityShadowCanvas, getEntitySprite, type EntitySpriteKey } from './imageSprites';
import { hexToRgba } from './palette';
import type { WorldToScreenFn } from './vfx';

export interface CrateRenderContext {
  playerCoord: WorldCoord;
  w2s: WorldToScreenFn;
  zoom: number;
  viewportW: number;
  viewportH: number;
  time: number;
}

const CRATE_SPRITE_KEY: Record<CrateTier, EntitySpriteKey> = {
  common: 'crate-common',
  royal: 'crate-royal',
  secret: 'crate-secret',
  enclave_vault: 'crate-secret',
};

const inView = (x: number, y: number, w: number, h: number, pad: number) =>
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

export function drawArcProgress(
  ctx: CanvasRenderingContext2D,
  r: number,
  prog01: number,
  color: string,
  trackW: number,
  arcW: number
): number {
  ctx.strokeStyle = 'rgba(10, 14, 24, 0.76)';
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

export function drawExpeditionLootCrate(
  ctx: CanvasRenderingContext2D,
  crate: ActiveCrate,
  p: CrateRenderContext,
  isActiveScan: boolean,
  isRedPing: boolean
): void {
  const { w2s, zoom, viewportW, viewportH, time, playerCoord } = p;
  const scr = w2s(crate.coord.x, crate.coord.y);
  const def = CRATE_BY_TIER[crate.tier];
  const searchPx = Math.max(22, def.searchRadius * zoom);
  if (!inView(scr.x, scr.y, viewportW, viewportH, Math.max(110, searchPx + 40))) return;

  const spriteKey = CRATE_SPRITE_KEY[crate.tier];
  const sprite = getEntitySprite(spriteKey);
  const shadow = getEntityShadowCanvas(spriteKey);
  const sz = Math.max(28, Math.min(54, 34 * Math.max(0.85, zoom * 0.56))) * (crate.tier === 'enclave_vault' ? 1.18 : 1);

  ctx.save();
  ctx.translate(scr.x, scr.y);
  if (crate.depleted) {
    for (let i = 0; i < 2; i++) {
      const ph = (time * 0.55 + i * 0.5) % 1;
      ctx.fillStyle = `rgba(175, 190, 205, ${(1 - ph) * 0.26})`;
      ctx.beginPath();
      ctx.arc(Math.sin(time * 2 + i * 3) * 5, -6 - ph * 22, 4 + ph * 8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 0.42;
    if (sprite) ctx.drawImage(sprite, -sz * 0.5, -sz * 0.5, sz, sz);
    ctx.restore();
    return;
  }

  const pulse = 0.5 + 0.5 * Math.sin(time * 3.8 + scr.x * 0.02);
  const pH = crate.tier === 'enclave_vault' ? 128 : crate.tier === 'secret' ? 96 : crate.tier === 'royal' ? 68 : 42;
  const pW = crate.tier === 'enclave_vault' ? 16 : crate.tier === 'secret' ? 12 : 9;
  const pg = ctx.createLinearGradient(0, 0, 0, -pH);
  pg.addColorStop(0, hexToRgba(def.accentColor, 0.44 + pulse * 0.14));
  pg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = pg;
  ctx.beginPath();
  ctx.moveTo(-pW, 0);
  ctx.lineTo(-pW * 0.35, -pH);
  ctx.lineTo(pW * 0.35, -pH);
  ctx.lineTo(pW, 0);
  ctx.closePath();
  ctx.fill();
  drawGlow(ctx, sz * 0.15, sz * 0.92, def.accentColor, 0.38);

  if (crate.tier === 'enclave_vault') {
    ctx.strokeStyle = hexToRgba('#F5B82E', 0.85);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, sz * (0.68 + pulse * 0.08), 0, Math.PI * 2);
    ctx.stroke();
  }
  const dist = Math.hypot(playerCoord.x - crate.coord.x, playerCoord.y - crate.coord.y);
  if (isActiveScan || dist <= def.searchRadius * 2.5) {
    const inside = dist <= def.searchRadius;
    ctx.strokeStyle = hexToRgba(inside ? '#38E8D8' : def.accentColor, inside ? 0.72 : 0.38);
    ctx.lineWidth = inside ? 2 : 1.4;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.arc(0, 0, searchPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  if (isRedPing) {
    // Gold-red diamond treasure pulse & beacon (distinct from red combat lock-on brackets)
    const ph = (time * 1.15) % 1;
    const dr = sz * 0.62 + ph * 36;
    ctx.strokeStyle = hexToRgba('#F5B82E', (1 - ph) * 0.88);
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(0, -dr);
    ctx.lineTo(dr, 0);
    ctx.lineTo(0, dr);
    ctx.lineTo(-dr, 0);
    ctx.closePath();
    ctx.stroke();

    const innerD = sz * (0.62 + pulse * 0.08);
    ctx.strokeStyle = hexToRgba('#FF4655', 0.82);
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(0, -innerD);
    ctx.lineTo(innerD, 0);
    ctx.lineTo(0, innerD);
    ctx.lineTo(-innerD, 0);
    ctx.closePath();
    ctx.stroke();

    const rpH = pH + 34;
    const rpg = ctx.createLinearGradient(0, 0, 0, -rpH);
    rpg.addColorStop(0, hexToRgba('#F5B82E', 0.36 + pulse * 0.14));
    rpg.addColorStop(0.55, hexToRgba('#FF4655', 0.24));
    rpg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rpg;
    ctx.beginPath();
    ctx.moveTo(-pW * 0.65, 0);
    ctx.lineTo(-pW * 0.2, -rpH);
    ctx.lineTo(pW * 0.2, -rpH);
    ctx.lineTo(pW * 0.65, 0);
    ctx.closePath();
    ctx.fill();
  }
  if (shadow) {
    ctx.globalAlpha = 0.32;
    ctx.drawImage(shadow, -sz * 0.5 - 5, -sz * 0.5 - 6, sz, sz);
    ctx.globalAlpha = 1;
  }
  if (sprite) ctx.drawImage(sprite, -sz * 0.5, -sz * 0.5, sz, sz);
  else {
    ctx.fillStyle = def.accentColor;
    ctx.fillRect(-sz * 0.3, -sz * 0.3, sz * 0.6, sz * 0.6);
  }

  const total = crate.items.length;
  for (let i = 0; i < total; i++) {
    const slot = crate.items[i];
    ctx.fillStyle = slot.taken ? 'rgba(255,255,255,0.22)' : slot.revealed ? '#F5B82E' : def.accentColor;
    ctx.beginPath();
    ctx.arc(-((total - 1) * 3) + i * 6, sz * 0.54, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function drawExpeditionDroppedBag(
  ctx: CanvasRenderingContext2D,
  bag: DroppedLootBag,
  p: CrateRenderContext
): void {
  const scr = p.w2s(bag.coord.x, bag.coord.y);
  if (!inView(scr.x, scr.y, p.viewportW, p.viewportH, 70)) return;
  const accent = bag.hasRed ? '#FF4655' : '#F5B82E';
  const pulse = 0.5 + 0.5 * Math.sin(p.time * (bag.hasRed ? 7 : 4.5));
  const sz = Math.max(24, Math.min(42, 30 * Math.max(0.85, p.zoom * 0.52)));
  const bob = Math.sin(p.time * 4.2 + scr.y * 0.03) * 2.5;

  ctx.save();
  ctx.translate(scr.x, scr.y);
  drawGlow(ctx, 3, sz * 0.95, accent, 0.45 + pulse * 0.25);
  drawArcProgress(ctx, sz * 0.58, bag.expiresInSec / 45, bag.expiresInSec < 10 ? '#FF4655' : accent, 3, 2.4);
  const sprite = getEntitySprite('dropped-loot-bag');
  if (sprite) ctx.drawImage(sprite, -sz * 0.46, -sz * 0.46 + bob, sz * 0.92, sz * 0.92);
  else {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0, bob, sz * 0.28, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
