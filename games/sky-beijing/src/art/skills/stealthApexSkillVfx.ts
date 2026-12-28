/**
 * Bespoke Legendary Active Skill VFX for "玄影天穹" (`rocket-pulse-apex`).
 * Strictly preserves aircraft readability:
 * - Under-craft: restrained deep-sapphire aura, painted 2.5D holographic radar ring,
 *   expanding hexagonal shockwaves, and swept supersonic vapor cone BEHIND the hull.
 * - Over-craft: ZERO center fills or fog — only crisp perimeter Lambda-V Mach shockwave
 *   bow well ahead of the nose, wingtip slipstream rails, and rear Mach-diamond wake.
 */

import { hexToRgba } from '../palette';
import { clamp01 } from '../skinOverdriveRenderer';
import { getStealthApexLayer } from '../stealthApexRig';
import { drawFlareStamp, drawGlowStamp } from './skillVfxSprites';
import type { SkillVfxTheme } from './types';

export function drawStealthApexSkillUnder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  time: number,
  theme?: SkillVfxTheme,
  progress01?: number
): void {
  const p = progress01 === undefined ? 0.5 : clamp01(progress01);
  const env = (p < 0.06 ? 0.55 + 0.45 * (p / 0.06) : 1) * (p > 0.82 ? (1 - p) / 0.18 : 1);
  if (env <= 0.01) return;
  const flash = p < 0.18 ? (1 - p / 0.18) ** 2 : 0;
  const c1 = theme?.color ?? '#38BDF8';
  const c2 = theme?.accentColor ?? '#F5C451';

  // Restrained deep-sapphire rim backlight (never washes out the aircraft hull)
  drawGlowStamp(ctx, x, y, (68 + flash * 18) * s, '#0284C7', 0.34 * env);

  ctx.save();
  ctx.translate(x, y);

  // 1. Painted holographic stealth telemetry ring (source-over so colors stay rich, not white)
  const ring = getStealthApexLayer('radarRing');
  if (ring) {
    const ringSz = (124 + flash * 20 + Math.sin(time * 10) * 4) * s;
    ctx.save();
    ctx.rotate(time * 1.6);
    ctx.globalAlpha = 0.54 * env;
    ctx.drawImage(ring, -ringSz * 0.5, -ringSz * 0.5, ringSz, ringSz);
    ctx.restore();
  }

  // 2. Expanding supersonic hexagonal shock rings outside the hull perimeter
  for (let i = 0; i < 2; i++) {
    const ph = (time * 2.8 + i * 0.5) % 1;
    const rad = (44 + ph * 56) * s;
    ctx.strokeStyle = hexToRgba(i === 0 ? c1 : c2, (1 - ph) * 0.78 * env);
    ctx.lineWidth = (2.4 - ph * 1.2) * s;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3 + time * 0.7;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.stroke();
  }

  if (flash > 0.02) {
    ctx.strokeStyle = hexToRgba(c1, flash * 0.85);
    ctx.lineWidth = (3.4 * flash + 1.2) * s;
    ctx.beginPath();
    ctx.arc(0, 0, (48 + (1 - flash) * 56) * s, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawStealthApexSkillOver(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rot: number,
  s: number,
  time: number,
  theme?: SkillVfxTheme,
  progress01?: number
): void {
  const p = progress01 === undefined ? 0.5 : clamp01(progress01);
  const env = (p < 0.06 ? 0.55 + 0.45 * (p / 0.06) : 1) * (p > 0.82 ? (1 - p) / 0.18 : 1);
  if (env <= 0.01) return;
  const flash = p < 0.18 ? (1 - p / 0.18) ** 2 : 0;
  const c1 = theme?.color ?? '#38BDF8';
  const c2 = theme?.accentColor ?? '#F5C451';
  const core = theme?.coreColor ?? '#E0F2FE';
  const pulse = 0.95 + 0.05 * Math.sin(time * 24);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'miter';

  // 1. Twin rear Mach-diamond exhaust lances strictly BEHIND the tail (y >= 28*s)
  for (const side of [-1, 1] as const) {
    const nx = side * 9 * s;
    const lanceLen = (68 + flash * 16) * s * pulse;
    ctx.strokeStyle = hexToRgba('#0284C7', 0.72 * env);
    ctx.lineWidth = 4.6 * s;
    ctx.beginPath();
    ctx.moveTo(nx, 28 * s);
    ctx.lineTo(nx, 28 * s + lanceLen);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(core, 0.86 * env);
    ctx.lineWidth = 1.8 * s;
    ctx.beginPath();
    ctx.moveTo(nx, 28 * s);
    ctx.lineTo(nx, 28 * s + lanceLen * 0.82);
    ctx.stroke();

    // Swept lambda wingtip supersonic slipstream rails strictly OUTSIDE the wingtips
    const wx = side * 42 * s;
    ctx.strokeStyle = hexToRgba(c2, 0.72 * env);
    ctx.lineWidth = 1.7 * s;
    ctx.beginPath();
    ctx.moveTo(wx, 18 * s);
    ctx.lineTo(wx + side * 7 * s, 72 * s);
    ctx.stroke();
  }

  // Travelling Mach-diamond compression rings strictly behind the tail
  for (let i = 0; i < 3; i++) {
    const ph = (time * 6.0 + i / 3) % 1;
    const ry = (32 + ph * 60) * s;
    ctx.strokeStyle = hexToRgba(i % 2 === 0 ? c1 : c2, (1 - ph) * 0.82 * env);
    ctx.lineWidth = (2.0 - ph * 0.9) * s;
    ctx.beginPath();
    ctx.ellipse(0, ry, (11 + ph * 10) * s, (2.6 + ph * 1.8) * s, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 2. Crisp hollow Lambda-V Mach Plasma Bow Blade well AHEAD of the nose & OUTSIDE the wings
  const apexY = (-74 - flash * 12) * s * pulse;
  const wingX = (54 + flash * 8) * s * pulse;
  const wingY = 26 * s;

  ctx.beginPath();
  ctx.moveTo(-wingX, wingY);
  ctx.lineTo(-wingX * 0.48, -16 * s);
  ctx.lineTo(0, apexY);
  ctx.lineTo(wingX * 0.48, -16 * s);
  ctx.lineTo(wingX, wingY);

  // Dark ink backing keeps the cyan-gold shock blade crisp against any map background
  ctx.strokeStyle = hexToRgba('#041024', 0.62 * env);
  ctx.lineWidth = 6.2 * s;
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(c1, 0.92 * env);
  ctx.lineWidth = 3.4 * s;
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(core, 0.88 * env);
  ctx.lineWidth = 1.2 * s;
  ctx.stroke();

  // Secondary champagne-gold outer shock refraction chevron
  ctx.beginPath();
  ctx.moveTo(-wingX * 1.14, wingY + 8 * s);
  ctx.lineTo(0, apexY - 8 * s);
  ctx.lineTo(wingX * 1.14, wingY + 8 * s);
  ctx.strokeStyle = hexToRgba(c2, 0.68 * env);
  ctx.lineWidth = 1.5 * s;
  ctx.stroke();

  // Compact nose Mach-point glint well ahead of the nose tip (zero overlap with fuselage)
  drawFlareStamp(ctx, 0, apexY, (28 + flash * 12) * s, (6 + flash * 3) * s, 0, c1, 0.8 * env);
  drawGlowStamp(ctx, 0, apexY, (10 + flash * 6) * s, c2, 0.68 * env);

  ctx.restore();
}
