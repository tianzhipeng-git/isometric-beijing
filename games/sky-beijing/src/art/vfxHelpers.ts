/**
 * Shared palette tables and pure Canvas2D helper routines extracted from `vfx.ts`
 * so `vfx.ts` stays cleanly under the 600-line file cap.
 */

import type { BurstPreset } from '../types';
import { BEIJING_PALETTE, hexToRgba } from './palette';

export const BURST_COLORS: Record<BurstPreset, readonly string[]> = {
  gold: [BEIJING_PALETTE.imperialGoldLight, BEIJING_PALETTE.imperialGold, '#FFF7D1'],
  vermilion: [BEIJING_PALETTE.vermilionLight, BEIJING_PALETTE.vermilion, BEIJING_PALETTE.imperialGoldLight],
  jade: [BEIJING_PALETTE.jadeWaterLight, BEIJING_PALETTE.jadeWater, '#E9FFF9'],
  cyan: [BEIJING_PALETTE.neonCbdCyan, '#A8F8FF', '#FFFFFF'],
  storm: ['#7FA3C9', '#DCEEFF', BEIJING_PALETTE.neonCbdCyan],
  feathers: [BEIJING_PALETTE.pigeonWhite, '#DDE3EA', BEIJING_PALETTE.pigeonGrey],
  spark: ['#FFFFFF', BEIJING_PALETTE.imperialGoldLight, BEIJING_PALETTE.lanternAmber],
  flame: ['#FF5A36', '#FFAE34', '#FFF3A8', '#E03B24'],
  imperial: [BEIJING_PALETTE.imperialGoldLight, '#FFF7D6', BEIJING_PALETTE.vermilionLight, BEIJING_PALETTE.jadeWaterLight],
  confetti: [
    BEIJING_PALETTE.vermilionLight, BEIJING_PALETTE.imperialGoldLight,
    BEIJING_PALETTE.jadeWaterLight, BEIJING_PALETTE.neonCbdCyan, BEIJING_PALETTE.duskCoral,
  ],
};

export function drawJaggedArc(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  glowColor: string,
  coreColor: string,
  width: number,
  life: number
): void {
  const segs = 7;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const jitter = Math.min(26, len * 0.12);
  const trace = () => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      const off = Math.sin(seed * 19.3 + i * 7.7) * jitter;
      ctx.lineTo(x1 + dx * t + nx * off, y1 + dy * t + ny * off);
    }
    ctx.lineTo(x2, y2);
  };
  trace();
  ctx.strokeStyle = hexToRgba(glowColor, life * 0.55);
  ctx.lineWidth = width * 2.8;
  ctx.stroke();
  trace();
  ctx.strokeStyle = hexToRgba(coreColor, life * 0.96);
  ctx.lineWidth = Math.max(1.2, width * 0.85);
  ctx.stroke();
}

export function drawRadialRim(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  innerFactor: number,
  edgeColor: string
): void {
  const g = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    Math.min(width, height) * innerFactor,
    width * 0.5,
    height * 0.5,
    Math.hypot(width, height) * 0.58
  );
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, edgeColor);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);
}
