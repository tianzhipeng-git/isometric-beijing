/**
 * Shared geometric drawing primitives & Legendary Overdrive transformation renderer
 * for Cloud Wings skins (unfolding phoenix wings, lightning valkyrie wing-blades,
 * starlight warp wings, Feitian silk ribbons, coiling azure dragon energy,
 * fanned flying-sword formation, solar-flare bow cone, holographic constellation roc wings).
 */

import type { SkinOverdrivePreset, SkinSpec } from '../types';
import { drawArmillaryRocOverdrive } from './armillaryRocRig';
import { drawStealthApexOverdrive } from './stealthApexRig';
import { hexToRgba } from './palette';

export function clamp01(v: number): number {
  return Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0;
}

export function safePos(v: number, fallback = 1): number {
  return Number.isFinite(v) && v > 0.01 ? v : fallback;
}

export function drawStar4(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot = 0): void {
  const inner = r * 0.3;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rot);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const d = i % 2 === 0 ? r : inner;
    if (i === 0) ctx.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    else ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function drawPetal(ctx: CanvasRenderingContext2D, len: number, wid: number): void {
  ctx.beginPath();
  ctx.moveTo(0, -len);
  ctx.bezierCurveTo(wid, -len * 0.55, wid * 0.9, len * 0.45, 0, len);
  ctx.bezierCurveTo(-wid * 0.9, len * 0.45, -wid, -len * 0.55, 0, -len);
  ctx.closePath();
}

export function drawFeather(ctx: CanvasRenderingContext2D, len: number, wid: number): void {
  ctx.beginPath();
  ctx.moveTo(0, -len);
  ctx.quadraticCurveTo(wid, -len * 0.2, wid * 0.45, len * 0.72);
  ctx.lineTo(0, len);
  ctx.lineTo(-wid * 0.45, len * 0.72);
  ctx.quadraticCurveTo(-wid, -len * 0.2, 0, -len);
  ctx.closePath();
}

export function drawMiniSword(ctx: CanvasRenderingContext2D, len: number, wid: number, c1: string, c2: string): void {
  const g = ctx.createLinearGradient(0, -len, 0, len * 0.55);
  g.addColorStop(0, '#FFFFFF');
  g.addColorStop(0.45, c1);
  g.addColorStop(1, c2);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -len);
  ctx.lineTo(wid, -len * 0.15);
  ctx.lineTo(wid * 0.45, len * 0.45);
  ctx.lineTo(-wid * 0.45, len * 0.45);
  ctx.lineTo(-wid, -len * 0.15);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#FFF5CC';
  ctx.lineWidth = Math.max(1, wid * 0.45);
  ctx.beginPath();
  ctx.moveTo(-wid * 1.4, len * 0.35);
  ctx.lineTo(wid * 1.4, len * 0.35);
  ctx.moveTo(0, len * 0.35);
  ctx.lineTo(0, len * 0.75);
  ctx.stroke();
}

export function drawJaggedArc(
  ctx: CanvasRenderingContext2D,
  x1: number, y1: number, x2: number, y2: number,
  segs: number, jitter: number, seed: number
): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist;
  const ny = dx / dist;
  for (let i = 1; i < segs; i++) {
    const f = i / segs;
    const j = Math.sin(seed * 13.7 + i * 7.3) * jitter * Math.sin(f * Math.PI);
    ctx.lineTo(x1 + dx * f + nx * j, y1 + dy * f + ny * j);
  }
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

export function drawRadialGlow(
  ctx: CanvasRenderingContext2D, r: number, c1: string, c2: string, a1: number, a2: number
): void {
  const g = ctx.createRadialGradient(0, 0, r * 0.12, 0, 0, r);
  g.addColorStop(0, hexToRgba(c1, a1));
  g.addColorStop(0.6, hexToRgba(c2, a2));
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
}

export function drawRegularPolygon(ctx: CanvasRenderingContext2D, sides: number, radius: number, rotOffset = 0): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = (i * Math.PI * 2) / sides + rotOffset;
    const px = Math.cos(a) * radius;
    const py = Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.stroke();
}

/** Layer 2 (Overdrive transformation): unfolding energy wings, ribbons, sword formations & bow cones. */
export function drawSkinOverdrive(
  ctx: CanvasRenderingContext2D,
  skin: SkinSpec,
  time: number,
  radius: number,
  overdriveFactor: number
): void {
  const vfx = skin.vfx;
  const od = clamp01(overdriveFactor);
  if (!vfx || !vfx.overdrive || vfx.overdrive === 'none' || od <= 0.02) return;
  const t = Number.isFinite(time) ? time : 0;
  const r = safePos(radius, 32);
  const c1 = vfx.auraColor || skin.primaryColor;
  const c2 = vfx.auraSecondaryColor || skin.accentColor;

  ctx.save();
  drawOverdrivePreset(ctx, vfx.overdrive, t, r, od, c1, c2);
  ctx.restore();
}

function drawOverdrivePreset(
  ctx: CanvasRenderingContext2D,
  preset: SkinOverdrivePreset,
  t: number, r: number, od: number, c1: string, c2: string
): void {
  const ease = od * (2 - od);
  switch (preset) {
    case 'phoenix_wings_unfold': {
      const flap = Math.sin(t * 7.5) * 0.09;
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        for (let f = 0; f < 5; f++) {
          const spread = (0.28 + f * 0.24 + flap) * ease;
          const len = r * (1.75 - f * 0.16) * (0.45 + ease * 0.85);
          const wid = r * (0.34 - f * 0.03);
          ctx.save();
          ctx.translate(r * 0.22, -r * 0.1 + f * r * 0.12);
          ctx.rotate(spread + Math.PI * 0.34);
          const g = ctx.createLinearGradient(0, 0, 0, -len);
          g.addColorStop(0, hexToRgba('#FFF4C4', 0.88 * ease));
          g.addColorStop(0.45, hexToRgba(c1, 0.72 * ease));
          g.addColorStop(1, hexToRgba(c2, 0));
          ctx.fillStyle = g;
          drawFeather(ctx, len * 0.55, wid);
          ctx.translate(0, -len * 0.45);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }
      break;
    }
    case 'storm_valkyrie_charge': {
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        for (let b = 0; b < 3; b++) {
          const span = r * (1.85 - b * 0.25) * ease;
          const yBase = -r * 0.12 + b * r * 0.22;
          const g = ctx.createLinearGradient(r * 0.25, yBase, span, yBase + r * 0.5);
          g.addColorStop(0, hexToRgba('#FFFFFF', 0.92 * ease));
          g.addColorStop(0.5, hexToRgba(c2, 0.82 * ease));
          g.addColorStop(1, hexToRgba(c1, 0.15 * ease));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(r * 0.25, yBase);
          ctx.lineTo(span, yBase + r * (0.22 + b * 0.14));
          ctx.lineTo(span * 0.72, yBase + r * (0.44 + b * 0.1));
          ctx.lineTo(r * 0.22, yBase + r * 0.18);
          ctx.closePath();
          ctx.fill();
        }
        ctx.strokeStyle = hexToRgba('#E0FFFF', 0.9 * ease);
        ctx.lineWidth = Math.max(1.4, r * 0.05);
        drawJaggedArc(ctx, r * 0.2, -r * 0.35, r * 1.75 * ease, r * 0.25, 6, r * 0.18, t * 9 + side);
        ctx.restore();
      }
      break;
    }
    case 'starlight_warp_wings': {
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.scale(side, 1);
        const span = r * 1.95 * ease;
        const g = ctx.createLinearGradient(r * 0.3, -r * 0.4, span, r * 0.6);
        g.addColorStop(0, hexToRgba('#FFFFFF', 0.85 * ease));
        g.addColorStop(0.45, hexToRgba(c1, 0.72 * ease));
        g.addColorStop(1, hexToRgba(c2, 0.15 * ease));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(r * 0.35, -r * 0.42);
        ctx.quadraticCurveTo(span * 0.95, -r * 0.22, span, r * 0.56);
        ctx.quadraticCurveTo(span * 0.58, r * 0.18, r * 0.32, r * 0.32);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = hexToRgba(c2, 0.85 * ease);
        ctx.lineWidth = Math.max(1.3, r * 0.04);
        ctx.stroke();
        ctx.fillStyle = hexToRgba('#FFF8D6', 0.92 * ease);
        drawStar4(ctx, span * 0.82, r * 0.08, r * 0.2 * ease, t * 2.5);
        ctx.restore();
      }
      break;
    }
    case 'celestial_ribbons_ascend': {
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        for (let k = 0; k < 2; k++) {
          const len = r * (2.2 + k * 0.45) * ease;
          const g = ctx.createLinearGradient(side * r * 0.3, -r * 0.3, side * r * 1.2, len);
          g.addColorStop(0, hexToRgba(k === 0 ? c2 : c1, 0.92 * ease));
          g.addColorStop(0.55, hexToRgba(k === 0 ? c1 : '#FFFFFF', 0.68 * ease));
          g.addColorStop(1, hexToRgba(c1, 0));
          ctx.strokeStyle = g;
          ctx.lineWidth = Math.max(2.2, r * (0.13 - k * 0.035)) * ease;
          ctx.beginPath();
          ctx.moveTo(side * r * 0.28, -r * (0.25 - k * 0.15));
          const w1 = Math.sin(t * 5.2 + k * 2 + side) * r * 0.42;
          const w2 = Math.cos(t * 4.4 + k * 1.7) * r * 0.55;
          ctx.bezierCurveTo(
            side * (r * 1.25 + w1), -r * 0.05,
            side * (r * 0.72 + w2), len * 0.52,
            side * (r * 1.05 - w1 * 0.6), len
          );
          ctx.stroke();
        }
      }
      break;
    }
    case 'azure_dragon_surge': {
      ctx.lineCap = 'round';
      for (const side of [-1, 1]) {
        const g = ctx.createLinearGradient(0, -r * 1.1, side * r * 1.3, r * 1.8);
        g.addColorStop(0, hexToRgba(c2, 0.92 * ease));
        g.addColorStop(0.45, hexToRgba(c1, 0.78 * ease));
        g.addColorStop(1, hexToRgba(c1, 0));
        ctx.strokeStyle = g;
        ctx.lineWidth = Math.max(2.5, r * 0.18) * ease;
        ctx.beginPath();
        for (let i = 0; i <= 18; i++) {
          const f = i / 18;
          const y = (-r * 0.95 + f * r * 2.75) * ease;
          const x = side * (r * (0.45 + Math.sin(f * Math.PI * 2.2 - t * 6.5) * 0.42 + f * 0.55));
          if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      break;
    }
    case 'sword_formation_unleash': {
      for (const side of [-1, 1]) {
        for (let i = 0; i < 4; i++) {
          const sx = side * r * (0.72 + i * 0.34) * ease;
          const sy = (-r * 0.45 + i * r * 0.34) + Math.sin(t * 7 + i) * r * 0.06;
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(side * (0.06 + i * 0.05));
          ctx.globalAlpha = 0.92 * ease;
          drawMiniSword(ctx, r * 0.42, r * 0.085, c1, c2);
          ctx.restore();
        }
      }
      break;
    }
    case 'supernova_sun_chariot': {
      const g = ctx.createRadialGradient(0, -r * 0.4, r * 0.15, 0, 0, r * 2.1 * ease);
      g.addColorStop(0, hexToRgba('#FFFFFF', 0.75 * ease));
      g.addColorStop(0.4, hexToRgba(c2, 0.55 * ease));
      g.addColorStop(0.8, hexToRgba(c1, 0.32 * ease));
      g.addColorStop(1, 'rgba(249,115,22,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(-r * 1.75 * ease, r * 0.85 * ease);
      ctx.quadraticCurveTo(0, -r * 2.25 * ease, r * 1.75 * ease, r * 0.85 * ease);
      ctx.quadraticCurveTo(0, r * 0.15, -r * 1.75 * ease, r * 0.85 * ease);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = hexToRgba('#FFF7C2', 0.92 * ease);
      ctx.lineWidth = Math.max(2, r * 0.075);
      ctx.beginPath();
      ctx.moveTo(-r * 1.55 * ease, r * 0.65 * ease);
      ctx.quadraticCurveTo(0, -r * 1.95 * ease, r * 1.55 * ease, r * 0.65 * ease);
      ctx.stroke();
      break;
    }
    case 'apex_mach_cone': {
      drawStealthApexOverdrive(ctx, t, r, od, c1, c2);
      break;
    }
    case 'cosmic_roc_wings': {
      drawArmillaryRocOverdrive(ctx, t, r, od, c1, c2);
      break;
    }
    default:
      break;
  }
}
