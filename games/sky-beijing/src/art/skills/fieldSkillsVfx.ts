/**
 * Upgraded dual-layer (Under + Over) Canvas 2D VFX for the 4 field/tactical skills:
 * - 疾风旋涡 (`gale_snap`): 4-arm logarithmic inflow spiral + orbiting wind-scythes + motif particles
 * - 九霄灵域 (`celestial_phase`): counter-rotating dual astrolabe/lotus mandala + orbiting talismans
 * - 旋翼震荡 (`rotor_pulse`): 6 swept turbine downwash blades + 360° pressure rings + glowing tip crown
 * - 墨影时停 (`chrono_talon`): toothed Mohist gear + 12-hour dial + 3 luminous raptor-talon crescents
 *
 * Performance contract: zero blur filters, zero per-frame gradients, zero per-frame allocations.
 */

import { hexToRgba } from '../palette';
import { drawFlareStamp, drawGlowStamp } from './skillVfxSprites';
import type { SkillSkinMotif, SkillVfxTheme } from './types';

const TAU = Math.PI * 2;

function envAlpha(progress01?: number): number {
  if (progress01 === undefined) return 1;
  const p = progress01 < 0 ? 0 : progress01 > 1 ? 1 : progress01;
  const fadeIn = p < 0.08 ? p / 0.08 : 1;
  const fadeOut = p > 0.84 ? (1 - p) / 0.16 : 1;
  return fadeIn < fadeOut ? fadeIn : fadeOut;
}

function flashBoost(progress01?: number): number {
  if (progress01 === undefined || progress01 >= 0.22) return 0;
  return progress01 <= 0 ? 1 : 1 - progress01 / 0.22;
}

function strokeRing(ctx: CanvasRenderingContext2D, r: number, col: string, w: number): void {
  ctx.strokeStyle = col;
  ctx.lineWidth = w;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, TAU);
  ctx.stroke();
}

function drawCrescentBlade(
  ctx: CanvasRenderingContext2D, x: number, y: number, angle: number,
  len: number, width: number, fillCol: string, edgeCol: string, edgeW: number
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = fillCol;
  ctx.beginPath();
  ctx.moveTo(len, 0);
  ctx.quadraticCurveTo(len * 0.16, -width, -len * 0.88, -width * 0.3);
  ctx.quadraticCurveTo(len * 0.04, -width * 0.26, len, 0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = edgeCol;
  ctx.lineWidth = edgeW;
  ctx.beginPath();
  ctx.moveTo(len, 0);
  ctx.quadraticCurveTo(len * 0.16, -width, -len * 0.76, -width * 0.36);
  ctx.stroke();
  ctx.restore();
}

/** Skin-motif accent particle drawn in `Over` layers for Epic/Legendary readability. */
function drawMotifAccent(
  ctx: CanvasRenderingContext2D, x: number, y: number, size: number, angle: number,
  motif: SkillSkinMotif, c1: string, c2: string, core: string, alpha: number
): void {
  if (alpha <= 0.02 || size <= 0.5) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  if (motif === 'sakura' || motif === 'lotus') {
    ctx.fillStyle = hexToRgba(c2, alpha * 0.92);
    ctx.beginPath();
    ctx.moveTo(0, -size * 1.25);
    ctx.quadraticCurveTo(size * 0.95, -size * 0.3, 0, size * 0.95);
    ctx.quadraticCurveTo(-size * 0.95, -size * 0.3, 0, -size * 1.25);
    ctx.fill();
    ctx.fillStyle = hexToRgba(core, alpha * 0.85);
    ctx.beginPath();
    ctx.arc(0, -size * 0.15, size * 0.26, 0, TAU);
    ctx.fill();
  } else if (motif === 'thunder' || motif === 'cyber') {
    ctx.strokeStyle = hexToRgba(core, alpha * 0.95);
    ctx.lineWidth = Math.max(1.3, size * 0.28);
    ctx.beginPath();
    ctx.moveTo(-size * 0.9, -size * 0.45);
    ctx.lineTo(0, -size * 0.05);
    ctx.lineTo(-size * 0.25, size * 0.2);
    ctx.lineTo(size * 0.95, size * 0.65);
    ctx.stroke();
  } else if (motif === 'ink') {
    ctx.fillStyle = hexToRgba('#101622', alpha * 0.85);
    ctx.strokeStyle = hexToRgba(c2, alpha * 0.92);
    ctx.lineWidth = Math.max(1.2, size * 0.22);
    ctx.beginPath();
    ctx.ellipse(0, 0, size * 1.15, size * 0.48, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
  } else if (motif === 'frost') {
    ctx.strokeStyle = hexToRgba(core, alpha * 0.94);
    ctx.lineWidth = Math.max(1.2, size * 0.24);
    for (let k = 0; k < 3; k++) {
      const a = (Math.PI * k) / 3;
      const dx = Math.cos(a) * size;
      const dy = Math.sin(a) * size;
      ctx.beginPath();
      ctx.moveTo(-dx, -dy);
      ctx.lineTo(dx, dy);
      ctx.stroke();
    }
  } else if (motif === 'mecha' || motif === 'crimson') {
    ctx.strokeStyle = hexToRgba(c2, alpha * 0.94);
    ctx.lineWidth = Math.max(1.4, size * 0.28);
    ctx.beginPath();
    ctx.moveTo(-size * 0.8, -size * 0.7);
    ctx.lineTo(size * 0.55, 0);
    ctx.lineTo(-size * 0.8, size * 0.7);
    ctx.stroke();
  } else if (motif === 'porcelain' || motif === 'armillary' || motif === 'astral') {
    ctx.fillStyle = hexToRgba(core, alpha * 0.95);
    ctx.beginPath();
    ctx.moveTo(0, -size * 1.2);
    ctx.lineTo(size * 0.34, -size * 0.34);
    ctx.lineTo(size * 1.2, 0);
    ctx.lineTo(size * 0.34, size * 0.34);
    ctx.lineTo(0, size * 1.2);
    ctx.lineTo(-size * 0.34, size * 0.34);
    ctx.lineTo(-size * 1.2, 0);
    ctx.lineTo(-size * 0.34, -size * 0.34);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.fillStyle = hexToRgba(c1, alpha * 0.65);
    ctx.beginPath();
    ctx.moveTo(size * 1.25, 0);
    ctx.lineTo(0, size * 0.42);
    ctx.lineTo(-size, 0);
    ctx.lineTo(0, -size * 0.42);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = hexToRgba(core, alpha * 0.92);
    ctx.beginPath();
    ctx.arc(size * 0.2, 0, size * 0.24, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

// ============================================================================
// 1. 疾风旋涡 (`gale_snap`) — 4-arm inflow spiral + orbiting wind-scythes
// ============================================================================

export function drawGaleSnapUnder(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number,
  time: number, theme?: SkillVfxTheme, progress01?: number
): void {
  const env = envAlpha(progress01);
  if (env <= 0.01) return;
  const flash = flashBoost(progress01);
  const c1 = theme?.color ?? '#18C4B0';
  const c2 = theme?.accentColor ?? '#A8FFF4';

  ctx.save();
  ctx.translate(x, y);
  drawGlowStamp(ctx, 0, 0, (78 + flash * 24) * s, c1, 0.38 * env);
  drawGlowStamp(ctx, 0, 0, 42 * s, c2, 0.44 * env);

  // Subtle dark contrast backing so the spiral pops over bright Stratosphere clouds
  strokeRing(ctx, 68 * s, hexToRgba('#061A20', 0.34 * env), 4.6 * s);

  // 4-arm logarithmic inflow spiral with tapered dual-pass wind ribbons
  const baseSpin = time * 5.2;
  ctx.lineCap = 'round';
  for (let arm = 0; arm < 4; arm++) {
    const armOffset = baseSpin + (TAU * arm) / 4;
    ctx.beginPath();
    for (let step = 0; step <= 8; step++) {
      const t = step / 8;
      const r = (74 - t * 58) * s;
      const a = armOffset + t * 1.95;
      if (step === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.strokeStyle = hexToRgba(c1, 0.68 * env);
    ctx.lineWidth = 4.2 * s;
    ctx.stroke();
    ctx.strokeStyle = hexToRgba(c2, 0.88 * env);
    ctx.lineWidth = 1.7 * s;
    ctx.stroke();
  }

  // Inward suction wind-streaks
  for (let i = 0; i < 6; i++) {
    const ph = 1 - ((time * 2.4 + i / 6) % 1);
    const r = (22 + ph * 52) * s;
    const a = baseSpin * 0.8 + i * 1.05 + (1 - ph) * 1.2;
    ctx.strokeStyle = hexToRgba(i % 2 === 0 ? c2 : c1, Math.sin(ph * Math.PI) * 0.78 * env);
    ctx.lineWidth = (1.6 + (1 - ph) * 1.4) * s;
    ctx.beginPath();
    ctx.arc(0, 0, r, a, a + 0.42);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawGaleSnapOver(
  ctx: CanvasRenderingContext2D, x: number, y: number, _rot: number, s: number,
  time: number, theme?: SkillVfxTheme, progress01?: number
): void {
  const env = envAlpha(progress01);
  if (env <= 0.01) return;
  const flash = flashBoost(progress01);
  const c1 = theme?.color ?? '#18C4B0';
  const c2 = theme?.accentColor ?? '#A8FFF4';
  const core = theme?.coreColor ?? '#FFFFFF';
  const motif = theme?.motif ?? 'default';

  ctx.save();
  ctx.translate(x, y);
  drawGlowStamp(ctx, 0, 0, (24 + flash * 16) * s, c2, (0.42 + flash * 0.35) * env);
  drawFlareStamp(ctx, 0, 0, (28 + flash * 22) * s, 8 * s, time * 4.2, core, (0.48 + flash * 0.42) * env);

  // 3 orbiting crescent wind-scythes visible above Epic/Legendary skins
  const scytheSpin = time * 6.8;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const fillCol = hexToRgba(c2, 0.84 * env);
  const edgeCol = hexToRgba(core, 0.94 * env);
  for (let k = 0; k < 3; k++) {
    const a = scytheSpin + (TAU * k) / 3;
    const r = (48 + Math.sin(time * 8 + k * 2) * 3.5) * s;
    const cx = Math.cos(a) * r;
    const cy = Math.sin(a) * r;
    drawCrescentBlade(ctx, cx, cy, a + Math.PI * 0.5, 15 * s, 7.5 * s, fillCol, edgeCol, 1.6 * s);
    drawFlareStamp(ctx, cx, cy, 13 * s, 4.2 * s, a + Math.PI * 0.5, c2, 0.65 * env);
  }
  ctx.restore();

  for (let i = 0; i < 6; i++) {
    const a = -time * 3.6 + (TAU * i) / 6;
    const r = (36 + (i % 3) * 14) * s;
    drawMotifAccent(ctx, Math.cos(a) * r, Math.sin(a) * r, (4.8 + (i % 2) * 1.4) * s, a + time * 4, motif, c1, c2, core, 0.9 * env);
  }
  ctx.restore();
}

// ============================================================================
// 2. 九霄灵域 (`celestial_phase`) — Dual astrolabe/lotus mandala + talismans
// ============================================================================

export function drawCelestialPhaseUnder(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number,
  time: number, theme?: SkillVfxTheme, progress01?: number
): void {
  const env = envAlpha(progress01);
  if (env <= 0.01) return;
  const flash = flashBoost(progress01);
  const c1 = theme?.color ?? '#F5B82E';
  const c2 = theme?.accentColor ?? '#FFF7D6';

  ctx.save();
  ctx.translate(x, y);
  drawGlowStamp(ctx, 0, 0, (84 + flash * 26) * s, c1, 0.36 * env);
  drawGlowStamp(ctx, 0, 0, 48 * s, c2, 0.38 * env);

  // Outer rotating astrolabe + 8-petal sacred lotus mandala
  const outerR = 68 * s;
  ctx.save();
  ctx.rotate(time * 1.15);
  strokeRing(ctx, outerR, hexToRgba('#181006', 0.34 * env), 4.6 * s);
  strokeRing(ctx, outerR, hexToRgba(c1, 0.88 * env), 2.2 * s);

  ctx.strokeStyle = hexToRgba(c2, 0.78 * env);
  ctx.lineWidth = 1.8 * s;
  for (let k = 0; k < 8; k++) {
    const a = (TAU * k) / 8;
    const tipX = Math.cos(a) * outerR * 0.96;
    const tipY = Math.sin(a) * outerR * 0.96;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a - 0.24) * outerR * 0.58, Math.sin(a - 0.24) * outerR * 0.58);
    ctx.quadraticCurveTo(Math.cos(a - 0.1) * outerR * 0.88, Math.sin(a - 0.1) * outerR * 0.88, tipX, tipY);
    ctx.quadraticCurveTo(Math.cos(a + 0.1) * outerR * 0.88, Math.sin(a + 0.1) * outerR * 0.88, Math.cos(a + 0.24) * outerR * 0.58, Math.sin(a + 0.24) * outerR * 0.58);
    ctx.stroke();
    drawGlowStamp(ctx, tipX, tipY, 7.5 * s, c2, 0.55 * env);
  }
  ctx.restore();

  // Inner counter-rotating octagram (two interlocked squares)
  ctx.save();
  ctx.rotate(-time * 1.85);
  const innerR = 46 * s;
  ctx.strokeStyle = hexToRgba(c1, 0.82 * env);
  ctx.lineWidth = 1.9 * s;
  for (let sq = 0; sq < 2; sq++) {
    const base = sq * (Math.PI * 0.25);
    ctx.beginPath();
    for (let v = 0; v < 4; v++) {
      const a = base + Math.PI * 0.5 * v;
      if (v === 0) ctx.moveTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
      else ctx.lineTo(Math.cos(a) * innerR, Math.sin(a) * innerR);
    }
    ctx.closePath();
    ctx.stroke();
  }
  strokeRing(ctx, innerR * 0.7, hexToRgba(c2, 0.72 * env), 1.5 * s);
  ctx.restore();
  ctx.restore();
}

export function drawCelestialPhaseOver(
  ctx: CanvasRenderingContext2D, x: number, y: number, _rot: number, s: number,
  time: number, theme?: SkillVfxTheme, progress01?: number
): void {
  const env = envAlpha(progress01);
  if (env <= 0.01) return;
  const flash = flashBoost(progress01);
  const c1 = theme?.color ?? '#F5B82E';
  const c2 = theme?.accentColor ?? '#FFF7D6';
  const core = theme?.coreColor ?? '#FFFFFF';
  const motif = theme?.motif ?? 'default';
  const haloR = 56 * s;

  ctx.save();
  ctx.translate(x, y);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  strokeRing(ctx, haloR, hexToRgba(c2, (0.54 + 0.14 * Math.sin(time * 8)) * env), 2.0 * s);
  ctx.restore();

  // 4 orbiting celestial talismans / lotus petals / ink strokes + trailing arcs
  const orbitRot = -time * 2.25;
  for (let k = 0; k < 4; k++) {
    const a = orbitRot + (TAU * k) / 4;
    const tx = Math.cos(a) * haloR;
    const ty = Math.sin(a) * haloR;
    ctx.strokeStyle = hexToRgba(c1, 0.72 * env);
    ctx.lineWidth = 2.2 * s;
    ctx.beginPath();
    ctx.arc(0, 0, haloR, a, a + 0.44);
    ctx.stroke();

    drawGlowStamp(ctx, tx, ty, 12 * s, c1, 0.56 * env);
    if (motif === 'lotus' || motif === 'ink' || motif === 'sakura') {
      drawMotifAccent(ctx, tx, ty, 6.2 * s, a + Math.PI * 0.5, motif, c1, c2, core, 0.96 * env);
    } else {
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(a + Math.PI * 0.5);
      ctx.fillStyle = hexToRgba(c1, 0.88 * env);
      ctx.strokeStyle = hexToRgba(core, 0.95 * env);
      ctx.lineWidth = 1.2 * s;
      ctx.fillRect(-3.2 * s, -6.4 * s, 6.4 * s, 12.8 * s);
      ctx.strokeRect(-3.2 * s, -6.4 * s, 6.4 * s, 12.8 * s);
      ctx.restore();
    }
    drawFlareStamp(ctx, tx, ty, 14 * s, 3.6 * s, a + Math.PI * 0.5, core, 0.62 * env);
  }

  if (flash > 0.02) {
    drawFlareStamp(ctx, 0, 0, 58 * s * flash, 9 * s, 0, core, 0.75 * flash);
    drawFlareStamp(ctx, 0, 0, 58 * s * flash, 9 * s, Math.PI * 0.5, c2, 0.75 * flash);
  }
  ctx.restore();
}

// ============================================================================
// 3. 旋翼震荡 (`rotor_pulse`) — 6 swept turbine blades + pressure rings + crown
// ============================================================================

export function drawRotorPulseUnder(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number,
  time: number, theme?: SkillVfxTheme, progress01?: number
): void {
  const env = envAlpha(progress01);
  if (env <= 0.01) return;
  const flash = flashBoost(progress01);
  const c1 = theme?.color ?? '#18E0C0';
  const c2 = theme?.accentColor ?? '#D8FFF8';

  ctx.save();
  ctx.translate(x, y);
  drawGlowStamp(ctx, 0, 0, (86 + flash * 24) * s, c1, 0.36 * env);

  // 3 pulsing 360° pressure rings
  for (let i = 0; i < 3; i++) {
    const ph = (time * 2.8 + i / 3) % 1;
    const r = (24 + ph * 58) * s;
    const alpha = (1 - ph) * 0.86 * env;
    strokeRing(ctx, r, hexToRgba('#061A1E', alpha * 0.38), (4.6 - ph * 1.8) * s);
    strokeRing(ctx, r, hexToRgba(i % 2 === 0 ? c1 : c2, alpha), (2.8 - ph * 1.3) * s);
  }

  // 6 swept turbine downwash blades with motion-blur arcs
  ctx.save();
  ctx.rotate(time * 8.4);
  const rIn = 18 * s;
  const rMid = 46 * s;
  const rOut = 66 * s;
  for (let k = 0; k < 6; k++) {
    const a = (TAU * k) / 6;
    const ctrlA = a - 0.34;
    const tipA = a - 0.14;
    ctx.fillStyle = hexToRgba(k % 2 === 0 ? c1 : c2, 0.34 * env);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
    ctx.quadraticCurveTo(Math.cos(ctrlA) * rMid, Math.sin(ctrlA) * rMid, Math.cos(tipA) * rOut, Math.sin(tipA) * rOut);
    ctx.lineTo(Math.cos(tipA - 0.24) * rOut * 0.92, Math.sin(tipA - 0.24) * rOut * 0.92);
    ctx.quadraticCurveTo(Math.cos(ctrlA - 0.22) * rMid * 0.9, Math.sin(ctrlA - 0.22) * rMid * 0.9, Math.cos(a) * rIn, Math.sin(a) * rIn);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = hexToRgba(c2, 0.72 * env);
    ctx.lineWidth = 2.0 * s;
    ctx.beginPath();
    ctx.arc(0, 0, rOut * 0.94, tipA - 0.42, tipA);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

export function drawRotorPulseOver(
  ctx: CanvasRenderingContext2D, x: number, y: number, _rot: number, s: number,
  time: number, theme?: SkillVfxTheme, progress01?: number
): void {
  const env = envAlpha(progress01);
  if (env <= 0.01) return;
  const flash = flashBoost(progress01);
  const c1 = theme?.color ?? '#18E0C0';
  const c2 = theme?.accentColor ?? '#D8FFF8';
  const core = theme?.coreColor ?? '#FFFFFF';
  const motif = theme?.motif ?? 'default';

  ctx.save();
  ctx.translate(x, y);

  // Crisp glowing rotor tip crown above Mecha/Dragon Epic skins
  const crownR = 52 * s;
  const spin = time * 11.2;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (let k = 0; k < 6; k++) {
    const a = spin + (TAU * k) / 6;
    ctx.strokeStyle = hexToRgba(k % 2 === 0 ? core : c2, 0.86 * env);
    ctx.lineWidth = 2.6 * s;
    ctx.beginPath();
    ctx.arc(0, 0, crownR, a - 0.34, a);
    ctx.stroke();
    drawFlareStamp(ctx, Math.cos(a) * crownR, Math.sin(a) * crownR, 13 * s, 3.8 * s, a + Math.PI * 0.5, k % 2 === 0 ? core : c1, 0.68 * env);
  }
  ctx.restore();

  const pulse = 0.85 + 0.15 * Math.sin(time * 22);
  drawGlowStamp(ctx, 0, 0, (18 + flash * 16) * s * pulse, c2, (0.44 + flash * 0.36) * env);
  drawFlareStamp(ctx, 0, 0, (24 + flash * 20) * s, 5.5 * s, -spin * 0.5, core, (0.52 + flash * 0.38) * env);

  for (let i = 0; i < 3; i++) {
    const a = -time * 4.4 + (TAU * i) / 3;
    drawMotifAccent(ctx, Math.cos(a) * 38 * s, Math.sin(a) * 38 * s, 5.2 * s, a + Math.PI * 0.5, motif, c1, c2, core, 0.9 * env);
  }
  ctx.restore();
}

// ============================================================================
// 4. 墨影时停 (`chrono_talon`) — Mohist gear + 12h dial + 3 raptor-talon slashes
// ============================================================================

export function drawChronoTalonUnder(
  ctx: CanvasRenderingContext2D, x: number, y: number, s: number,
  time: number, theme?: SkillVfxTheme, progress01?: number
): void {
  const env = envAlpha(progress01);
  if (env <= 0.01) return;
  const flash = flashBoost(progress01);
  const c1 = theme?.color ?? '#F5C451';
  const c2 = theme?.accentColor ?? '#24D8B8';

  ctx.save();
  ctx.translate(x, y);
  drawGlowStamp(ctx, 0, 0, (82 + flash * 24) * s, c2, 0.3 * env);
  drawGlowStamp(ctx, 0, 0, 54 * s, c1, 0.32 * env);

  // Toothed Mohist bronze/porcelain/armillary gear (16 teeth)
  const gearIn = 58 * s;
  const gearOut = 66 * s;
  ctx.save();
  ctx.rotate(time * 0.9);
  ctx.beginPath();
  for (let i = 0; i < 16; i++) {
    const a0 = (TAU * i) / 16;
    if (i === 0) ctx.moveTo(Math.cos(a0) * gearIn, Math.sin(a0) * gearIn);
    else ctx.lineTo(Math.cos(a0) * gearIn, Math.sin(a0) * gearIn);
    ctx.lineTo(Math.cos(a0 + 0.12) * gearOut, Math.sin(a0 + 0.12) * gearOut);
    ctx.lineTo(Math.cos(a0 + 0.24) * gearOut, Math.sin(a0 + 0.24) * gearOut);
    ctx.lineTo(Math.cos(a0 + 0.31) * gearIn, Math.sin(a0 + 0.31) * gearIn);
  }
  ctx.closePath();
  ctx.strokeStyle = hexToRgba('#141008', 0.42 * env);
  ctx.lineWidth = 4.4 * s;
  ctx.stroke();
  ctx.strokeStyle = hexToRgba(c1, 0.9 * env);
  ctx.lineWidth = 2.0 * s;
  ctx.stroke();

  // Inner gear rim + 12-hour celestial dial ticks
  strokeRing(ctx, 48 * s, hexToRgba(c2, 0.8 * env), 1.8 * s);

  for (let i = 0; i < 12; i++) {
    const a = (TAU * i) / 12;
    const isCardinal = i % 3 === 0;
    const r0 = (isCardinal ? 38 : 43) * s;
    ctx.strokeStyle = hexToRgba(isCardinal ? '#FFF6D4' : c1, (isCardinal ? 0.95 : 0.72) * env);
    ctx.lineWidth = (isCardinal ? 2.4 : 1.5) * s;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * 53 * s, Math.sin(a) * 53 * s);
    ctx.stroke();
    if (isCardinal) drawGlowStamp(ctx, Math.cos(a) * 53 * s, Math.sin(a) * 53 * s, 7.5 * s, c1, 0.62 * env);
  }
  ctx.restore();

  // Sweeping celestial clockwork hands (hour + minute)
  const hourA = time * 0.75 - Math.PI * 0.5;
  const minA = time * 3.8 - Math.PI * 0.5;
  ctx.lineCap = 'round';
  ctx.strokeStyle = hexToRgba(c1, 0.88 * env);
  ctx.lineWidth = 2.8 * s;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(Math.cos(hourA) * 30 * s, Math.sin(hourA) * 30 * s);
  ctx.stroke();

  ctx.strokeStyle = hexToRgba(c2, 0.92 * env);
  ctx.lineWidth = 2.0 * s;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(Math.cos(minA) * 45 * s, Math.sin(minA) * 45 * s);
  ctx.stroke();
  ctx.restore();
}

export function drawChronoTalonOver(
  ctx: CanvasRenderingContext2D, x: number, y: number, _rot: number, s: number,
  time: number, theme?: SkillVfxTheme, progress01?: number
): void {
  const env = envAlpha(progress01);
  if (env <= 0.01) return;
  const flash = flashBoost(progress01);
  const c1 = theme?.color ?? '#F5C451';
  const c2 = theme?.accentColor ?? '#24D8B8';
  const core = theme?.coreColor ?? '#FFF8DC';
  const motif = theme?.motif ?? 'default';

  ctx.save();
  ctx.translate(x, y);

  // Time-dilation rim glint + 3 sharp luminous raptor-talon slash crescents
  const rimR = 62 * s;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  strokeRing(ctx, rimR, hexToRgba(c2, (0.48 + flash * 0.35) * env), 1.8 * s);

  for (let g = 0; g < 2; g++) {
    const ga = time * 2.1 + g * Math.PI;
    drawFlareStamp(ctx, Math.cos(ga) * rimR, Math.sin(ga) * rimR, 18 * s, 4.2 * s, ga + Math.PI * 0.5, core, 0.72 * env);
  }

  const talonSpin = -time * 4.4;
  const talonR = 50 * s;
  const fillCol = hexToRgba(c1, 0.88 * env);
  const edgeCol = hexToRgba(core, 0.98 * env);
  for (let k = 0; k < 3; k++) {
    const a = talonSpin + (TAU * k) / 3;
    const tx = Math.cos(a) * talonR;
    const ty = Math.sin(a) * talonR;
    ctx.strokeStyle = hexToRgba(c2, 0.78 * env);
    ctx.lineWidth = 2.6 * s;
    ctx.beginPath();
    ctx.arc(0, 0, talonR, a, a + 0.56);
    ctx.stroke();
    drawCrescentBlade(ctx, tx, ty, a - Math.PI * 0.5, 16 * s, 7 * s, fillCol, edgeCol, 1.8 * s);
    drawFlareStamp(ctx, tx, ty, 16 * s, 4.4 * s, a - Math.PI * 0.5, core, (0.72 + flash * 0.25) * env);
  }
  ctx.restore();

  for (let k = 0; k < 3; k++) {
    const a = talonSpin + (TAU * (k + 0.5)) / 3;
    drawMotifAccent(ctx, Math.cos(a) * 42 * s, Math.sin(a) * 42 * s, 5.4 * s, a, motif, c1, c2, core, 0.92 * env);
  }
  ctx.restore();
}
