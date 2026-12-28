/**
 * Upgraded dual-layer (Under + Over) assault skill VFX for Cloud Wings:
 *  - `barrel_ram`  (铁翼滚筒): 3D helical corkscrew slipstream + multi-tone ram bow-wave + sparks
 *  - `solar_nova`  (炎龙冲霄): Dragon-comet plasma bow shock + twin whisker flares + braided helix tails
 *  - `mach_burst`  (音爆穿云): Prandtl-Glauert vapor V-cone + tilted supersonic shock rings + nose diamond
 *  - `rail_warp`   (磁轨折跃): Luminous dual magnetic rail corridor + containment rings + cross-bolts
 *
 * Zero per-frame gradients/blur/heap allocations; pre-baked additive stamps + contrast backing
 * ensure readability at low altitude, Stratosphere, and over Epic/Legendary skins.
 */

import { hexToRgba } from '../palette';
import { drawStealthApexSkillOver, drawStealthApexSkillUnder } from './stealthApexSkillVfx';
import { drawFlareStamp, drawGlowStamp } from './skillVfxSprites';
import type { SkillSkinMotif, SkillVfxTheme } from './types';

const TAU = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;

function clamp01(v: number): number { return v < 0 ? 0 : v > 1 ? 1 : v; }

function skillEnvelope(progress01?: number): number {
  if (progress01 === undefined) return 1;
  const p = clamp01(progress01);
  return (p < 0.06 ? 0.55 + 0.45 * (p / 0.06) : 1) * (p > 0.82 ? (1 - p) / 0.18 : 1);
}

function ignitionFlash(progress01?: number): number {
  if (progress01 === undefined) return 0;
  const p = clamp01(progress01);
  if (p >= 0.18) return 0;
  const k = 1 - p / 0.18;
  return k * k;
}

function drawIgnitionRing(ctx: CanvasRenderingContext2D, r: number, core: string, flash: number, s: number): void {
  if (flash <= 0.02) return;
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = hexToRgba(core, flash * 0.92); ctx.lineWidth = (4.2 * flash + 1.3) * s;
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
}

function strokePlasmaPath(
  ctx: CanvasRenderingContext2D, darkHex: string, c1: string, c2: string, core: string, baseW: number, s: number, env: number
): void {
  ctx.strokeStyle = hexToRgba(darkHex, 0.38 * env); ctx.lineWidth = (baseW + 2.2) * s; ctx.stroke();
  ctx.strokeStyle = hexToRgba(c1, 0.93 * env); ctx.lineWidth = baseW * s; ctx.stroke();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = hexToRgba(c2, 0.91 * env); ctx.lineWidth = baseW * 0.58 * s; ctx.stroke();
  ctx.strokeStyle = hexToRgba(core, 0.96 * env); ctx.lineWidth = baseW * 0.31 * s; ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
}

function drawDiamondPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, rx: number, ryTop: number, ryBot: number): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ryTop); ctx.lineTo(cx + rx, cy); ctx.lineTo(cx, cy + ryBot); ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

function drawDualStrokeEllipse(
  ctx: CanvasRenderingContext2D, cy: number, rx: number, ry: number,
  cOuter: string, cCore: string, wOuter: number, wCore: number, aOuter: number, aCore: number
): void {
  ctx.globalCompositeOperation = 'source-over';
  ctx.strokeStyle = hexToRgba(cOuter, aOuter); ctx.lineWidth = wOuter;
  ctx.beginPath(); ctx.ellipse(0, cy, rx, ry, 0, 0, TAU); ctx.stroke();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = hexToRgba(cCore, aCore); ctx.lineWidth = wCore;
  ctx.beginPath(); ctx.ellipse(0, cy, rx, ry, 0, Math.PI, TAU); ctx.stroke();
  ctx.globalCompositeOperation = 'source-over';
}

function drawMotifAccent(
  ctx: CanvasRenderingContext2D, motif: SkillSkinMotif,
  x: number, y: number, angle: number, sz: number,
  c1: string, c2: string, core: string, alpha: number
): void {
  if (alpha <= 0.02 || sz <= 0.5) return;
  ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
  switch (motif) {
    case 'sakura': case 'lotus':
      ctx.fillStyle = hexToRgba(c2, alpha * 0.92);
      ctx.beginPath(); ctx.moveTo(0, -sz * 1.15);
      ctx.quadraticCurveTo(sz * 0.72, -sz * 0.2, 0, sz * 0.95);
      ctx.quadraticCurveTo(-sz * 0.72, -sz * 0.2, 0, -sz * 1.15); ctx.fill();
      ctx.strokeStyle = hexToRgba(core, alpha * 0.78); ctx.lineWidth = Math.max(0.8, sz * 0.16);
      ctx.beginPath(); ctx.moveTo(0, -sz * 0.75); ctx.lineTo(0, sz * 0.55); ctx.stroke();
      break;
    case 'thunder': case 'cyber':
      ctx.lineJoin = 'miter'; ctx.beginPath();
      ctx.moveTo(-sz * 0.75, -sz * 0.85); ctx.lineTo(sz * 0.28, -sz * 0.05);
      ctx.lineTo(-sz * 0.22, sz * 0.08); ctx.lineTo(sz * 0.78, sz * 0.92);
      ctx.strokeStyle = hexToRgba(c2, alpha * 0.95); ctx.lineWidth = Math.max(1.2, sz * 0.28); ctx.stroke();
      ctx.strokeStyle = hexToRgba(core, alpha * 0.85); ctx.lineWidth = Math.max(0.8, sz * 0.14); ctx.stroke();
      break;
    case 'frost': case 'porcelain':
      ctx.fillStyle = hexToRgba(c2, alpha * 0.88);
      ctx.strokeStyle = hexToRgba(core, alpha * 0.95); ctx.lineWidth = Math.max(0.9, sz * 0.16);
      drawDiamondPath(ctx, 0, 0, sz * 0.56, sz * 1.25, sz * 1.25); ctx.fill(); ctx.stroke();
      break;
    case 'sword': case 'crimson':
      ctx.fillStyle = hexToRgba(core, alpha * 0.95);
      ctx.strokeStyle = hexToRgba(c1, alpha * 0.88); ctx.lineWidth = Math.max(1, sz * 0.18);
      drawDiamondPath(ctx, 0, sz * 0.25, sz * 0.36, sz * 1.65, sz * 0.72); ctx.fill(); ctx.stroke();
      break;
    case 'phoenix': case 'solar': case 'dragon':
      ctx.fillStyle = hexToRgba(c1, alpha * 0.88); ctx.beginPath(); ctx.moveTo(0, -sz * 1.35);
      ctx.quadraticCurveTo(sz * 0.65, -sz * 0.1, sz * 0.18, sz * 1.05);
      ctx.quadraticCurveTo(0, sz * 0.45, -sz * 0.42, sz * 0.82);
      ctx.quadraticCurveTo(-sz * 0.52, -sz * 0.35, 0, -sz * 1.35); ctx.fill();
      ctx.fillStyle = hexToRgba(core, alpha * 0.85);
      ctx.beginPath(); ctx.arc(0, -sz * 0.35, sz * 0.24, 0, TAU); ctx.fill();
      break;
    case 'astral': case 'armillary':
      ctx.fillStyle = hexToRgba(core, alpha * 0.95); ctx.beginPath();
      ctx.moveTo(0, -sz * 1.25); ctx.lineTo(sz * 0.26, -sz * 0.26); ctx.lineTo(sz * 1.15, 0); ctx.lineTo(sz * 0.26, sz * 0.26);
      ctx.lineTo(0, sz * 1.25); ctx.lineTo(-sz * 0.26, sz * 0.26); ctx.lineTo(-sz * 1.15, 0); ctx.lineTo(-sz * 0.26, -sz * 0.26);
      ctx.closePath(); ctx.fill();
      break;
    case 'ink':
      ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(0, 0, sz * 0.85, -1.1, 1.1);
      ctx.strokeStyle = hexToRgba('#141A24', alpha * 0.72); ctx.lineWidth = Math.max(1.8, sz * 0.42); ctx.stroke();
      ctx.strokeStyle = hexToRgba(c2, alpha * 0.9); ctx.lineWidth = Math.max(1, sz * 0.18); ctx.stroke();
      break;
    case 'mecha': case 'steam':
      ctx.strokeStyle = hexToRgba(c2, alpha * 0.92); ctx.lineWidth = Math.max(1.3, sz * 0.26);
      ctx.beginPath(); ctx.moveTo(-sz * 0.8, sz * 0.55); ctx.lineTo(0, -sz * 0.85); ctx.lineTo(sz * 0.8, sz * 0.55); ctx.stroke();
      break;
    default:
      ctx.fillStyle = hexToRgba(core, alpha * 0.92);
      drawDiamondPath(ctx, 0, 0, sz * 0.42, sz * 1.1, sz * 1.1); ctx.fill();
      break;
  }
  ctx.restore();
}

// 1. BARREL RAM (铁翼滚筒) — Helical corkscrew slipstream + kinetic ram bow-wave cone
export function drawBarrelRamUnder(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number, time: number,
  theme?: SkillVfxTheme, progress01?: number
): void {
  const env = skillEnvelope(progress01);
  if (env <= 0.01) return;
  const flash = ignitionFlash(progress01);
  const c1 = theme?.color ?? '#FF5A36';
  const c2 = theme?.accentColor ?? '#FFE08A';
  const core = theme?.coreColor ?? '#FFFDF2';
  const boost = theme?.isEpicOrLegendary ? 1.14 : 1;
  const pulse = 0.92 + 0.08 * Math.sin(time * 24);

  drawGlowStamp(ctx, x, y, (58 + flash * 20) * s * pulse, c1, 0.46 * env * boost);
  drawGlowStamp(ctx, x, y, (38 + flash * 14) * s * pulse, c2, 0.38 * env * boost);

  ctx.save(); ctx.translate(x, y);
  ctx.strokeStyle = hexToRgba('#140A08', 0.3 * env); ctx.lineWidth = 6.2 * s;
  ctx.beginPath(); ctx.arc(0, 0, 48 * s * pulse, 0, TAU); ctx.stroke();

  ctx.lineCap = 'round';
  const spin = time * 11.5;
  for (let i = 0; i < 3; i++) {
    const a0 = spin + (TAU * i) / 3;
    const r = (45 + (i % 2) * 8) * s * pulse;
    ctx.strokeStyle = hexToRgba(c1, 0.78 * env); ctx.lineWidth = 3.8 * s;
    ctx.beginPath(); ctx.arc(0, 0, r, a0, a0 + 1.25); ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = hexToRgba(i === 0 ? core : c2, 0.82 * env); ctx.lineWidth = 1.9 * s;
    ctx.beginPath(); ctx.arc(0, 0, r, a0 + 0.15, a0 + 1.18); ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }
  drawIgnitionRing(ctx, (42 + (1 - flash) * 44) * s, core, flash, s);
  ctx.restore();
}

export function drawBarrelRamOver(
  ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, s: number, time: number,
  theme?: SkillVfxTheme, progress01?: number
): void {
  const env = skillEnvelope(progress01);
  if (env <= 0.01) return;
  const flash = ignitionFlash(progress01);
  const c1 = theme?.color ?? '#FF5A36';
  const c2 = theme?.accentColor ?? '#FFE08A';
  const core = theme?.coreColor ?? '#FFFDF2';
  const motif = theme?.motif ?? 'default';
  const pulse = 0.93 + 0.07 * Math.sin(time * 28);

  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  // 3D dual counter-phased helical corkscrew ribbons (pass 0 rear z<0, pass 1 front z>=0)
  const spinPhase = time * 17.5;
  const steps = 16;
  for (let pass = 0; pass < 2; pass++) {
    const isFront = pass === 1;
    if (isFront) ctx.globalCompositeOperation = 'lighter';
    for (let rib = 0; rib < 2; rib++) {
      const ribOff = rib * Math.PI;
      for (let k = 0; k < steps; k++) {
        const u0 = k / steps;
        const u1 = (k + 1) / steps;
        const uMid = (u0 + u1) * 0.5;
        const z = Math.cos(uMid * TAU * 1.45 - spinPhase + ribOff);
        if (isFront ? z < 0 : z >= 0) continue;

        const y0 = (-32 + u0 * 88) * s;
        const y1 = (-32 + u1 * 88) * s;
        const x0 = Math.sin(u0 * TAU * 1.45 - spinPhase + ribOff) * (16 + u0 * 18) * s * pulse;
        const x1 = Math.sin(u1 * TAU * 1.45 - spinPhase + ribOff) * (16 + u1 * 18) * s * pulse;
        const taper = Math.sin(uMid * Math.PI);
        const dAlpha = isFront ? 0.45 + 0.55 * z : 0.25 + 0.25 * (1 + z);

        ctx.strokeStyle = hexToRgba(rib === 0 ? c1 : c2, dAlpha * taper * 0.88 * env);
        ctx.lineWidth = (isFront ? 4.4 : 2.6) * taper * s;
        ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
        if (isFront && z > 0.25) {
          ctx.strokeStyle = hexToRgba(core, z * taper * 0.92 * env); ctx.lineWidth = 1.7 * taper * s; ctx.stroke();
        }
      }
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  // Layered multi-tone kinetic ram bow-wave cone
  const apexY = (-58 - flash * 10) * s * pulse;
  const wingX = (40 + flash * 6) * s * pulse;
  const wingY = 14 * s;
  ctx.fillStyle = hexToRgba(c1, (0.24 + flash * 0.16) * env);
  ctx.beginPath(); ctx.moveTo(-wingX, wingY);
  ctx.quadraticCurveTo(-wingX * 0.72, apexY * 0.72, 0, apexY);
  ctx.quadraticCurveTo(wingX * 0.72, apexY * 0.72, wingX, wingY);
  ctx.quadraticCurveTo(0, apexY * 0.52, -wingX, wingY); ctx.closePath(); ctx.fill();

  ctx.beginPath(); ctx.moveTo(-wingX, wingY);
  ctx.quadraticCurveTo(-wingX * 0.72, apexY * 0.72, 0, apexY);
  ctx.quadraticCurveTo(wingX * 0.72, apexY * 0.72, wingX, wingY);
  strokePlasmaPath(ctx, '#1A0906', c1, c2, core, 5.2, s, env);

  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = hexToRgba(c2, 0.58 * env); ctx.lineWidth = 1.8 * s;
  ctx.beginPath(); ctx.moveTo(-wingX * 0.64, 4 * s); ctx.quadraticCurveTo(0, apexY * 0.68, wingX * 0.64, 4 * s); ctx.stroke();

  for (let i = 0; i < 8; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const ph = (time * 5.2 + i * 0.173) % 1;
    const sx = side * (20 + (i >> 1) * 6.5 + ph * 11) * s;
    const sy = (-22 + ph * 82) * s;
    ctx.strokeStyle = hexToRgba(i % 3 === 0 ? core : c2, Math.sin(ph * Math.PI) * 0.92 * env);
    ctx.lineWidth = (1.9 - ph * 0.9) * s;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(sx - side * 2.5 * s, sy + (10 + (1 - ph) * 14) * s); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  drawFlareStamp(ctx, 0, apexY + 8 * s, (34 + flash * 18) * s, (10 + flash * 5) * s, 0, c2, 0.82 * env);
  drawGlowStamp(ctx, 0, apexY + 5 * s, (18 + flash * 12) * s, core, 0.85 * env);

  for (let i = 0; i < 4; i++) {
    const ph = (time * 2.4 + i * 0.25) % 1;
    const th = ph * TAU * 1.4 - spinPhase * 0.55 + i * HALF_PI;
    drawMotifAccent(ctx, motif, Math.sin(th) * (24 + ph * 14) * s, (-24 + ph * 70) * s, th * 0.5, (4.8 + (i % 2) * 1.2) * s, c1, c2, core, Math.sin(ph * Math.PI) * 0.92 * env);
  }
  ctx.restore();
}

// 2. SOLAR NOVA (炎龙冲霄) — Dragon-comet bow shock + twin whisker flares + braided helix tails
export function drawSolarNovaUnder(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number, time: number,
  theme?: SkillVfxTheme, progress01?: number
): void {
  if (theme?.motif === 'stealth') {
    drawStealthApexSkillUnder(ctx, x, y, s, time, theme, progress01);
    return;
  }
  const env = skillEnvelope(progress01);
  if (env <= 0.01) return;
  const flash = ignitionFlash(progress01);
  const c1 = theme?.color ?? '#FF521B';
  const c2 = theme?.accentColor ?? '#FFE57F';
  const core = theme?.coreColor ?? '#FFFDF0';
  const boost = theme?.isEpicOrLegendary ? 1.15 : 1;
  const pulse = 0.9 + 0.1 * Math.sin(time * 22);

  drawGlowStamp(ctx, x, y, (68 + flash * 24) * s * pulse, c1, 0.52 * env * boost);
  drawGlowStamp(ctx, x, y, (44 + flash * 16) * s * pulse, c2, 0.44 * env * boost);

  ctx.save(); ctx.translate(x, y); ctx.globalCompositeOperation = 'lighter';
  const rotBase = time * 1.9;
  for (let i = 0; i < 10; i++) {
    const a = rotBase + (TAU * i) / 10;
    const outerR = (52 + (i % 2 === 0 ? 14 : 6) * pulse + flash * 16) * s;
    ctx.strokeStyle = hexToRgba(i % 2 === 0 ? c2 : c1, 0.42 * env);
    ctx.lineWidth = (i % 2 === 0 ? 2.4 : 1.5) * s;
    ctx.beginPath(); ctx.moveTo(Math.cos(a) * 30 * s, Math.sin(a) * 30 * s); ctx.lineTo(Math.cos(a) * outerR, Math.sin(a) * outerR); ctx.stroke();
  }
  for (let i = 0; i < 2; i++) {
    const ph = (time * 2.4 + i * 0.5) % 1;
    ctx.strokeStyle = hexToRgba(i === 0 ? c2 : c1, (1 - ph) * 0.76 * env);
    ctx.lineWidth = (3.2 - ph * 1.8) * s;
    ctx.beginPath(); ctx.arc(0, 0, (34 + ph * 42) * s, 0, TAU); ctx.stroke();
  }
  drawIgnitionRing(ctx, (44 + (1 - flash) * 48) * s, core, flash, s);
  ctx.restore();
}

export function drawSolarNovaOver(
  ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, s: number, time: number,
  theme?: SkillVfxTheme, progress01?: number
): void {
  if (theme?.motif === 'stealth') {
    drawStealthApexSkillOver(ctx, x, y, rot, s, time, theme, progress01);
    return;
  }
  const env = skillEnvelope(progress01);
  if (env <= 0.01) return;
  const flash = ignitionFlash(progress01);
  const c1 = theme?.color ?? '#FF521B';
  const c2 = theme?.accentColor ?? '#FFE57F';
  const core = theme?.coreColor ?? '#FFFDF0';
  const motif = theme?.motif ?? 'default';
  const pulse = 0.92 + 0.08 * Math.sin(time * 26);

  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  // Braided twin-helix fire/frost/solar plasma ribbons trailing behind
  const tailSegs = 14;
  for (let rib = 0; rib < 2; rib++) {
    const sign = rib === 0 ? 1 : -1;
    const phaseShift = rib * Math.PI;
    ctx.beginPath();
    for (let k = 0; k <= tailSegs; k++) {
      const u = k / tailSegs;
      const ty = (-8 + u * 84) * s;
      const amp = (11 + u * 16) * s * (1 - u * 0.35);
      const tx = sign * (12 * (1 - u * 0.55) * s) + Math.sin(u * TAU * 1.4 - time * 18 + phaseShift) * amp;
      if (k === 0) ctx.moveTo(tx, ty); else ctx.lineTo(tx, ty);
    }
    ctx.strokeStyle = hexToRgba(c1, 0.74 * env); ctx.lineWidth = 7.4 * s; ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = hexToRgba(c2, 0.82 * env); ctx.lineWidth = 3.8 * s; ctx.stroke();
    ctx.strokeStyle = hexToRgba(core, 0.86 * env); ctx.lineWidth = 1.6 * s; ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }

  // Fierce dragon-comet plasma bow shock
  const apexY = (-64 - flash * 12) * s * pulse;
  const shX = (36 + flash * 6) * s * pulse;
  const shY = 12 * s;
  ctx.fillStyle = hexToRgba(c1, (0.28 + flash * 0.16) * env);
  ctx.beginPath(); ctx.moveTo(-shX, shY);
  ctx.bezierCurveTo(-shX * 0.95, -24 * s, -16 * s, apexY * 0.85, 0, apexY);
  ctx.bezierCurveTo(16 * s, apexY * 0.85, shX * 0.95, -24 * s, shX, shY);
  ctx.quadraticCurveTo(0, apexY * 0.42, -shX, shY); ctx.closePath(); ctx.fill();

  ctx.beginPath(); ctx.moveTo(-shX, shY);
  ctx.bezierCurveTo(-shX * 0.95, -24 * s, -16 * s, apexY * 0.85, 0, apexY);
  ctx.bezierCurveTo(16 * s, apexY * 0.85, shX * 0.95, -24 * s, shX, shY);
  strokePlasmaPath(ctx, '#1E0804', c1, c2, core, 5.4, s, env);

  // Twin sweeping dragon horn / whisker flares
  const whip = Math.sin(time * 20) * 4.5 * s;
  ctx.globalCompositeOperation = 'lighter';
  for (let side = -1; side <= 1; side += 2) {
    ctx.beginPath(); ctx.moveTo(side * 10 * s, apexY * 0.72);
    ctx.bezierCurveTo(side * 34 * s, apexY * 0.62 - whip * 0.4, side * 48 * s, -14 * s + whip, side * 44 * s, 26 * s - whip * 0.5);
    ctx.strokeStyle = hexToRgba(c1, 0.88 * env); ctx.lineWidth = 4.6 * s; ctx.stroke();
    ctx.strokeStyle = hexToRgba(c2, 0.92 * env); ctx.lineWidth = 2.4 * s; ctx.stroke();
    ctx.strokeStyle = hexToRgba(core, 0.9 * env); ctx.lineWidth = 1.15 * s; ctx.stroke();
    drawGlowStamp(ctx, side * 44 * s, 25 * s - whip * 0.5, 9 * s, c2, 0.75 * env);
  }
  ctx.globalCompositeOperation = 'source-over';
  drawFlareStamp(ctx, 0, apexY + 6 * s, (42 + flash * 20) * s, (12 + flash * 6) * s, 0, c2, 0.88 * env);
  drawFlareStamp(ctx, 0, apexY + 4 * s, (18 + flash * 10) * s, (28 + flash * 12) * s, 0, core, 0.78 * env);
  drawGlowStamp(ctx, 0, apexY + 4 * s, (20 + flash * 14) * s, core, 0.9 * env);

  for (let i = 0; i < 6; i++) {
    const ph = (time * 3.1 + i * 0.166) % 1;
    const ex = (i % 2 === 0 ? -1 : 1) * (16 + Math.sin(ph * TAU + i) * 18 + ph * 16) * s;
    drawGlowStamp(ctx, ex, (-28 + ph * 96) * s, (5.5 + (i % 2) * 2.5) * s, i % 3 === 0 ? core : c2, Math.sin(ph * Math.PI) * 0.74 * env);
  }
  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const ph = (time * 2.2 + i * 0.25) % 1;
    drawMotifAccent(ctx, motif, side * (28 + ph * 18) * s, (-18 + ph * 72) * s, side * 0.4 + ph * 2.2, 5.2 * s, c1, c2, core, Math.sin(ph * Math.PI) * 0.92 * env);
  }
  ctx.restore();
}

// 3. MACH BURST (音爆穿云) — Prandtl-Glauert vapor V-cone + tilted shock rings + Mach diamond
export function drawMachBurstUnder(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number, time: number,
  theme?: SkillVfxTheme, progress01?: number
): void {
  const env = skillEnvelope(progress01);
  if (env <= 0.01) return;
  const flash = ignitionFlash(progress01);
  const c1 = theme?.color ?? '#38E8D8';
  const c2 = theme?.accentColor ?? '#FFE47A';
  const core = theme?.coreColor ?? '#FFFFFF';
  const boost = theme?.isEpicOrLegendary ? 1.15 : 1;

  drawGlowStamp(ctx, x, y, (56 + flash * 22) * s, c1, 0.44 * env * boost);
  drawGlowStamp(ctx, x, y, (34 + flash * 14) * s, c2, 0.34 * env * boost);

  ctx.save(); ctx.translate(x, y);
  for (let i = 0; i < 2; i++) {
    const ph = (time * 3.2 + i * 0.5) % 1;
    const r = (34 + ph * 38) * s;
    const a = (1 - ph) * 0.78 * env;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU);
    ctx.strokeStyle = hexToRgba('#0B1E28', a * 0.32); ctx.lineWidth = (4.6 - ph * 2) * s; ctx.stroke();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = hexToRgba(i === 0 ? c1 : core, a); ctx.lineWidth = (2.4 - ph * 1.1) * s; ctx.stroke();
    ctx.globalCompositeOperation = 'source-over';
  }
  drawIgnitionRing(ctx, (40 + (1 - flash) * 44) * s, core, flash, s);
  ctx.restore();
}

export function drawMachBurstOver(
  ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, s: number, time: number,
  theme?: SkillVfxTheme, progress01?: number
): void {
  const env = skillEnvelope(progress01);
  if (env <= 0.01) return;
  const flash = ignitionFlash(progress01);
  const c1 = theme?.color ?? '#38E8D8';
  const c2 = theme?.accentColor ?? '#FFE47A';
  const core = theme?.coreColor ?? '#FFFFFF';
  const motif = theme?.motif ?? 'default';

  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.lineCap = 'round'; ctx.lineJoin = 'miter';

  const noseY = (-52 - flash * 8) * s;
  const coneX = (52 + flash * 8) * s;
  const coneY = 40 * s;

  // Prandtl-Glauert vapor V-cone skirt + layered shock edges
  ctx.fillStyle = hexToRgba(c1, (0.16 + flash * 0.12) * env);
  ctx.beginPath();
  ctx.moveTo(0, noseY); ctx.lineTo(coneX, coneY); ctx.quadraticCurveTo(0, 14 * s, -coneX, coneY);
  ctx.closePath(); ctx.fill();

  ctx.beginPath(); ctx.moveTo(-coneX, coneY); ctx.lineTo(0, noseY); ctx.lineTo(coneX, coneY);
  strokePlasmaPath(ctx, '#0A1C26', c1, c1, core, 3.8, s, env);

  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = hexToRgba(c2, 0.72 * env); ctx.lineWidth = 2.1 * s;
  ctx.beginPath(); ctx.moveTo(-coneX * 0.76, coneY + 8 * s); ctx.lineTo(0, -18 * s); ctx.lineTo(coneX * 0.76, coneY + 8 * s); ctx.stroke();

  for (let i = 0; i < 4; i++) {
    const ph = (time * 4.4 + i * 0.25) % 1;
    const a = Math.sin(ph * Math.PI) * 0.92 * env;
    drawDualStrokeEllipse(ctx, (-28 + ph * 84) * s, (14 + ph * 34) * s, (4.2 + ph * 8.5) * s, i % 2 === 0 ? c1 : c2, core, (3.2 - ph * 1.4) * s, (1.6 - ph * 0.6) * s, a * 0.85, a * 0.95);
  }
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 6; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const ph = (time * 6.0 + i * 0.166) % 1;
    const fx = side * coneX * (0.42 + (i >> 1) * 0.24) * (0.65 + ph * 0.45);
    const fy = (-14 + ph * 76) * s;
    ctx.strokeStyle = hexToRgba(i % 2 === 0 ? core : c1, Math.sin(ph * Math.PI) * 0.85 * env); ctx.lineWidth = 1.4 * s;
    ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + side * 3.5 * s, fy + (14 + (1 - ph) * 16) * s); ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';

  const dH = (11 + flash * 6) * s;
  ctx.fillStyle = hexToRgba(core, 0.96 * env);
  drawDiamondPath(ctx, 0, noseY + dH * 0.25, (5.5 + flash * 3) * s, dH * 0.8, dH * 0.9); ctx.fill();
  drawFlareStamp(ctx, 0, noseY + 2 * s, (38 + flash * 20) * s, (7 + flash * 4) * s, 0, c1, 0.9 * env);
  drawFlareStamp(ctx, 0, noseY + 2 * s, (20 + flash * 10) * s, (6 + flash * 3) * s, HALF_PI, core, 0.85 * env);
  drawGlowStamp(ctx, 0, noseY + 2 * s, (16 + flash * 10) * s, core, 0.88 * env);

  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const ph = (time * 2.8 + i * 0.25) % 1;
    drawMotifAccent(ctx, motif, side * (12 * s + ph * (coneX - 12 * s)), noseY + ph * (coneY - noseY), side * 0.55, 4.8 * s, c1, c2, core, Math.sin(ph * Math.PI) * 0.9 * env);
  }
  ctx.restore();
}

// 4. RAIL WARP (磁轨折跃) — Luminous dual magnetic rail corridor + containment rings + cross-bolts
export function drawRailWarpUnder(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number, time: number,
  theme?: SkillVfxTheme, progress01?: number
): void {
  const env = skillEnvelope(progress01);
  if (env <= 0.01) return;
  const flash = ignitionFlash(progress01);
  const c1 = theme?.color ?? '#38E8F5';
  const c2 = theme?.accentColor ?? '#B86BFF';
  const core = theme?.coreColor ?? '#F4FFFF';
  const boost = theme?.isEpicOrLegendary ? 1.15 : 1;

  drawGlowStamp(ctx, x, y, (62 + flash * 24) * s, c1, 0.48 * env * boost);
  drawGlowStamp(ctx, x, y, (42 + flash * 16) * s, c2, 0.42 * env * boost);

  ctx.save(); ctx.translate(x, y); ctx.rotate(time * 2.2);
  for (let ring = 0; ring < 2; ring++) {
    const ph = (time * 2.8 + ring * 0.5) % 1;
    const r = (36 + ph * 34) * s;
    ctx.strokeStyle = hexToRgba(ring === 0 ? c1 : c2, (1 - ph) * 0.8 * env);
    ctx.lineWidth = (2.8 - ph * 1.3) * s;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const ang = (TAU * k) / 6;
      const vx = Math.cos(ang) * r;
      const vy = Math.sin(ang) * r;
      if (k === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
    }
    ctx.closePath(); ctx.stroke();
  }
  drawIgnitionRing(ctx, (40 + (1 - flash) * 46) * s, core, flash, s);
  ctx.restore();
}

export function drawRailWarpOver(
  ctx: CanvasRenderingContext2D, x: number, y: number, rot: number, s: number, time: number,
  theme?: SkillVfxTheme, progress01?: number
): void {
  const env = skillEnvelope(progress01);
  if (env <= 0.01) return;
  const flash = ignitionFlash(progress01);
  const c1 = theme?.color ?? '#38E8F5';
  const c2 = theme?.accentColor ?? '#B86BFF';
  const core = theme?.coreColor ?? '#F4FFFF';
  const motif = theme?.motif ?? 'default';

  ctx.save(); ctx.translate(x, y); ctx.rotate(rot);
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';

  const railHalf = (22 + flash * 4) * s;
  const beamFwd = (-76 - flash * 14) * s;
  const beamAft = 64 * s;

  // Dual magnetic rail corridor with longitudinal additive flare stamps
  for (let side = -1; side <= 1; side += 2) {
    const rx = side * railHalf;
    ctx.beginPath(); ctx.moveTo(rx, beamFwd); ctx.lineTo(rx, beamAft);
    strokePlasmaPath(ctx, '#0A1024', c2, c1, core, 5.0, s, env);
    drawFlareStamp(ctx, rx, -28 * s, 32 * s, 6.5 * s, HALF_PI, c1, 0.76 * env);
    drawFlareStamp(ctx, rx, 16 * s, 30 * s, 6 * s, HALF_PI, c2, 0.68 * env);
    drawGlowStamp(ctx, rx, beamFwd + 8 * s, (11 + flash * 6) * s, core, 0.8 * env);
  }

  for (let i = 0; i < 4; i++) {
    const ph = (time * 3.8 + i * 0.25) % 1;
    const a = Math.sin(ph * Math.PI) * 0.88 * env;
    drawDualStrokeEllipse(ctx, (48 - ph * 106) * s, railHalf * (1.14 + 0.08 * Math.sin(time * 18 + i)), 6.2 * s, i % 2 === 0 ? c2 : c1, core, 2.4 * s, 1.15 * s, a * 0.82, a * 0.78);
  }
  ctx.globalCompositeOperation = 'lighter';
  const cw = railHalf * 0.82;
  for (let i = 0; i < 4; i++) {
    const ph = (time * 6.8 + i * 0.25) % 1;
    const cy = (46 - ph * 112) * s;
    const a = Math.sin(ph * Math.PI) * 0.95 * env;
    ctx.beginPath(); ctx.moveTo(-cw, cy + 12 * s); ctx.lineTo(0, cy - 7 * s); ctx.lineTo(cw, cy + 12 * s);
    ctx.strokeStyle = hexToRgba(i % 2 === 0 ? c1 : c2, a * 0.9); ctx.lineWidth = 3.2 * s; ctx.stroke();
    ctx.strokeStyle = hexToRgba(core, a * 0.95); ctx.lineWidth = 1.45 * s; ctx.stroke();
  }
  for (let b = 0; b < 3; b++) {
    const seed = time * (36 + b * 11) + b * 7.3;
    const by = (-42 + b * 36 + Math.sin(seed * 0.7) * 10) * s;
    ctx.beginPath(); ctx.moveTo(-railHalf, by);
    ctx.lineTo(-railHalf * 0.48, by + Math.sin(seed * 1.9) * 5.8 * s);
    ctx.lineTo(0, by + Math.cos(seed * 2.3) * 6.2 * s);
    ctx.lineTo(railHalf * 0.48, by + Math.sin(seed * 3.1) * 4.5 * s);
    ctx.lineTo(railHalf, by);
    ctx.strokeStyle = hexToRgba(b % 2 === 0 ? c2 : c1, 0.92 * env); ctx.lineWidth = 2.8 * s; ctx.stroke();
    ctx.strokeStyle = hexToRgba(core, 0.96 * env); ctx.lineWidth = 1.2 * s; ctx.stroke();
    drawGlowStamp(ctx, -railHalf, by, 7.5 * s, c1, 0.72 * env);
    drawGlowStamp(ctx, railHalf, by, 7.5 * s, c1, 0.72 * env);
  }
  ctx.globalCompositeOperation = 'source-over';
  drawFlareStamp(ctx, 0, beamFwd + 12 * s, (30 + flash * 16) * s, (9 + flash * 4) * s, 0, c1, 0.85 * env);

  for (let i = 0; i < 4; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const ph = (time * 3.0 + i * 0.25) % 1;
    drawMotifAccent(ctx, motif, side * (railHalf + 7.5 * s), (42 - ph * 96) * s, side * 0.25, 4.8 * s, c1, c2, core, Math.sin(ph * Math.PI) * 0.92 * env);
  }
  ctx.restore();
}
