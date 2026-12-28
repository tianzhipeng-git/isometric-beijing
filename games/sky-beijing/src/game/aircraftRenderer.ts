/**
 * High-craft Player Aircraft Renderer for Cloud Wings.
 * - Renders livery-baked 24-skin aircraft sprites with 2.5D directional banking,
 *   expressive climb/dive pitch kinematics, and altitude-reactive NW ground shadows.
 * - Renders bespoke flight-model animations:
 *   - `vtol` (`hasRotorBlur`): dynamic twin spinning coaxial rotors & hover downwash.
 *   - `drift_slingshot`: inward drift slip yaw (`visualSlipAngle`) & 3-stage sparks (cyan -> gold -> violet).
 *   - `pulse_ballistic`: twin-nozzle rocket pulse ignition flare & thermal flash.
 *   - `ornithopter` (`hasFlapWings`): articulated rhythmic wing-flap sweep & swoop-tension gleam.
 * - Delegates exhaust & active skill VFX to `src/art/aircraftExhaust.ts`.
 */

import {
  drawBespokeAircraftExhaust,
  resolveAircraftExhaust,
  type AircraftExhaustSpec,
  type ExhaustStyle,
} from '../art/aircraftExhaust';
import {
  drawBankingWingShading,
  drawBiplanePropBlur,
  drawCoaxialRotors,
  drawMaglevDriftSparks,
  drawMagneticSpeedShield,
  drawOrnithopterWingArcs,
  drawPitchAirflowCue,
  drawRocketPulseFlare,
} from '../art/aircraftVisualOverlays';
import { getAircraftShadowCanvas, getAircraftSprite as getPngAircraftSprite } from '../art/imageSprites';
import { BEIJING_PALETTE, hexToRgba } from '../art/palette';
import { drawSkinAuraOver, drawSkinAuraUnder, drawSkinOverdrive } from '../art/skinAuraRenderer';
import { drawCustomSkinRig, skinRigHandlesWingFlap } from '../art/skinRigRegistry';
import { resolveSkillMotif, type SkillVfxTheme } from '../art/skills/types';
import { resolveSkin } from '../data/skins';
import {
  AIRCRAFT_RANK_META,
  type ActiveSkillId,
  type AircraftId,
  type AircraftRank,
  type FlightModelId,
  type SkinId,
} from '../types';
import { getSkillSpec } from './skills/registry';

export { resolveAircraftExhaust, type AircraftExhaustSpec, type ExhaustStyle };

/**
 * Computes asymmetric world-space wingtip anchor offsets reflecting current bank roll
 * so wingtip contrail ribbons visibly tilt during turns.
 */
export function getBankedWingtipOffsets(
  heading: number,
  bankAngle: number,
  baseSpan = 4.6
): { lx: number; ly: number; rx: number; ry: number } {
  const b = Math.max(-1, Math.min(1, bankAngle));
  const fx = Math.cos(heading);
  const fy = Math.sin(heading);
  const nx = -fy;
  const ny = fx;

  const spanScale = 1 - Math.abs(b) * 0.28;
  const leftSpan = baseSpan * spanScale * (1 - b * 0.14);
  const rightSpan = baseSpan * spanScale * (1 + b * 0.14);
  const leadShift = b * 1.45;

  return {
    lx: nx * leftSpan + fx * leadShift,
    ly: ny * leftSpan + fy * leadShift,
    rx: -nx * rightSpan - fx * leadShift,
    ry: -ny * rightSpan - fy * leadShift,
  };
}

export interface EnhancedAircraftDrawOpts {
  aircraftId: AircraftId;
  skinId?: SkinId | null;
  flightModel?: FlightModelId;
  x: number;
  y: number;
  heading: number;
  /** Signed bank roll in [-1, 1] (-1 = hard left bank, +1 = hard right bank). */
  bank: number;
  /** Normalized altitude (0.04 ultra_low .. 1.35 stratosphere). */
  altitude01: number;
  /** Signed pitch in [-1, 1] (+ = climbing nose-up, - = diving nose-down). */
  pitchAngle?: number;
  /** Instantaneous altitude velocity (normAlt/sec) reinforcing climb/dive deformation. */
  altVelocity?: number;
  /** Legacy alias if caller passes targetAlt - altitude01. */
  pitchDelta?: number;
  /** 0..1 pulse emitted when crossing an altitude tier boundary. */
  altTransitionPulse?: number;
  /** Visual drift yaw slip angle in radians (e.g. maglev-dart power slide). */
  visualSlipAngle?: number;
  /** 0..1 mechanic charge gauge (drift charge, wing tension, pulse cadence, etc.). */
  mechanicCharge01?: number;
  /** Discrete mechanic stage 0..3 (e.g. 3-stage drift sparks). */
  mechanicStage?: number;
  /** True when bespoke mechanic burst is active (slingshot launch, perfect burn, swoop). */
  mechanicActive?: boolean;
  /** 0..1 rhythmic ornithopter wingbeat phase. */
  wingFlapPhase?: number;
  /** Cumulative rotor rotation in radians for VTOL twin coaxial rotors. */
  rotorSpinRad?: number;
  /** 0..1 hover blend for VTOL downwash ring. */
  hoverFactor01?: number;
  /** Positive speed-shield invulnerability (ZERO damage blinking). */
  speedShieldActive?: boolean;
  /** True during Maglev Dart Slingshot Launch. */
  slingshotActive?: boolean;
  /** True while Rocket Pulse is holding Space to build nozzle pressure. */
  rocketCharging?: boolean;
  /** 0..1 Rocket Pulse charge ratio (>= 0.80 full pressure ready). */
  rocketCharge01?: number;
  /** Remaining seconds of Rocket Pulse blast surge. */
  rocketBlastTimer?: number;
  /** 0..1 blast intensity of the current Rocket Blast. */
  rocketBlastPower?: number;
  /** True during an active single-stroke ornithopter wing-flap. */
  flapStrokeActive?: boolean;
  /** True during 3rd-flap Kunpeng golden gust burst. */
  kunpengActive?: boolean;
  time: number;
  boosting: boolean;
  airbraking?: boolean;
  diveSurging: boolean;
  powerDiving?: boolean;
  machFactor?: number;
  shields: number;
  rank: AircraftRank;
  activeSkill?: ActiveSkillId | null;
  skillProgress01?: number;
  magnetRadiusPx?: number;
  scale?: number;
  shadowAlphaMul?: number;
  fallbackDraw: () => void;
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function drawEnhancedAircraft(
  ctx: CanvasRenderingContext2D,
  opts: EnhancedAircraftDrawOpts
): void {
  const skin = resolveSkin(opts.aircraftId, opts.skinId);
  const img = getPngAircraftSprite(opts.aircraftId, skin.id);
  const shadowCanvas = getAircraftShadowCanvas(opts.aircraftId, skin.id);
  const exhaust = skin.exhaust;
  const skillSpec = opts.activeSkill ? getSkillSpec(opts.activeSkill) : null;

  const clampedAlt = Math.max(0, Math.min(1.4, opts.altitude01));
  const altNorm = clampedAlt / 1.35;
  const baseScale = (opts.scale ?? 1.16) * (0.91 + 0.36 * Math.pow(altNorm, 0.88));
  const slipAngle = opts.visualSlipAngle ?? 0;
  const rot = opts.heading + Math.PI * 0.5 + slipAngle;
  const spriteSize = 60 * baseScale;
  const rankMeta = AIRCRAFT_RANK_META[Math.max(0, Math.min(3, opts.rank - 1))];

  const bank = Math.max(-1, Math.min(1, opts.bank));
  const bankAbs = Math.abs(bank);
  const velPitch = (opts.altVelocity ?? 0) * 1.65;
  const pitchRaw =
    opts.pitchAngle !== undefined
      ? Math.abs(opts.pitchAngle) >= Math.abs(velPitch)
        ? opts.pitchAngle
        : velPitch
      : (opts.pitchDelta ?? 0) * 2.4;
  const pitch = Math.max(-1, Math.min(1, pitchRaw));
  const altPulse = Math.max(0, Math.min(1, opts.altTransitionPulse ?? 0));
  const powerDiving = Boolean(opts.powerDiving);
  const climbing01 = smoothstep01(0.04, 0.95, Math.max(0, pitch));
  const diving01 = powerDiving ? 1 : smoothstep01(0.04, 0.95, Math.max(0, -pitch));

  const mechanicCharge = Math.max(0, Math.min(1, opts.mechanicCharge01 ?? 0));
  const mechanicStage = opts.mechanicStage ?? 0;
  const mechanicActive = Boolean(opts.mechanicActive);
  const wingFlapPhase = opts.wingFlapPhase ?? 0;
  const hoverFactor = Math.max(0, Math.min(1, opts.hoverFactor01 ?? 0));
  const rocketCharging = Boolean(opts.rocketCharging);
  const rocketCharge01 = Math.max(0, Math.min(1, opts.rocketCharge01 ?? 0));
  const rocketBlastTimer = Math.max(0, opts.rocketBlastTimer ?? 0);
  const rocketBlastPower = Math.max(0, Math.min(1, opts.rocketBlastPower ?? 0));
  const flapStrokeActive = Boolean(opts.flapStrokeActive);
  const kunpengActive = Boolean(opts.kunpengActive);
  const skillProgress01 = Math.max(0, Math.min(1, opts.skillProgress01 ?? 0));
  const baseOverdrive =
    powerDiving || kunpengActive || rocketBlastTimer > 0 || opts.slingshotActive
      ? 0.92
      : opts.boosting || opts.diveSurging || mechanicActive
        ? 0.76
        : 0;
  const isLegendary = skin.rarity === 'legendary';
  const overdriveFactor = skillSpec ? (isLegendary ? 0.92 : 0.78) : baseOverdrive;
  const auraOverdrive = skillSpec ? (isLegendary ? 0.65 : 0.45) : baseOverdrive;
  const auraAlpha = skillSpec ? (isLegendary ? 0.72 : 0.55) : 1;
  const isEpicOrLegendary = skin.rarity === 'epic' || isLegendary;
  const skinSkillTheme: SkillVfxTheme | undefined = skin.vfx
    ? {
        color: skin.vfx.skillColor ?? skin.vfx.auraColor,
        accentColor: skin.vfx.skillAccentColor ?? skin.vfx.auraSecondaryColor,
        coreColor: skin.exhaust.coreColor ?? '#FFFFFF',
        burstColors: skin.vfx.burstColors,
        motif: resolveSkillMotif(skin.vfx.aura),
        isEpicOrLegendary,
      }
    : undefined;

  // 1. Under-craft auras: Rank Aura, Ultra-low ground-effect shimmer, Magnet tether
  if (opts.rank >= 2) {
    const auraR = (28 + opts.rank * 6) * baseScale;
    const pulse = 0.65 + 0.35 * Math.sin(opts.time * (3 + opts.rank));
    const g = ctx.createRadialGradient(opts.x, opts.y, auraR * 0.15, opts.x, opts.y, auraR);
    g.addColorStop(0, hexToRgba(rankMeta.auraColor, (0.11 + opts.rank * 0.045) * pulse));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(opts.x, opts.y, auraR, 0, Math.PI * 2);
    ctx.fill();
  }

  const groundEffect01 = smoothstep01(0.16, 0.04, clampedAlt);
  if (groundEffect01 > 0.01) {
    const r = 34 * baseScale;
    const g = ctx.createRadialGradient(opts.x, opts.y, r * 0.2, opts.x, opts.y, r);
    g.addColorStop(0, hexToRgba('#FFE4A0', 0.16 * groundEffect01));
    g.addColorStop(0.65, hexToRgba('#68E4CD', 0.14 * groundEffect01));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(opts.x, opts.y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  if (opts.magnetRadiusPx && opts.magnetRadiusPx > 24) {
    ctx.save();
    ctx.strokeStyle = hexToRgba('#F3C75E', 0.14 + 0.06 * Math.sin(opts.time * 4));
    ctx.lineWidth = 1.4;
    ctx.setLineDash([6, 10]);
    ctx.beginPath();
    ctx.arc(opts.x, opts.y, Math.min(180, opts.magnetRadiusPx), opts.time * 0.9, opts.time * 0.9 + Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 2. Altitude-tier crossing radial air-pierce ring + ascending air-climb rings
  if (altPulse > 0.02) {
    const ringR = (22 + (1 - altPulse) * 44) * baseScale;
    const ringCol = pitch < -0.1 || powerDiving ? '#5CEBFF' : '#FFE48A';
    ctx.save();
    ctx.strokeStyle = hexToRgba(ringCol, altPulse * 0.78);
    ctx.lineWidth = Math.max(1.5, 3.6 * altPulse);
    ctx.beginPath();
    ctx.arc(opts.x, opts.y, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  if (climbing01 > 0.05) {
    ctx.save();
    for (let k = 0; k < 2; k++) {
      const ph = (opts.time * 2.2 + k * 0.5) % 1;
      const r = (18 + ph * 38) * baseScale;
      ctx.strokeStyle = hexToRgba('#FFF0B8', (1 - ph) * climbing01 * 0.52);
      ctx.lineWidth = Math.max(1.2, (2.6 - ph * 1.4) * baseScale);
      ctx.beginPath();
      ctx.arc(opts.x, opts.y, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 4. Aircraft sprite + dynamic banking/pitch/mechanic kinematics + bespoke exhaust
  if (!img) {
    skillSpec?.drawUnder?.(ctx, opts.x, opts.y, baseScale, opts.time, skinSkillTheme, skillProgress01);
    opts.fallbackDraw();
  } else {
    const pixelScale = opts.scale ?? 1.16;
    const smoothDist = (10 + clampedAlt * 52) * pixelScale;
    const climbShadowPush = (climbing01 * 18 - diving01 * 18) * baseScale;
    const shDx = -0.6 * (smoothDist + climbShadowPush) + bank * 7.5 * baseScale;
    const shDy = -0.8 * (smoothDist + climbShadowPush) + Math.abs(bank) * 2.5 * baseScale;
    const shDynScale = Math.max(0.42, (0.98 - altNorm * 0.44) * (1 - climbing01 * 0.18 + diving01 * 0.16));
    const shDynAlpha = Math.max(0.08, (0.45 - altNorm * 0.34) * Math.max(0.35, 1 - climbing01 * 0.34 + diving01 * 0.28));

    // Ornithopter articulated single-stroke wing-flap flex + calm wide-winged glide
    const isFlapping = Boolean(skin.hasFlapWings || opts.flightModel === 'ornithopter');
    let flapScaleX = 1;
    let flapScaleY = 1;
    if (isFlapping && !skinRigHandlesWingFlap(skin.id)) {
      if (flapStrokeActive || wingFlapPhase > 0.001) {
        const p = Math.max(0, Math.min(1, wingFlapPhase));
        const amp = kunpengActive ? 1.25 : 1.0;
        const tuck = p < 0.34 ? -Math.sin((p / 0.34) * Math.PI) * 0.28 * amp : 0;
        const spread = p > 0.24 ? Math.sin(((p - 0.24) / 0.76) * Math.PI) * 0.28 * amp : 0;
        const deltaX = tuck + spread;
        flapScaleX = 1.08 + deltaX;
        flapScaleY = 0.98 - deltaX * 0.36;
      } else {
        const glideBreath = Math.sin(opts.time * 2.2) * 0.018;
        flapScaleX = 1.08 + glideBreath;
        flapScaleY = 0.98 - glideBreath * 0.4;
      }
    }

    const liftZoom = 1 + climbing01 * 0.11 - diving01 * 0.08;
    const rollScaleX = (1 - bankAbs * 0.25) * liftZoom * flapScaleX;
    const pitchScaleY = (powerDiving ? 0.78 : 1 + climbing01 * 0.24 - diving01 * 0.2) * liftZoom * flapScaleY;
    const skewY = bank * 0.14;
    const skewX = -bank * 0.07;

    const barrelSpin = skillSpec?.barrelSpinVisual ? Math.cos(opts.time * 24) : 1;
    const effectiveScaleX =
      rollScaleX * (skillSpec?.barrelSpinVisual ? Math.max(0.26, Math.abs(barrelSpin)) : 1);

    // 4a. Dynamic banked & altitude-reactive NW ground shadow
    if (shadowCanvas) {
      ctx.save();
      ctx.translate(opts.x + shDx, opts.y + shDy);
      ctx.rotate(rot);
      ctx.transform(effectiveScaleX * shDynScale, skewY * shDynScale, skewX * shDynScale, pitchScaleY * shDynScale, 0, 0);
      ctx.globalAlpha = shDynAlpha * (opts.shadowAlphaMul ?? 1) * (skillSpec?.phaseAlphaVisual ? 0.4 : 1);
      ctx.drawImage(shadowCanvas, -spriteSize * 0.5, -spriteSize * 0.5, spriteSize, spriteSize);
      ctx.restore();
    }

    // 4b. Skin under-aura (attenuated during skills), Legendary Overdrive, then Active Skill Under-Craft layer
    if (skin.vfx) {
      ctx.save();
      ctx.translate(opts.x, opts.y);
      ctx.rotate(rot);
      ctx.globalAlpha = auraAlpha;
      drawSkinAuraUnder(ctx, skin, opts.time, spriteSize * 0.56, auraOverdrive);
      ctx.globalAlpha = skillSpec ? (isLegendary ? 0.85 : 0.7) : 1;
      drawSkinOverdrive(ctx, skin, opts.time, spriteSize * 0.56, overdriveFactor);
      ctx.restore();
    }
    skillSpec?.drawUnder?.(ctx, opts.x, opts.y, baseScale, opts.time, skinSkillTheme, skillProgress01);
    drawBespokeAircraftExhaust(ctx, {
      x: opts.x,
      y: opts.y,
      rot,
      baseScale,
      spriteSize,
      bank,
      pitch,
      time: opts.time,
      boosting: opts.boosting,
      diveSurging: opts.diveSurging,
      powerDiving,
      machFactor: opts.machFactor ?? 0,
      skillActive: Boolean(skillSpec),
      throttleOverride: skillSpec?.exhaustThrottle ?? (opts.airbraking ? 0.08 : undefined),
      fiery: skillSpec?.exhaustFiery,
      forceSupersonic: skillSpec?.isMachVisual,
      mechanicCharge01: mechanicCharge,
      mechanicStage,
      mechanicActive,
      wingFlapPhase,
      hoverFactor01: hoverFactor,
      rocketCharging,
      rocketCharge01,
      rocketBlastTimer,
      rocketBlastPower,
      flapStrokeActive,
      kunpengActive,
      exhaust,
      skin,
    });

    // 4c. Main livery-baked aircraft sprite with banking, pitch & wing-flap kinematics
    ctx.save();
    ctx.translate(opts.x, opts.y);
    ctx.rotate(rot + (skillSpec?.barrelSpinVisual ? Math.sin(opts.time * 22) * 0.16 : 0));
    ctx.transform(effectiveScaleX, skewY, skewX, pitchScaleY, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (skillSpec?.phaseAlphaVisual) {
      ctx.globalAlpha = 0.78 + 0.16 * Math.sin(opts.time * 16);
    }
    const drewLayeredRig = drawCustomSkinRig(ctx, skin.id, spriteSize, {
      time: opts.time,
      overdrive: overdriveFactor,
      bank,
      strokeProgress: flapStrokeActive || wingFlapPhase > 0.001 ? wingFlapPhase : 0,
    });
    if (!drewLayeredRig) {
      ctx.drawImage(img, -spriteSize * 0.5, -spriteSize * 0.5, spriteSize, spriteSize);
    }

    if (bankAbs > 0.06) drawBankingWingShading(ctx, spriteSize, bank, bankAbs);
    if (skin.hasPropBlur) drawBiplanePropBlur(ctx, spriteSize, opts.time, opts.boosting);
    if (skin.hasRotorBlur || opts.flightModel === 'vtol') {
      drawCoaxialRotors(ctx, spriteSize, opts.rotorSpinRad ?? opts.time * 26, opts.boosting, skin.accentColor);
    }
    if (isFlapping) {
      drawOrnithopterWingArcs(ctx, spriteSize, wingFlapPhase, flapStrokeActive, kunpengActive, skin.accentColor, opts.time);
    }
    if (opts.flightModel === 'drift_slingshot' && (mechanicStage > 0 || mechanicCharge > 0.06 || mechanicActive)) {
      drawMaglevDriftSparks(ctx, spriteSize, mechanicStage, mechanicCharge, mechanicActive, slipAngle, opts.time);
    }
    if (opts.flightModel === 'pulse_ballistic' && (rocketCharging || rocketBlastTimer > 0)) {
      drawRocketPulseFlare(
        ctx, spriteSize, rocketCharging, rocketCharge01, rocketBlastTimer, rocketBlastPower,
        exhaust.coreColor, exhaust.outerColor, opts.time,
        skin.vfx?.skillAccentColor ?? skin.accentColor,
        skin.id === 'rocket-pulse-apex'
      );
    }
    if (opts.speedShieldActive || opts.slingshotActive) {
      drawMagneticSpeedShield(ctx, spriteSize, mechanicStage, opts.flightModel === 'drift_slingshot', opts.time);
    }
    if (climbing01 > 0.04 || diving01 > 0.04) {
      drawPitchAirflowCue(ctx, spriteSize, climbing01, diving01, powerDiving, opts.time);
    }

    ctx.restore();
  }

  // 5. Skin Over-Craft Orbitals (attenuated during skills) & Active Skill Over-Craft Hero Effects
  if (skin.vfx) {
    ctx.save();
    ctx.translate(opts.x, opts.y);
    ctx.rotate(rot);
    ctx.globalAlpha = auraAlpha;
    drawSkinAuraOver(ctx, skin, opts.time, spriteSize * 0.56, auraOverdrive);
    ctx.restore();
  }
  skillSpec?.drawOver?.(ctx, opts.x, opts.y, rot, baseScale, opts.time, skinSkillTheme, skillProgress01);

  // 6. Orbiting Jade Shield Orbs
  if (opts.shields > 0) {
    const orbitR = 30 * baseScale;
    ctx.save();
    ctx.strokeStyle = hexToRgba(BEIJING_PALETTE.jadeWaterLight, 0.42);
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(opts.x, opts.y, orbitR, opts.time * 2.2, opts.time * 2.2 + Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    const orbCount = Math.min(4, opts.shields);
    for (let i = 0; i < orbCount; i++) {
      const a = opts.time * 3.4 + (Math.PI * 2 * i) / orbCount;
      const ox = opts.x + Math.cos(a) * orbitR;
      const oy = opts.y + Math.sin(a) * orbitR;
      const g = ctx.createRadialGradient(ox, oy, 1, ox, oy, 9 * baseScale);
      g.addColorStop(0, '#FFFFFF');
      g.addColorStop(0.45, BEIJING_PALETTE.jadeWaterLight);
      g.addColorStop(1, 'rgba(24,196,168,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(ox, oy, 9 * baseScale, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}
