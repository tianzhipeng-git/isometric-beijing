/**
 * Honor-of-Kings-grade procedural Aura & Orbital VFX renderer for Sky Beijing skins.
 * Re-exports `drawSkinOverdrive` from `src/art/skinOverdriveRenderer.ts` so both
 * in-flight `aircraftRenderer.ts` and Hangar `SkinShowcaseCanvas.tsx` share one import.
 *
 * Coordinate convention:
 *   Callers must translate to aircraft center `(0, 0)` and rotate so nose points UP (`-Y`).
 *   `radius` is the aircraft's reference visual radius in local canvas units.
 *   `overdriveFactor` is in `[0, 1]` (0 = idle/cruise, 1 = full Legendary Overdrive / skill surge).
 */

import type { SkinAuraPreset, SkinSpec } from '../types';
import { drawArmillaryRocAuraOver, drawArmillaryRocAuraUnder } from './armillaryRocRig';
import { drawStealthApexAuraOver, drawStealthApexAuraUnder } from './stealthApexRig';
import { hexToRgba } from './palette';
import {
  clamp01,
  drawFeather,
  drawJaggedArc,
  drawMiniSword,
  drawPetal,
  drawRadialGlow,
  drawRegularPolygon,
  drawSkinOverdrive,
  drawStar4,
  safePos,
} from './skinOverdriveRenderer';

export { drawSkinOverdrive };

function drawGlowOrb(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, cMid: string, cEndRgba: string): void {
  const g = ctx.createRadialGradient(x, y, 1, x, y, r);
  g.addColorStop(0, '#FFFFFF');
  g.addColorStop(0.45, cMid);
  g.addColorStop(1, cEndRgba);
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

/** Layer 1 (Under-aircraft): sacred geometry, halos, rings, and energy fields. */
export function drawSkinAuraUnder(
  ctx: CanvasRenderingContext2D,
  skin: SkinSpec,
  time: number,
  radius: number,
  overdriveFactor = 0
): void {
  const vfx = skin.vfx;
  if (!vfx || vfx.aura === 'none') return;
  const t = Number.isFinite(time) ? time : 0;
  const r = safePos(radius, 32);
  const od = clamp01(overdriveFactor);
  const c1 = vfx.auraColor || skin.primaryColor;
  const c2 = vfx.auraSecondaryColor || skin.accentColor;

  ctx.save();
  drawAuraUnderPreset(ctx, vfx.aura, t, r * (1 + od * 0.24), od, 0.88 + 0.12 * Math.sin(t * 3.4), c1, c2);
  ctx.restore();
}

function drawAuraUnderPreset(
  ctx: CanvasRenderingContext2D,
  aura: SkinAuraPreset,
  t: number, r: number, od: number, pulse: number, c1: string, c2: string
): void {
  switch (aura) {
    case 'petal_orbit': {
      drawRadialGlow(ctx, r * 1.28, c2, c1, 0.24 + od * 0.14, 0.14);
      ctx.rotate(t * 0.45);
      ctx.strokeStyle = hexToRgba(c1, 0.48 + od * 0.25);
      ctx.lineWidth = Math.max(1.2, r * 0.045);
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.05 * pulse, a, a + 0.85);
        ctx.stroke();
      }
      break;
    }
    case 'sacred_halo_feathers': {
      drawRadialGlow(ctx, r * 1.5, c2, c1, 0.34 + od * 0.22, 0.22 + od * 0.15);
      ctx.rotate(t * (0.9 + od * 0.8));
      ctx.strokeStyle = hexToRgba(c2, 0.72 + od * 0.22);
      ctx.lineWidth = Math.max(1.6, r * 0.06);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.12, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = hexToRgba(c1, 0.42 + od * 0.28);
      for (let i = 0; i < 12; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI * 2) / 12);
        ctx.beginPath();
        ctx.moveTo(-r * 0.09, -r * 1.1);
        ctx.quadraticCurveTo(0, -r * (1.34 + 0.1 * Math.sin(t * 7 + i)), r * 0.09, -r * 1.1);
        ctx.fill();
        ctx.restore();
      }
      ctx.rotate(-t * 2.1);
      ctx.strokeStyle = hexToRgba('#FFF4C4', 0.52);
      ctx.setLineDash([r * 0.22, r * 0.16]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }
    case 'gear_sparks': {
      drawRadialGlow(ctx, r * 1.25, c2, c1, 0.22, 0.15);
      ctx.rotate(t * 0.75);
      ctx.strokeStyle = hexToRgba(c1, 0.62);
      ctx.lineWidth = Math.max(1.4, r * 0.05);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = hexToRgba(c1, 0.55);
      for (let i = 0; i < 12; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI * 2) / 12);
        ctx.fillRect(-r * 0.06, -r * 1.14, r * 0.12, r * 0.14);
        ctx.restore();
      }
      break;
    }
    case 'thunder_drums_orbit': {
      drawRadialGlow(ctx, r * 1.48, c2, c1, 0.3 + od * 0.22, 0.2);
      ctx.rotate(t * 1.15);
      ctx.strokeStyle = hexToRgba(c2, 0.7 + od * 0.24);
      ctx.lineWidth = Math.max(1.5, r * 0.055);
      drawRegularPolygon(ctx, 6, r * 1.14);
      ctx.strokeStyle = hexToRgba(c1, 0.65);
      ctx.setLineDash([r * 0.25, r * 0.15]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.94, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }
    case 'holo_grid_pulse': {
      const ph = (t * 1.1) % 1;
      drawRadialGlow(ctx, r * 1.32, c1, c2, 0.22 + od * 0.16, 0.16);
      ctx.strokeStyle = hexToRgba(c2, (1 - ph) * 0.68);
      ctx.lineWidth = Math.max(1.3, r * 0.045);
      drawRegularPolygon(ctx, 6, r * (0.72 + ph * 0.68), Math.PI / 6);
      ctx.rotate(-t * 0.8);
      ctx.strokeStyle = hexToRgba(c1, 0.55);
      ctx.setLineDash([r * 0.18, r * 0.2]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.05, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }
    case 'astral_constellation': {
      drawRadialGlow(ctx, r * 1.52, c1, c2, 0.32 + od * 0.2, 0.16);
      ctx.rotate(t * 0.55);
      ctx.strokeStyle = hexToRgba(c2, 0.62 + od * 0.22);
      ctx.lineWidth = Math.max(1.2, r * 0.04);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.16, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = hexToRgba('#E0E7FF', 0.48 + od * 0.28);
      ctx.beginPath();
      for (let i = 0; i < 7; i++) {
        const a = (i * Math.PI * 2) / 7;
        const rad = r * (i % 2 === 0 ? 1.16 : 0.82);
        if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
        else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.stroke();
      break;
    }
    case 'ink_brush_ring': {
      drawRadialGlow(ctx, r * 1.25, '#F8FAFC', c1, 0.18, 0.14);
      ctx.rotate(t * 0.42);
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        ctx.strokeStyle = hexToRgba(i === 2 ? c2 : c1, i === 2 ? 0.55 : 0.62 - i * 0.18);
        ctx.lineWidth = Math.max(1.6, r * (0.095 - i * 0.025));
        ctx.beginPath();
        ctx.arc(0, 0, r * (1.02 + i * 0.06), i * 0.6, i * 0.6 + Math.PI * (1.62 - i * 0.35));
        ctx.stroke();
      }
      break;
    }
    case 'immortal_lotus_halo': {
      drawRadialGlow(ctx, r * 1.5, c2, c1, 0.3 + od * 0.22, 0.22);
      ctx.rotate(t * 0.5);
      for (let i = 0; i < 8; i++) {
        ctx.save();
        ctx.rotate((i * Math.PI * 2) / 8);
        ctx.translate(0, -r * 0.72);
        drawPetal(ctx, r * 0.48, r * 0.22);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c1 : c2, 0.26 + od * 0.22);
        ctx.fill();
        ctx.strokeStyle = hexToRgba(c2, 0.68);
        ctx.lineWidth = Math.max(1.1, r * 0.032);
        ctx.stroke();
        ctx.restore();
      }
      break;
    }
    case 'tactical_hud_ring': {
      drawRadialGlow(ctx, r * 1.24, c2, c1, 0.2, 0.1);
      ctx.rotate(t * 0.9);
      ctx.strokeStyle = hexToRgba(c2, 0.62);
      ctx.lineWidth = Math.max(1.4, r * 0.045);
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.06, a + 0.18, a + 1.15);
        ctx.stroke();
      }
      break;
    }
    case 'dragon_water_rings': {
      drawRadialGlow(ctx, r * 1.5, c1, c2, 0.32 + od * 0.2, 0.18);
      ctx.rotate(t * 1.1);
      for (let s = 0; s < 2; s++) {
        ctx.strokeStyle = hexToRgba(s === 0 ? c1 : c2, 0.68 + od * 0.2);
        ctx.lineWidth = Math.max(1.6, r * (0.065 - s * 0.02));
        ctx.beginPath();
        for (let i = 0; i <= 20; i++) {
          const f = i / 20;
          const a = s * Math.PI + f * Math.PI * 1.6;
          const rad = r * (0.72 + f * 0.56);
          if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
          else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
        }
        ctx.stroke();
      }
      break;
    }
    case 'racing_slipstream': {
      drawRadialGlow(ctx, r * 1.28, c1, c2, 0.25 + od * 0.15, 0.14);
      ctx.strokeStyle = hexToRgba(c2, 0.65);
      ctx.lineWidth = Math.max(1.5, r * 0.05);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.04 * pulse, -Math.PI * 0.85, -Math.PI * 0.15);
      ctx.stroke();
      ctx.strokeStyle = hexToRgba(c1, 0.58);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.16, Math.PI * 0.12, Math.PI * 0.88);
      ctx.stroke();
      break;
    }
    case 'flying_sword_array': {
      drawRadialGlow(ctx, r * 1.5, c1, c2, 0.3 + od * 0.22, 0.2);
      ctx.rotate(t * 0.72);
      ctx.strokeStyle = hexToRgba(c1, 0.75 + od * 0.2);
      ctx.lineWidth = Math.max(1.4, r * 0.045);
      drawRegularPolygon(ctx, 8, r * 1.14);
      ctx.strokeStyle = hexToRgba(c2, 0.65);
      ctx.setLineDash([r * 0.18, r * 0.12]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.86, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }
    case 'apex_stealth_telemetry': {
      drawStealthApexAuraUnder(ctx, t, r, od, c1, c2);
      break;
    }
    case 'solar_corona_halo': {
      drawRadialGlow(ctx, r * 1.58, c2, c1, 0.36 + od * 0.24, 0.26);
      ctx.rotate(t * 0.68);
      ctx.strokeStyle = hexToRgba(c2, 0.85);
      ctx.lineWidth = Math.max(1.8, r * 0.065);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.08, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = hexToRgba(c1, 0.55 + od * 0.25);
      for (let i = 0; i < 12; i++) {
        const flare = r * (1.28 + 0.14 * Math.sin(t * 6 + i * 1.7));
        ctx.save();
        ctx.rotate((i * Math.PI * 2) / 12);
        ctx.beginPath();
        ctx.moveTo(-r * 0.08, -r * 1.06);
        ctx.lineTo(0, -flare);
        ctx.lineTo(r * 0.08, -r * 1.06);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'porcelain_cloud_ring': {
      drawRadialGlow(ctx, r * 1.28, c2, c1, 0.24, 0.16);
      ctx.rotate(t * 0.48);
      ctx.strokeStyle = hexToRgba(c1, 0.68);
      ctx.lineWidth = Math.max(1.5, r * 0.05);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.02, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = hexToRgba(c2, 0.75);
      ctx.lineWidth = Math.max(1.2, r * 0.036);
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI * 2) / 6;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r * 1.08, Math.sin(a) * r * 1.08, r * 0.18, a - 1.2, a + 1.2);
        ctx.stroke();
      }
      break;
    }
    case 'armillary_orrery': {
      drawArmillaryRocAuraUnder(ctx, t, r, od, c1, c2);
      break;
    }
    default:
      break;
  }
}

/** Layer 3 (Over-aircraft): orbiting feathers, petals, thunder drums, flying swords, mini-suns & hud arcs. */
export function drawSkinAuraOver(
  ctx: CanvasRenderingContext2D,
  skin: SkinSpec,
  time: number,
  radius: number,
  overdriveFactor = 0
): void {
  const vfx = skin.vfx;
  if (!vfx || vfx.aura === 'none') return;
  const t = Number.isFinite(time) ? time : 0;
  const r = safePos(radius, 32);
  const od = clamp01(overdriveFactor);
  const c1 = vfx.auraColor || skin.primaryColor;
  const c2 = vfx.auraSecondaryColor || skin.accentColor;

  ctx.save();
  drawAuraOverPreset(ctx, vfx.aura, t, r * (1 + od * 0.16), od, c1, c2);
  ctx.restore();
}

function drawAuraOverPreset(
  ctx: CanvasRenderingContext2D,
  aura: SkinAuraPreset,
  t: number, r: number, od: number, c1: string, c2: string
): void {
  switch (aura) {
    case 'petal_orbit': {
      for (let i = 0; i < 6; i++) {
        const a = t * 1.45 + (i * Math.PI * 2) / 6;
        const rad = r * (0.95 + 0.18 * Math.sin(t * 2.5 + i));
        ctx.save();
        ctx.translate(Math.cos(a) * rad, Math.sin(a) * rad);
        ctx.rotate(a + Math.sin(t * 4 + i) * 0.6);
        drawPetal(ctx, r * 0.16, r * 0.095);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c1 : c2, 0.88);
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'sacred_halo_feathers': {
      for (let i = 0; i < 4; i++) {
        const a = t * (1.8 + od * 1.2) + (i * Math.PI) / 2;
        ctx.save();
        ctx.translate(Math.cos(a) * r * 1.18, Math.sin(a) * r * 1.18);
        ctx.rotate(a + Math.PI * 0.5);
        drawFeather(ctx, r * 0.25, r * 0.1);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c1 : c2, 0.92);
        ctx.fill();
        ctx.strokeStyle = '#FFF5CC';
        ctx.lineWidth = Math.max(0.8, r * 0.025);
        ctx.stroke();
        ctx.restore();
      }
      break;
    }
    case 'gear_sparks': {
      for (let i = 0; i < 5; i++) {
        const ph = (t * 2.4 + i * 0.2) % 1;
        const a = i * 1.26 + t * 1.1;
        const rad = r * (0.78 + ph * 0.46);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : '#FFD28A', (1 - ph) * 0.9);
        ctx.beginPath();
        ctx.arc(Math.cos(a) * rad, Math.sin(a) * rad, r * 0.065 * (1 - ph * 0.4), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'thunder_drums_orbit': {
      const pts: [number, number][] = [];
      for (let i = 0; i < 5; i++) {
        const a = t * (1.9 + od * 1.3) + (i * Math.PI * 2) / 5;
        const px = Math.cos(a) * r * 1.18;
        const py = Math.sin(a) * r * 1.18;
        pts.push([px, py]);
        ctx.fillStyle = '#1E293B';
        ctx.strokeStyle = c2;
        ctx.lineWidth = Math.max(1.2, r * 0.04);
        ctx.beginPath();
        ctx.arc(px, py, r * 0.125, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#E0FFFF';
        ctx.beginPath();
        ctx.arc(px, py, r * 0.05, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = hexToRgba(c2, 0.55 + od * 0.35);
      ctx.lineWidth = Math.max(1, r * 0.03);
      for (let i = 0; i < 5; i++) {
        drawJaggedArc(ctx, pts[i][0], pts[i][1], pts[(i + 1) % 5][0], pts[(i + 1) % 5][1], 4, r * 0.09, t * 12 + i);
      }
      break;
    }
    case 'holo_grid_pulse': {
      ctx.rotate(-t * 1.2);
      ctx.strokeStyle = hexToRgba(c1, 0.8);
      ctx.lineWidth = Math.max(1.3, r * 0.04);
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.14, a - 0.22, a + 0.22);
        ctx.stroke();
      }
      break;
    }
    case 'astral_constellation': {
      for (let i = 0; i < 5; i++) {
        const a = t * 1.4 + (i * Math.PI * 2) / 5;
        const rad = r * (1.08 + 0.12 * Math.sin(t * 3 + i));
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : '#FFFFFF', 0.92);
        drawStar4(ctx, Math.cos(a) * rad, Math.sin(a) * rad, r * 0.14, t * 3 + i);
      }
      break;
    }
    case 'ink_brush_ring': {
      for (let i = 0; i < 5; i++) {
        const a = t * 1.15 + i * 1.25;
        const rad = r * (0.98 + 0.16 * Math.sin(t * 2 + i));
        ctx.fillStyle = hexToRgba(i === 0 ? c2 : c1, 0.82);
        ctx.beginPath();
        ctx.arc(Math.cos(a) * rad, Math.sin(a) * rad, r * (i === 0 ? 0.08 : 0.065), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'immortal_lotus_halo': {
      for (let i = 0; i < 6; i++) {
        const a = -t * 1.25 + (i * Math.PI * 2) / 6;
        ctx.save();
        ctx.translate(Math.cos(a) * r * 1.16, Math.sin(a) * r * 1.16);
        ctx.rotate(a + Math.PI * 0.5);
        drawPetal(ctx, r * 0.17, r * 0.09);
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : c1, 0.88);
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'tactical_hud_ring': {
      ctx.strokeStyle = hexToRgba(c2, 0.82);
      ctx.lineWidth = Math.max(1.3, r * 0.04);
      const d = r * 0.95;
      const b = r * 0.22;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(sx * (d - b), sy * d);
          ctx.lineTo(sx * d, sy * d);
          ctx.lineTo(sx * d, sy * (d - b));
          ctx.stroke();
        }
      }
      break;
    }
    case 'dragon_water_rings': {
      for (let i = 0; i < 2; i++) {
        const a = t * (2.1 + od) + i * Math.PI;
        drawGlowOrb(ctx, Math.cos(a) * r * 1.12, Math.sin(a) * r * 1.12, r * 0.22, c2, 'rgba(16,185,129,0)');
      }
      break;
    }
    case 'racing_slipstream': {
      ctx.strokeStyle = hexToRgba(c2, 0.78);
      ctx.lineWidth = Math.max(1.4, r * 0.045);
      const y = -r * 0.8 + ((t * 4.2) % 1) * r * 1.6;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * r * 0.95, y);
        ctx.lineTo(side * r * 1.05, y + r * 0.35);
        ctx.stroke();
      }
      break;
    }
    case 'flying_sword_array': {
      for (let i = 0; i < 6; i++) {
        const a = t * (1.7 + od * 1.1) + (i * Math.PI) / 3;
        ctx.save();
        ctx.translate(Math.cos(a) * r * 1.18, Math.sin(a) * r * 1.18);
        ctx.rotate(a + Math.PI * 0.5);
        drawMiniSword(ctx, r * 0.24, r * 0.055, c1, c2);
        ctx.restore();
      }
      break;
    }
    case 'apex_stealth_telemetry': {
      drawStealthApexAuraOver(ctx, t, r, od, c1, c2);
      break;
    }
    case 'solar_corona_halo': {
      for (let i = 0; i < 3; i++) {
        const a = t * (1.85 + od * 1.1) + (i * Math.PI * 2) / 3;
        drawGlowOrb(ctx, Math.cos(a) * r * 1.22, Math.sin(a) * r * 1.22, r * 0.24, c2, 'rgba(249,115,22,0)');
      }
      break;
    }
    case 'porcelain_cloud_ring': {
      for (let i = 0; i < 4; i++) {
        const a = -t * 1.1 + (i * Math.PI) / 2;
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? c2 : c1, 0.88);
        drawStar4(ctx, Math.cos(a) * r * 1.1, Math.sin(a) * r * 1.1, r * 0.11, t * 2);
      }
      break;
    }
    case 'armillary_orrery': {
      drawArmillaryRocAuraOver(ctx, t, r, od, c1, c2);
      break;
    }
    default:
      break;
  }
}
