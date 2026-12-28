/**
 * Strategy-mapped aircraft exhaust propulsion & bespoke active skill VFX for Cloud Wings.
 * Supports all 8 aircraft propulsion styles (`ribbon_kite`, `radial_flame`, `mach_diamond`,
 * `spirit_feather`, `rotor_wash`, `maglev_arc`, `rocket_pulse`, `clockwork_wing`) and
 * re-exports all 8 active skill renderers from `src/art/skillVfx.ts`.
 */

import { resolveSkin } from '../data/skins';
import type { AircraftExhaustConfig, AircraftExhaustStyle, AircraftId, SkinId, SkinSpec } from '../types';
import { hexToRgba } from './palette';
import { drawSkinTrailWake } from './skinTrailRenderer';

export {
  drawBarrelRamOver,
  drawBarrelRamUnder,
  drawCelestialPhaseOver,
  drawCelestialPhaseUnder,
  drawChronoTalonOver,
  drawChronoTalonUnder,
  drawGaleSnapOver,
  drawGaleSnapUnder,
  drawMachBurstOver,
  drawMachBurstUnder,
  drawRailWarpOver,
  drawRailWarpUnder,
  drawRotorPulseOver,
  drawRotorPulseUnder,
  drawSolarNovaOver,
  drawSolarNovaUnder,
  type SkillSkinMotif,
  type SkillVfxTheme,
} from './skillVfx';

export type ExhaustStyle = AircraftExhaustStyle;
export type AircraftExhaustSpec = AircraftExhaustConfig;

export function resolveAircraftExhaust(aircraftId: AircraftId, skinId?: SkinId | null): AircraftExhaustSpec {
  return resolveSkin(aircraftId, skinId).exhaust;
}

export interface BespokeExhaustParams {
  x: number;
  y: number;
  rot: number;
  baseScale: number;
  spriteSize: number;
  bank: number;
  pitch: number;
  time: number;
  boosting: boolean;
  diveSurging: boolean;
  powerDiving: boolean;
  machFactor: number;
  /** True when any active skill is running. */
  skillActive?: boolean;
  /** Optional throttle override from active SkillSpec. */
  throttleOverride?: number;
  /** Optional fiery plume boost from active SkillSpec. */
  fiery?: boolean;
  /** Optional supersonic vapor cone force from active SkillSpec. */
  forceSupersonic?: boolean;
  /** Optional mechanic telemetry from the 4 new flight models. */
  mechanicCharge01?: number;
  mechanicStage?: number;
  mechanicActive?: boolean;
  wingFlapPhase?: number;
  hoverFactor01?: number;
  rocketCharging?: boolean;
  rocketCharge01?: number;
  rocketBlastTimer?: number;
  rocketBlastPower?: number;
  flapStrokeActive?: boolean;
  kunpengActive?: boolean;
  exhaust: AircraftExhaustSpec;
  /** Optional resolved skin for bespoke 16-skin `SkinTrailStyle` wakes. */
  skin?: SkinSpec;
}

export interface ExhaustDrawContext {
  ctx: CanvasRenderingContext2D;
  p: BespokeExhaustParams;
  surge: boolean;
  throttle: number;
}

export type ExhaustDrawFn = (c: ExhaustDrawContext) => void;

const drawRibbonKiteExhaust: ExhaustDrawFn = ({ ctx, p, surge, throttle }) => {
  const { spriteSize, baseScale, time, bank, exhaust } = p;
  const tailY = spriteSize * 0.38;
  const ribbonLen = (18 + throttle * 26) * baseScale;
  ctx.lineCap = 'round';
  for (let side = -1; side <= 1; side += 2) {
    const startX = side * spriteSize * 0.1;
    const col = side < 0 ? exhaust.sparkColor : exhaust.outerColor;
    const g = ctx.createLinearGradient(startX, tailY, startX, tailY + ribbonLen);
    g.addColorStop(0, hexToRgba(col, surge ? 0.92 : 0.68));
    g.addColorStop(0.65, hexToRgba(exhaust.coreColor, surge ? 0.72 : 0.42));
    g.addColorStop(1, hexToRgba(col, 0));
    ctx.strokeStyle = g;
    ctx.lineWidth = (surge ? 3.2 : 2.1) * baseScale;
    ctx.beginPath();
    ctx.moveTo(startX, tailY);
    const segs = 6;
    for (let i = 1; i <= segs; i++) {
      const f = i / segs;
      const sway =
        Math.sin(time * (surge ? 20 : 12) - f * 5.2 + side * 1.4) * (4.5 + f * 6.5) * baseScale -
        bank * f * 8;
      ctx.lineTo(startX + sway, tailY + f * ribbonLen);
    }
    ctx.stroke();
  }
  if (surge) {
    for (let i = 0; i < 4; i++) {
      const ph = (time * 5.5 + i * 0.27) % 1;
      const sx = Math.sin(i * 4.1 + time * 9) * 11 * baseScale;
      const sy = tailY + ph * ribbonLen * 1.15;
      ctx.fillStyle = hexToRgba(exhaust.coreColor, (1 - ph) * 0.9);
      ctx.fillRect(sx - 1.5, sy - 1.5, 3, 3);
    }
  }
};

const drawRadialFlameExhaust: ExhaustDrawFn = ({ ctx, p, surge, throttle }) => {
  const { spriteSize, baseScale, time, exhaust, fiery } = p;
  const pulse = 0.78 + 0.22 * Math.sin(time * 36);
  const plumeLen = (10 + throttle * 20 + (fiery ? 10 : 0)) * baseScale * pulse;
  const cowlingY = -spriteSize * 0.14;
  for (let side = -1; side <= 1; side += 2) {
    const ex = side * spriteSize * 0.15;
    const g = ctx.createLinearGradient(ex, cowlingY, ex + side * 4 * baseScale, cowlingY + plumeLen);
    g.addColorStop(0, hexToRgba(exhaust.coreColor, surge ? 0.94 : 0.45));
    g.addColorStop(0.45, hexToRgba(exhaust.outerColor, surge ? 0.82 : 0.28));
    g.addColorStop(1, 'rgba(255,90,54,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(ex - 2.4 * baseScale, cowlingY);
    ctx.lineTo(ex + 2.4 * baseScale, cowlingY);
    ctx.lineTo(ex + side * 3.5 * baseScale, cowlingY + plumeLen);
    ctx.closePath();
    ctx.fill();
  }
  if (surge) {
    const tailY = spriteSize * 0.36;
    const tLen = (16 + throttle * 16) * baseScale * pulse;
    const tg = ctx.createLinearGradient(0, tailY, 0, tailY + tLen);
    tg.addColorStop(0, exhaust.coreColor);
    tg.addColorStop(0.4, hexToRgba(exhaust.outerColor, 0.9));
    tg.addColorStop(1, 'rgba(255,90,54,0)');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.moveTo(-5.5 * baseScale, tailY);
    ctx.lineTo(5.5 * baseScale, tailY);
    ctx.lineTo(0, tailY + tLen);
    ctx.closePath();
    ctx.fill();

    for (let i = 0; i < 5; i++) {
      const ph = (time * 7.2 + i * 0.21) % 1;
      const ex = Math.sin(i * 9.3 + time * 14) * 9 * baseScale;
      const ey = tailY + ph * tLen * 1.35;
      ctx.fillStyle = hexToRgba(i % 2 === 0 ? exhaust.sparkColor : exhaust.outerColor, (1 - ph) * 0.92);
      ctx.beginPath();
      ctx.arc(ex, ey, (1.2 + (1 - ph) * 1.4) * baseScale, 0, Math.PI * 2);
      ctx.fill();
    }
  }
};

const drawMachDiamondExhaust: ExhaustDrawFn = ({ ctx, p, surge, throttle }) => {
  const { spriteSize, baseScale, time, boosting, powerDiving, machFactor, forceSupersonic, exhaust } = p;
  const tailY = spriteSize * 0.4;
  const pulse = 0.84 + 0.16 * Math.sin(time * 44);
  const plumeLen = (12 + throttle * 28) * baseScale * pulse;
  for (let side = -1; side <= 1; side += 2) {
    const nx = side * spriteSize * 0.082;
    const g = ctx.createLinearGradient(nx, tailY, nx, tailY + plumeLen);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(0.28, hexToRgba(exhaust.coreColor, 0.95));
    g.addColorStop(0.68, hexToRgba(exhaust.outerColor, 0.78));
    g.addColorStop(1, 'rgba(56,232,216,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(nx - 3.6 * baseScale, tailY);
    ctx.lineTo(nx + 3.6 * baseScale, tailY);
    ctx.lineTo(nx, tailY + plumeLen);
    ctx.closePath();
    ctx.fill();

    if (surge) {
      for (let d = 0; d < 3; d++) {
        const dy = tailY + ((d + 0.5) / 3) * plumeLen * 0.78;
        const dw = (2.4 - d * 0.55) * baseScale;
        ctx.fillStyle = hexToRgba('#FFFFFF', 0.88 - d * 0.22);
        ctx.beginPath();
        ctx.moveTo(nx, dy - dw);
        ctx.lineTo(nx + dw * 0.8, dy);
        ctx.lineTo(nx, dy + dw);
        ctx.lineTo(nx - dw * 0.8, dy);
        ctx.closePath();
        ctx.fill();
      }
    }
  }
  const supersonic = forceSupersonic || powerDiving || (boosting && machFactor >= 1.15);
  if (supersonic) {
    const coneAlpha = forceSupersonic || powerDiving ? 0.52 : 0.34;
    const vg = ctx.createRadialGradient(
      0, spriteSize * 0.04, spriteSize * 0.14,
      0, spriteSize * 0.12, spriteSize * 0.56
    );
    vg.addColorStop(0, 'rgba(232,252,255,0)');
    vg.addColorStop(0.65, hexToRgba('#D8FAFF', coneAlpha));
    vg.addColorStop(1, 'rgba(56,232,216,0)');
    ctx.fillStyle = vg;
    ctx.beginPath();
    ctx.ellipse(0, spriteSize * 0.06, spriteSize * 0.54, spriteSize * 0.24, 0, 0, Math.PI * 2);
    ctx.fill();
  }
};

const drawSpiritFeatherExhaust: ExhaustDrawFn = ({ ctx, p, surge, throttle }) => {
  const { spriteSize, baseScale, time, bank, exhaust } = p;
  const tailY = spriteSize * 0.36;
  const trailSpan = (18 + throttle * 24) * baseScale;

  for (let i = 0; i < 3; i++) {
    const ph = (time * (surge ? 2.6 : 1.4) + i * 0.33) % 1;
    const wy = tailY + ph * trailSpan;
    const wx = Math.sin(time * 4.5 + i * 2.4) * (5 + ph * 9) * baseScale - bank * ph * 8;
    const wr = (5 + ph * 8.5) * baseScale;
    const g = ctx.createRadialGradient(wx, wy, 1, wx, wy, wr);
    const col = i % 2 === 0 ? exhaust.outerColor : exhaust.sparkColor;
    g.addColorStop(0, hexToRgba(exhaust.coreColor, (1 - ph) * (surge ? 0.58 : 0.34)));
    g.addColorStop(0.55, hexToRgba(col, (1 - ph) * (surge ? 0.38 : 0.2)));
    g.addColorStop(1, 'rgba(245,196,81,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(wx, wy, wr, 0, Math.PI * 2);
    ctx.fill();
  }

  const moteCount = surge ? 6 : 3;
  for (let i = 0; i < moteCount; i++) {
    const ph = (time * (surge ? 3.4 : 1.9) + i / moteCount) % 1;
    const spread =
      ((i % 2 === 0 ? -1 : 1) * (4 + ph * 14) + Math.sin(time * 6 + i * 3) * 3) * baseScale;
    const my = tailY * 0.8 + ph * trailSpan * 1.25;
    const alpha = Math.sin(ph * Math.PI) * (surge ? 0.92 : 0.65);
    ctx.save();
    ctx.translate(spread, my);
    ctx.rotate(Math.sin(time * 5 + i) * 0.6);
    ctx.fillStyle = hexToRgba(i % 2 === 0 ? exhaust.coreColor : exhaust.outerColor, alpha);
    ctx.beginPath();
    ctx.ellipse(0, 0, 1.8 * baseScale, 4.4 * baseScale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
};

/** 玄玉蜻蜓 — Swirling twin-nacelle rotor downdraft & tilt-vector slipstream. */
const drawRotorWashExhaust: ExhaustDrawFn = ({ ctx, p, surge, throttle }) => {
  const { spriteSize, baseScale, time, exhaust, hoverFactor01 = 0 } = p;
  const tailY = spriteSize * 0.26;
  const washLen = (14 + throttle * 20) * baseScale;

  // Hovering circular downwash mist underneath twin rotors
  if (hoverFactor01 > 0.15) {
    const r = spriteSize * (0.48 + hoverFactor01 * 0.22);
    const pulse = (time * 2.2) % 1;
    ctx.strokeStyle = hexToRgba(exhaust.outerColor, (1 - pulse) * hoverFactor01 * 0.65);
    ctx.lineWidth = 2.2 * baseScale;
    ctx.beginPath();
    ctx.arc(0, 0, r * (0.65 + pulse * 0.45), 0, Math.PI * 2);
    ctx.stroke();
  }

  // Twin tilted nacelle slipstream ribbons
  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    const nx = side * spriteSize * 0.26;
    for (let k = 0; k < 2; k++) {
      const ph = (time * (surge ? 5.2 : 3.0) + k * 0.5) % 1;
      const y0 = tailY + ph * washLen;
      const alpha = Math.sin(ph * Math.PI) * (surge ? 0.84 : 0.48);
      ctx.strokeStyle = hexToRgba(k === 0 ? exhaust.outerColor : exhaust.coreColor, alpha);
      ctx.lineWidth = (surge ? 2.6 : 1.7) * baseScale;
      ctx.beginPath();
      ctx.arc(nx, y0, (6 + ph * 7) * baseScale, Math.PI * 0.18, Math.PI * 0.82);
      ctx.stroke();
    }
  }
};

/** 磁浮飞梭 — Split-wing electromagnetic plasma jets & crackling drift arcs. */
const drawMaglevArcExhaust: ExhaustDrawFn = ({ ctx, p, surge, throttle }) => {
  const { spriteSize, baseScale, time, exhaust, mechanicStage = 0 } = p;
  const tailY = spriteSize * 0.36;
  const plumeLen = (15 + throttle * 28 + mechanicStage * 5) * baseScale;

  const stageColor =
    mechanicStage >= 3 ? '#C96BFF' : mechanicStage === 2 ? '#F5C451' : exhaust.outerColor;

  for (const side of [-1, 1]) {
    const nx = side * spriteSize * 0.16;
    const g = ctx.createLinearGradient(nx, tailY, nx, tailY + plumeLen);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(0.25, hexToRgba(exhaust.coreColor, 0.94));
    g.addColorStop(0.68, hexToRgba(stageColor, 0.8));
    g.addColorStop(1, 'rgba(56,232,245,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(nx - 2.8 * baseScale, tailY);
    ctx.lineTo(nx + 2.8 * baseScale, tailY);
    ctx.lineTo(nx, tailY + plumeLen);
    ctx.closePath();
    ctx.fill();
  }

  // Crackling rail lightning bridge between twin thrusters
  if (surge || mechanicStage > 0) {
    ctx.strokeStyle = hexToRgba(stageColor, 0.88);
    ctx.lineWidth = 1.6 * baseScale;
    const y1 = tailY + 5 * baseScale;
    const y2 = tailY + plumeLen * 0.55;
    ctx.beginPath();
    ctx.moveTo(-spriteSize * 0.16, y1);
    ctx.lineTo(Math.sin(time * 48) * 5 * baseScale, (y1 + y2) * 0.5);
    ctx.lineTo(spriteSize * 0.16, y2);
    ctx.stroke();
  }
};

/** 神机火龙 — Pressurized nozzle embers while charging; blazing twin-comet plume on Rocket Blast. */
const drawRocketPulseExhaust: ExhaustDrawFn = ({ ctx, p, surge, throttle }) => {
  const {
    spriteSize, baseScale, time, exhaust, mechanicActive,
    rocketCharging = false, rocketCharge01 = 0, rocketBlastTimer = 0, rocketBlastPower = 0,
  } = p;
  const tailY = spriteSize * 0.39;
  const blasting = rocketBlastTimer > 0;
  const pwr = Math.max(0.35, Math.min(1, rocketBlastPower));
  const pulse = 0.84 + 0.16 * Math.sin(time * (blasting ? 58 : 36));

  // While charging: compact pressurized ember jets so release detonation contrasts dramatically
  if (rocketCharging && !blasting) {
    const ch = Math.max(0, Math.min(1, rocketCharge01));
    const stubLen = (7 + ch * 11) * baseScale * pulse;
    for (const side of [-1, 1]) {
      const nx = side * spriteSize * 0.11;
      const g = ctx.createLinearGradient(nx, tailY, nx, tailY + stubLen);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.45, hexToRgba(ch >= 0.8 ? '#FFF099' : exhaust.coreColor, 0.92));
      g.addColorStop(1, 'rgba(255,70,24,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(nx - (2.8 + ch * 1.4) * baseScale, tailY);
      ctx.lineTo(nx + (2.8 + ch * 1.4) * baseScale, tailY);
      ctx.lineTo(nx, tailY + stubLen);
      ctx.closePath();
      ctx.fill();
    }
    return;
  }

  // Blasting or coasting: huge blazing twin-comet rocket plume when rocketBlastTimer > 0
  const blastScale = blasting ? 1.65 + pwr * 0.85 : mechanicActive ? 1.32 : 0.72;
  const plumeLen = (18 + throttle * 30) * baseScale * pulse * blastScale;
  const nozzleHalfW = (blasting ? 5.2 + pwr * 2.4 : 3.8) * baseScale;

  if (blasting) {
    // Central merged white-gold comet plasma wake
    const cg = ctx.createLinearGradient(0, tailY, 0, tailY + plumeLen * 1.15);
    cg.addColorStop(0, '#FFFFFF');
    cg.addColorStop(0.24, hexToRgba(pwr >= 0.8 ? '#FFF29C' : exhaust.coreColor, 0.96));
    cg.addColorStop(0.62, hexToRgba(exhaust.outerColor, 0.76));
    cg.addColorStop(1, 'rgba(255,72,28,0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.moveTo(-spriteSize * 0.22, tailY);
    ctx.lineTo(spriteSize * 0.22, tailY);
    ctx.lineTo(0, tailY + plumeLen * 1.15);
    ctx.closePath();
    ctx.fill();
  }

  for (const side of [-1, 1]) {
    const nx = side * spriteSize * 0.115;
    const g = ctx.createLinearGradient(nx, tailY, nx, tailY + plumeLen);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(0.24, hexToRgba(exhaust.coreColor, 0.98));
    g.addColorStop(0.62, hexToRgba(exhaust.outerColor, 0.9));
    g.addColorStop(1, 'rgba(255,90,38,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(nx - nozzleHalfW, tailY);
    ctx.lineTo(nx + nozzleHalfW, tailY);
    ctx.lineTo(nx, tailY + plumeLen);
    ctx.closePath();
    ctx.fill();
  }

  // Shock-rings & streaming fiery comet embers during blast/surge
  if (blasting || surge || mechanicActive) {
    const ringCount = blasting ? 4 : 2;
    for (let i = 0; i < ringCount; i++) {
      const ph = (time * (blasting ? 9.5 : 6.2) + i / ringCount) % 1;
      const ry = tailY + ph * plumeLen * 0.92;
      ctx.strokeStyle = hexToRgba(i % 2 === 0 ? '#FFF3A8' : exhaust.sparkColor, (1 - ph) * (blasting ? 0.94 : 0.78));
      ctx.lineWidth = (blasting ? 2.6 : 1.8) * baseScale;
      ctx.beginPath();
      ctx.ellipse(0, ry, (8 + ph * (blasting ? 15 : 8)) * baseScale, (2.6 + ph * 2.4) * baseScale, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (blasting) {
      for (let i = 0; i < 8; i++) {
        const ph = (time * 7.8 + i * 0.13) % 1;
        const ex = Math.sin(i * 5.7 + time * 18) * (7 + ph * 14) * baseScale;
        const ey = tailY + ph * plumeLen * 1.25;
        ctx.fillStyle = hexToRgba(i % 2 === 0 ? '#FFF3B0' : exhaust.outerColor, (1 - ph) * 0.95);
        ctx.beginPath();
        ctx.arc(ex, ey, (1.6 + (1 - ph) * 2.0) * baseScale, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
};

/** 墨家机关鹏 — Explosive golden wind-scrolls on active wing-flap; calm sleek trails when gliding. */
const drawClockworkWingExhaust: ExhaustDrawFn = ({ ctx, p, surge, throttle }) => {
  const {
    spriteSize, baseScale, time, exhaust,
    wingFlapPhase = 0, flapStrokeActive = false, kunpengActive = false,
  } = p;
  const tailY = spriteSize * 0.34;
  const strokeEnv = flapStrokeActive ? Math.sin(wingFlapPhase * Math.PI) : 0;
  const activeWing = flapStrokeActive || kunpengActive;
  const trailSpan = (activeWing ? 24 + throttle * 22 + strokeEnv * 18 : 16 + throttle * 8) * baseScale;

  ctx.lineCap = 'round';
  for (const side of [-1, 1]) {
    const wx = side * spriteSize * (activeWing ? 0.34 + strokeEnv * 0.16 : 0.44);
    const wy = spriteSize * (activeWing ? 0.04 + strokeEnv * 0.14 : 0.08);
    const col = kunpengActive ? '#FFE066' : activeWing ? exhaust.outerColor : '#E8D29B';
    const alpha = kunpengActive ? 0.9 : activeWing ? 0.55 + strokeEnv * 0.4 : 0.32;
    const g = ctx.createLinearGradient(wx, wy, side * spriteSize * 0.16, tailY + trailSpan);
    g.addColorStop(0, hexToRgba(col, alpha));
    g.addColorStop(1, hexToRgba(col, 0));
    ctx.strokeStyle = g;
    ctx.lineWidth = (kunpengActive ? 3.4 : activeWing ? 2.8 : 1.5) * baseScale;
    ctx.beginPath();
    ctx.moveTo(wx, wy);
    ctx.quadraticCurveTo(wx * (activeWing ? 0.68 : 0.9), wy + trailSpan * 0.55, side * spriteSize * (activeWing ? 0.14 : 0.36), tailY + trailSpan);
    ctx.stroke();
  }

  // Golden brass clockwork sparks propelled on active flap strokes & Kunpeng burst
  const count = kunpengActive ? 8 : activeWing || surge ? 6 : 2;
  for (let i = 0; i < count; i++) {
    const ph = (time * (activeWing ? 5.6 : 2.1) + i / count) % 1;
    const spread = (activeWing ? 10 + ph * 16 : 6 + ph * 6) * baseScale;
    const mx = Math.sin(time * 8 + i * 2.3) * spread;
    const my = tailY + ph * trailSpan * 1.15;
    const col = i % 2 === 0 ? exhaust.sparkColor : '#FFF0A8';
    ctx.fillStyle = hexToRgba(col, Math.sin(ph * Math.PI) * (activeWing ? 0.94 : 0.52));
    ctx.fillRect(mx - 1.7 * baseScale, my - 1.7 * baseScale, 3.4 * baseScale, 3.4 * baseScale);
  }
};

export const EXHAUST_RENDERERS: Record<ExhaustStyle, ExhaustDrawFn> = {
  ribbon_kite: drawRibbonKiteExhaust,
  radial_flame: drawRadialFlameExhaust,
  mach_diamond: drawMachDiamondExhaust,
  spirit_feather: drawSpiritFeatherExhaust,
  rotor_wash: drawRotorWashExhaust,
  maglev_arc: drawMaglevArcExhaust,
  rocket_pulse: drawRocketPulseExhaust,
  clockwork_wing: drawClockworkWingExhaust,
};

export function drawBespokeAircraftExhaust(ctx: CanvasRenderingContext2D, p: BespokeExhaustParams): void {
  const surge = p.boosting || p.diveSurging || p.powerDiving || Boolean(p.skillActive);
  const throttle =
    p.throttleOverride ?? (p.powerDiving ? 1.55 : p.boosting ? 1.32 : p.diveSurging ? 1.15 : 0.36);
  const renderer = EXHAUST_RENDERERS[p.exhaust.style] ?? EXHAUST_RENDERERS.ribbon_kite;

  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.rot);
  const usedSkinTrail =
    p.skin && !p.rocketCharging
      ? drawSkinTrailWake(ctx, p.skin, {
          spriteSize: p.spriteSize,
          baseScale: p.baseScale,
          time: p.time,
          bank: p.bank,
          throttle,
          surge,
        })
      : false;
  if (!usedSkinTrail) {
    renderer({ ctx, p, surge, throttle });
  }
  ctx.restore();
}
