/**
 * Bespoke 16-skin Propulsion & Trail Wake Renderer for Sky Beijing.
 * Renders distinct motifs for every `SkinTrailStyle` (sakura petals, phoenix flame ribbons,
 * dual lightning arcs, cyber glitch ribbons, starlight comets, calligraphy ink strokes,
 * jade lotus streams, dragon mist, flying sword qi, cryo diamonds, solar flares,
 * cobalt porcelain feathers, nebula feather streams, etc.) in aircraft-local coordinates.
 */

import type { SkinSpec, SkinTrailStyle } from '../types';
import { hexToRgba } from './palette';

export interface SkinTrailRenderParams {
  spriteSize: number;
  baseScale: number;
  time: number;
  bank: number;
  throttle: number;
  surge: boolean;
}

function drawWavyRibbon(
  ctx: CanvasRenderingContext2D,
  startX: number, tailY: number, len: number, width: number,
  amp: number, freq: number, phase: number, bank: number,
  cStart: string, cMid: string, cEnd: string
): void {
  const g = ctx.createLinearGradient(startX, tailY, startX, tailY + len);
  g.addColorStop(0, cStart);
  g.addColorStop(0.55, cMid);
  g.addColorStop(1, cEnd);
  ctx.strokeStyle = g;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(startX, tailY);
  const segs = 7;
  for (let i = 1; i <= segs; i++) {
    const f = i / segs;
    const sway = Math.sin(phase - f * freq) * amp * (0.35 + f * 0.85) - bank * f * 7;
    ctx.lineTo(startX + sway, tailY + f * len);
  }
  ctx.stroke();
}

function drawStarDiamond(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.lineTo(x + r * 0.65, y);
  ctx.lineTo(x, y + r);
  ctx.lineTo(x - r * 0.65, y);
  ctx.closePath();
  ctx.fill();
}

/**
 * Draws the skin's bespoke trail motif behind the aircraft (in aircraft-local space, nose = -Y).
 * Returns `true` if a bespoke skin trail was rendered, `false` if `'standard'` / none.
 */
export function drawSkinTrailWake(
  ctx: CanvasRenderingContext2D,
  skin: SkinSpec,
  p: SkinTrailRenderParams
): boolean {
  const style: SkinTrailStyle | undefined = skin.vfx?.trailStyle;
  if (!style || style === 'standard') return false;

  const s = Number.isFinite(p.baseScale) && p.baseScale > 0.05 ? p.baseScale : 1;
  const sz = Number.isFinite(p.spriteSize) && p.spriteSize > 1 ? p.spriteSize : 60;
  const t = Number.isFinite(p.time) ? p.time : 0;
  const thr = Number.isFinite(p.throttle) ? Math.max(0.1, Math.min(2.2, p.throttle)) : 0.6;
  const bank = Number.isFinite(p.bank) ? Math.max(-1, Math.min(1, p.bank)) : 0;
  const tailY = sz * 0.36;
  const len = (22 + thr * 32) * s;
  const c1 = skin.vfx?.auraColor || skin.primaryColor;
  const c2 = skin.vfx?.auraSecondaryColor || skin.accentColor;
  const ex = skin.exhaust;

  switch (style) {
    case 'sakura_ribbon': {
      for (const side of [-1, 1]) {
        drawWavyRibbon(
          ctx, side * sz * 0.14, tailY, len * 1.05, (p.surge ? 3.4 : 2.2) * s,
          7 * s, 5.4, t * 14 + side * 1.4, bank,
          hexToRgba(c1, 0.9), hexToRgba(c2, 0.65), hexToRgba(c1, 0)
        );
      }
      const n = p.surge ? 7 : 4;
      for (let i = 0; i < n; i++) {
        const ph = (t * 2.8 + i / n) % 1;
        const px = Math.sin(t * 5 + i * 2.7) * (8 + ph * 14) * s - bank * ph * 6;
        const py = tailY + ph * len * 1.25;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(t * 4 + i);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c1 : c2, Math.sin(ph * Math.PI) * 0.92);
        ctx.beginPath();
        ctx.ellipse(0, 0, 2.2 * s, 4.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      return true;
    }

    case 'phoenix_flame_ribbon': {
      for (let k = -1; k <= 1; k++) {
        const isCenter = k === 0;
        drawWavyRibbon(
          ctx, k * sz * 0.13, tailY, len * (isCenter ? 1.35 : 1.05),
          (isCenter ? 5.2 : 3.2) * s * (p.surge ? 1.25 : 0.95),
          (isCenter ? 5 : 9) * s, 6.2, t * 18 + k * 1.5, bank,
          hexToRgba('#FFF4C4', 0.95), hexToRgba(c1, 0.85), hexToRgba(c2, 0)
        );
      }
      for (let i = 0; i < (p.surge ? 8 : 4); i++) {
        const ph = (t * 4.2 + i * 0.13) % 1;
        const px = Math.sin(t * 9 + i * 3.1) * (6 + ph * 15) * s;
        const py = tailY + ph * len * 1.3;
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : c1, (1 - ph) * 0.95);
        drawStarDiamond(ctx, px, py, (2.2 + (1 - ph) * 2.4) * s);
      }
      return true;
    }

    case 'steam_ember': {
      for (let i = 0; i < (p.surge ? 6 : 4); i++) {
        const ph = (t * 3.1 + i * 0.17) % 1;
        const side = i % 2 === 0 ? -1 : 1;
        const px = side * sz * 0.14 + Math.sin(t * 6 + i) * 5 * s;
        const py = tailY + ph * len * 1.1;
        const r = (4 + ph * 8) * s;
        const g = ctx.createRadialGradient(px, py, 1, px, py, r);
        g.addColorStop(0, hexToRgba(c2, (1 - ph) * 0.55));
        g.addColorStop(0.55, hexToRgba(c1, (1 - ph) * 0.32));
        g.addColorStop(1, 'rgba(200,122,50,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
      for (let i = 0; i < (p.surge ? 7 : 3); i++) {
        const ph = (t * 6.2 + i * 0.15) % 1;
        ctx.fillStyle = hexToRgba('#FFB86C', (1 - ph) * 0.95);
        ctx.fillRect(Math.sin(i * 7 + t * 14) * 11 * s, tailY + ph * len * 1.2, 2.4 * s, 2.4 * s);
      }
      return true;
    }

    case 'lightning_dual_arc': {
      for (const side of [-1, 1]) {
        const nx = side * sz * 0.18;
        ctx.strokeStyle = hexToRgba(c2, p.surge ? 0.96 : 0.78);
        ctx.lineWidth = (p.surge ? 3.2 : 2.1) * s;
        ctx.beginPath();
        ctx.moveTo(nx, tailY * 0.8);
        for (let i = 1; i <= 6; i++) {
          const f = i / 6;
          const zig = Math.sin(t * 42 + i * 9.3 + side * 4) * (5 + f * 7) * s;
          ctx.lineTo(nx + zig, tailY * 0.8 + f * len * 1.2);
        }
        ctx.stroke();
      }
      // Cross-arc spark between dual arcs
      if (p.surge) {
        const yMid = tailY + len * (0.25 + ((t * 5) % 0.55));
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.8 * s;
        ctx.beginPath();
        ctx.moveTo(-sz * 0.18, yMid);
        ctx.lineTo(0, yMid + Math.sin(t * 55) * 6 * s);
        ctx.lineTo(sz * 0.18, yMid);
        ctx.stroke();
      }
      return true;
    }

    case 'cyber_glitch_ribbon': {
      for (const side of [-1, 1]) {
        const nx = side * sz * 0.14;
        const g = ctx.createLinearGradient(nx, tailY, nx, tailY + len * 1.15);
        g.addColorStop(0, hexToRgba(side < 0 ? c1 : c2, 0.92));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.strokeStyle = g;
        ctx.lineWidth = (p.surge ? 3.8 : 2.4) * s;
        ctx.beginPath();
        ctx.moveTo(nx, tailY);
        ctx.lineTo(nx, tailY + len * 1.15);
        ctx.stroke();
      }
      // Horizontal holographic glitch slices
      for (let i = 0; i < (p.surge ? 7 : 4); i++) {
        const ph = (t * 5.8 + i * 0.19) % 1;
        const gy = tailY + ph * len * 1.1;
        const gx = Math.sin(i * 11 + Math.floor(t * 18)) * 9 * s;
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c1 : c2, (1 - ph) * 0.85);
        ctx.fillRect(gx - 6 * s, gy, 12 * s, 1.8 * s);
      }
      return true;
    }

    case 'starlight_comet': {
      const g = ctx.createLinearGradient(0, tailY, 0, tailY + len * 1.35);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.3, hexToRgba(c1, 0.9));
      g.addColorStop(0.7, hexToRgba(c2, 0.55));
      g.addColorStop(1, 'rgba(99,102,241,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-sz * 0.16, tailY);
      ctx.lineTo(sz * 0.16, tailY);
      ctx.lineTo(0, tailY + len * 1.35);
      ctx.closePath();
      ctx.fill();
      for (let i = 0; i < (p.surge ? 8 : 5); i++) {
        const ph = (t * 3.6 + i * 0.13) % 1;
        const sx = Math.sin(i * 5.3 + t * 7) * (5 + ph * 16) * s;
        const sy = tailY + ph * len * 1.35;
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : '#FFFFFF', (1 - ph) * 0.95);
        drawStarDiamond(ctx, sx, sy, (2.2 + (1 - ph) * 2.2) * s);
      }
      return true;
    }

    case 'calligraphy_ink': {
      // Bold sumi-e calligraphy brush stroke + vermilion seal flecks
      drawWavyRibbon(
        ctx, 0, tailY, len * 1.2, (p.surge ? 8.5 : 5.8) * s,
        6.5 * s, 4.5, t * 10, bank,
        hexToRgba('#111827', 0.92), hexToRgba('#374151', 0.62), 'rgba(17,24,39,0)'
      );
      for (let i = 0; i < (p.surge ? 6 : 3); i++) {
        const ph = (t * 3.2 + i * 0.18) % 1;
        const ix = Math.sin(i * 8.1 + t * 5) * (6 + ph * 12) * s;
        const iy = tailY + ph * len * 1.2;
        ctx.fillStyle = hexToRgba(i === 0 ? c2 : '#111827', (1 - ph) * 0.88);
        ctx.beginPath();
        ctx.arc(ix, iy, (1.6 + (1 - ph) * 2.2) * s, 0, Math.PI * 2);
        ctx.fill();
      }
      return true;
    }

    case 'jade_lotus_stream': {
      for (const side of [-1, 1]) {
        drawWavyRibbon(
          ctx, side * sz * 0.16, tailY, len * 1.25, (p.surge ? 4.2 : 2.8) * s,
          9 * s, 5.0, t * 12 + side * 1.8, bank,
          hexToRgba(c2, 0.9), hexToRgba(c1, 0.72), hexToRgba(c1, 0)
        );
      }
      for (let i = 0; i < (p.surge ? 7 : 4); i++) {
        const ph = (t * 2.9 + i * 0.15) % 1;
        const px = Math.cos(t * 5 + i * 2.2) * (7 + ph * 14) * s;
        const py = tailY + ph * len * 1.2;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(t * 3 + i);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : c1, Math.sin(ph * Math.PI) * 0.9);
        ctx.beginPath();
        ctx.ellipse(0, 0, 2.4 * s, 5.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      return true;
    }

    case 'plasma_rotor_wake': {
      for (const side of [-1, 1]) {
        const nx = side * sz * 0.24;
        for (let k = 0; k < 3; k++) {
          const ph = (t * (p.surge ? 6.2 : 3.8) + k / 3) % 1;
          ctx.strokeStyle = hexToRgba(k === 0 ? c2 : c1, (1 - ph) * 0.85);
          ctx.lineWidth = (2.4 - ph * 1.1) * s;
          ctx.beginPath();
          ctx.arc(nx, tailY * 0.75 + ph * len, (5 + ph * 8) * s, Math.PI * 0.15, Math.PI * 0.85);
          ctx.stroke();
        }
      }
      return true;
    }

    case 'dragon_mist_ribbon': {
      for (const side of [-1, 1]) {
        drawWavyRibbon(
          ctx, side * sz * 0.2, tailY * 0.85, len * 1.3, (p.surge ? 5.2 : 3.4) * s,
          10 * s, 5.8, t * 14 + side * Math.PI, bank,
          hexToRgba(c2, 0.92), hexToRgba(c1, 0.78), hexToRgba(c1, 0)
        );
      }
      for (let i = 0; i < 4; i++) {
        const ph = (t * 2.6 + i * 0.25) % 1;
        const mx = Math.sin(t * 6 + i * 2) * (6 + ph * 11) * s;
        const my = tailY + ph * len * 1.15;
        const mr = (5 + ph * 9) * s;
        const g = ctx.createRadialGradient(mx, my, 1, mx, my, mr);
        g.addColorStop(0, hexToRgba(c1, (1 - ph) * 0.45));
        g.addColorStop(1, 'rgba(5,150,105,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(mx, my, mr, 0, Math.PI * 2);
        ctx.fill();
      }
      return true;
    }

    case 'crimson_plasma_rail': {
      for (const side of [-1, 1]) {
        const nx = side * sz * 0.16;
        const g = ctx.createLinearGradient(nx, tailY, nx, tailY + len * 1.25);
        g.addColorStop(0, '#FFFFFF');
        g.addColorStop(0.3, hexToRgba(c2, 0.95));
        g.addColorStop(0.7, hexToRgba(c1, 0.82));
        g.addColorStop(1, 'rgba(220,38,38,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(nx - 3.2 * s, tailY);
        ctx.lineTo(nx + 3.2 * s, tailY);
        ctx.lineTo(nx, tailY + len * 1.25);
        ctx.closePath();
        ctx.fill();
      }
      return true;
    }

    case 'sword_qi_stream': {
      // Sharp cyan-violet sword-qi energy slashes streaming aft
      const g = ctx.createLinearGradient(0, tailY, 0, tailY + len * 1.35);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.35, hexToRgba(c1, 0.92));
      g.addColorStop(0.75, hexToRgba(c2, 0.72));
      g.addColorStop(1, 'rgba(168,85,247,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-4.5 * s, tailY);
      ctx.lineTo(4.5 * s, tailY);
      ctx.lineTo(0, tailY + len * 1.35);
      ctx.closePath();
      ctx.fill();
      for (let i = 0; i < (p.surge ? 6 : 3); i++) {
        const ph = (t * 5.4 + i * 0.17) % 1;
        const side = i % 2 === 0 ? -1 : 1;
        const qx = side * (8 + ph * 14) * s;
        const qy = tailY + ph * len * 1.15;
        ctx.strokeStyle = hexToRgba(i % 2 === 0 ? c1 : c2, (1 - ph) * 0.92);
        ctx.lineWidth = 2.1 * s;
        ctx.beginPath();
        ctx.moveTo(qx, qy - 5 * s);
        ctx.lineTo(qx, qy + 7 * s);
        ctx.stroke();
      }
      return true;
    }

    case 'apex_mach_diamond_wake': {
      // Twin TVC supersonic ion trails + Mach-diamond shock rings + lambda wingtip vapor ribbons
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const side of [-1, 1]) {
        const nx = side * sz * 0.072;
        const g = ctx.createLinearGradient(nx, tailY, nx, tailY + len * 1.38);
        g.addColorStop(0, '#FFFFFF');
        g.addColorStop(0.28, hexToRgba('#7DD3FC', 0.92));
        g.addColorStop(0.68, hexToRgba(c1, 0.52));
        g.addColorStop(1, 'rgba(56,189,248,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(nx - 3.6 * s, tailY);
        ctx.lineTo(nx + 3.6 * s, tailY);
        ctx.lineTo(nx - bank * 4 * s, tailY + len * 1.38);
        ctx.closePath();
        ctx.fill();

        // Subtle lambda wingtip vortex condensation ribbons
        drawWavyRibbon(
          ctx, side * sz * 0.41, sz * 0.3, len * 0.95, (p.surge ? 2.2 : 1.35) * s,
          3.2 * s, 5.2, t * 14 + side, bank,
          hexToRgba('#E0F2FE', p.surge ? 0.62 : 0.34),
          hexToRgba(c1, 0.24),
          'rgba(56,189,248,0)'
        );
      }
      // Travelling supersonic Mach-diamond pulses
      const ringCount = p.surge ? 4 : 2;
      for (let i = 0; i < ringCount; i++) {
        const ph = (t * 6.8 + i / ringCount) % 1;
        const py = tailY + ph * len * 1.15;
        ctx.strokeStyle = hexToRgba(i % 2 === 0 ? '#E0F2FE' : c2, (1 - ph) * 0.85);
        ctx.lineWidth = (1.8 + (1 - ph) * 1.2) * s;
        ctx.beginPath();
        ctx.ellipse(-bank * ph * 4 * s, py, (6 + ph * 11) * s, (1.8 + ph * 2.2) * s, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
      return true;
    }

    case 'solar_flare_wake': {
      const cg = ctx.createLinearGradient(0, tailY, 0, tailY + len * 1.45);
      cg.addColorStop(0, '#FFFFFF');
      cg.addColorStop(0.28, hexToRgba(c2, 0.96));
      cg.addColorStop(0.65, hexToRgba(c1, 0.82));
      cg.addColorStop(1, 'rgba(234,88,12,0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.moveTo(-sz * 0.22, tailY);
      ctx.lineTo(sz * 0.22, tailY);
      ctx.lineTo(0, tailY + len * 1.45);
      ctx.closePath();
      ctx.fill();
      for (let i = 0; i < (p.surge ? 4 : 2); i++) {
        const ph = (t * 6.5 + i * 0.25) % 1;
        ctx.strokeStyle = hexToRgba(c2, (1 - ph) * 0.9);
        ctx.lineWidth = 2.4 * s;
        ctx.beginPath();
        ctx.ellipse(0, tailY + ph * len * 1.1, (8 + ph * 16) * s, (2.6 + ph * 3) * s, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      return true;
    }

    case 'cobalt_silk_feather': {
      for (const side of [-1, 1]) {
        drawWavyRibbon(
          ctx, side * sz * 0.28, sz * 0.14, len * 1.15, (p.surge ? 3.5 : 2.3) * s,
          7 * s, 4.8, t * 11 + side, bank,
          hexToRgba(c1, 0.88), hexToRgba(c2, 0.72), hexToRgba(c1, 0)
        );
      }
      for (let i = 0; i < (p.surge ? 6 : 3); i++) {
        const ph = (t * 3.1 + i * 0.18) % 1;
        const fx = Math.sin(t * 5 + i * 2.5) * (8 + ph * 14) * s;
        const fy = tailY + ph * len * 1.15;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(Math.sin(t * 4 + i) * 0.5);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : c1, Math.sin(ph * Math.PI) * 0.9);
        ctx.beginPath();
        ctx.ellipse(0, 0, 2.0 * s, 5.2 * s, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      return true;
    }

    case 'nebula_feather_stream': {
      // Soft gossamer nebula-silk streams & twinkling stardust from tail & inner wingtips
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const side of [-1, 1]) {
        drawWavyRibbon(
          ctx, side * sz * 0.12, tailY * 0.92, len * 1.25, (p.surge ? 2.6 : 1.7) * s,
          6.5 * s, 4.8, t * 10 + side * 1.5, bank,
          hexToRgba(c1, 0.42), hexToRgba(c2, 0.24), hexToRgba(ex.outerColor, 0)
        );
      }
      const n = p.surge ? 9 : 6;
      for (let i = 0; i < n; i++) {
        const ph = (t * 2.6 + i / n) % 1;
        const nx = Math.sin(t * 4.5 + i * 2.9) * (5 + ph * 16) * s - bank * ph * 5;
        const ny = tailY * 0.85 + ph * len * 1.3;
        const fade = Math.sin(ph * Math.PI);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : '#E9D5FF', fade * 0.85);
        drawStarDiamond(ctx, nx, ny, (1.5 + (1 - ph) * 1.8) * s);
      }
      ctx.restore();
      return true;
    }

    default:
      return false;
  }
}
