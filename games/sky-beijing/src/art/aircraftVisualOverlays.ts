/**
 * Bespoke per-aircraft visual overlays drawn in aircraft-local space:
 * banking wing shading, biplane nose prop blur, VTOL twin coaxial rotors,
 * Maglev 3-stage drift sparks, Rocket pulse ignition flare, Ornithopter wingbeat arcs,
 * and climb/dive airflow slipstreams.
 */

import { hexToRgba } from './palette';

export function drawBankingWingShading(
  ctx: CanvasRenderingContext2D,
  spriteSize: number,
  bank: number,
  bankAbs: number
): void {
  const half = spriteSize * 0.48;
  const dipSide = bank > 0 ? 1 : -1;
  ctx.save();
  const shGrad = ctx.createLinearGradient(0, 0, dipSide * half, 0);
  shGrad.addColorStop(0, 'rgba(12, 16, 28, 0)');
  shGrad.addColorStop(0.65, `rgba(12, 16, 28, ${(bankAbs * 0.24).toFixed(3)})`);
  shGrad.addColorStop(1, 'rgba(12, 16, 28, 0)');
  ctx.fillStyle = shGrad;
  ctx.beginPath();
  ctx.ellipse(dipSide * half * 0.42, 0, half * 0.48, half * 0.62, 0, 0, Math.PI * 2);
  ctx.fill();

  const hiGrad = ctx.createLinearGradient(0, 0, -dipSide * half, 0);
  hiGrad.addColorStop(0, 'rgba(255, 248, 224, 0)');
  hiGrad.addColorStop(0.6, `rgba(255, 248, 224, ${(bankAbs * 0.2).toFixed(3)})`);
  hiGrad.addColorStop(1, 'rgba(255, 248, 224, 0)');
  ctx.fillStyle = hiGrad;
  ctx.beginPath();
  ctx.ellipse(-dipSide * half * 0.42, -half * 0.05, half * 0.44, half * 0.54, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function drawBiplanePropBlur(
  ctx: CanvasRenderingContext2D,
  spriteSize: number,
  time: number,
  boosting: boolean
): void {
  const noseY = -spriteSize * 0.37;
  const span = spriteSize * 0.16;
  const flicker = 0.32 + 0.18 * Math.sin(time * (boosting ? 68 : 42));
  ctx.save();
  ctx.strokeStyle = hexToRgba('#FFF4D6', flicker);
  ctx.lineWidth = boosting ? 2.6 : 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-span, noseY);
  ctx.lineTo(span, noseY);
  ctx.stroke();
  ctx.restore();
}

/** Dynamic twin spinning coaxial rotors for `dragonfly-heli` (`hasRotorBlur`). */
export function drawCoaxialRotors(
  ctx: CanvasRenderingContext2D,
  spriteSize: number,
  spinRad: number,
  boosting: boolean,
  accentColor: string
): void {
  const rotorR = spriteSize * 0.25;
  const nacelleX = spriteSize * 0.27;
  const nacelleY = -spriteSize * 0.06;

  ctx.save();
  for (const side of [-1, 1]) {
    const cx = side * nacelleX;
    const cy = nacelleY;

    const disc = ctx.createRadialGradient(cx, cy, rotorR * 0.15, cx, cy, rotorR);
    disc.addColorStop(0, hexToRgba(accentColor, 0.28));
    disc.addColorStop(0.7, hexToRgba('#E6FFF9', boosting ? 0.22 : 0.14));
    disc.addColorStop(1, hexToRgba(accentColor, 0));
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, rotorR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = hexToRgba(accentColor, boosting ? 0.62 : 0.36);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(cx, cy, rotorR * 0.96, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.translate(cx, cy);
    for (let layer = 0; layer < 2; layer++) {
      const a = spinRad * side * (layer === 0 ? 1 : -1.35) + layer * 0.7;
      ctx.strokeStyle = hexToRgba(layer === 0 ? '#FFFFFF' : accentColor, layer === 0 ? 0.68 : 0.48);
      ctx.lineWidth = layer === 0 ? 2.0 : 1.4;
      ctx.lineCap = 'round';
      for (let b = 0; b < 2; b++) {
        const ba = a + b * Math.PI * 0.5;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ba) * -rotorR * 0.92, Math.sin(ba) * -rotorR * 0.92);
        ctx.lineTo(Math.cos(ba) * rotorR * 0.92, Math.sin(ba) * rotorR * 0.92);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#FFF8DC';
    ctx.beginPath();
    ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/** 3-stage drift sparks (cyan -> gold -> violet) & magnetic rail-lock arcs for `maglev-dart`. */
export function drawMaglevDriftSparks(
  ctx: CanvasRenderingContext2D,
  spriteSize: number,
  stage: number,
  charge01: number,
  active: boolean,
  slipAngle: number,
  time: number
): void {
  const stageColor = stage >= 3 ? '#C96BFF' : stage === 2 ? '#F5C451' : '#38E8F5';
  const intensity = Math.max(charge01, active ? 0.9 : 0);
  if (intensity <= 0.04) return;

  ctx.save();
  const sparkCount = stage >= 3 ? 6 : stage === 2 ? 4 : 3;
  const dragSign = slipAngle >= 0 ? -1 : 1;

  for (const side of [-1, 1]) {
    const wx = side * spriteSize * 0.36;
    const wy = spriteSize * 0.24;

    const r = (6 + stage * 3.5 + intensity * 4) * (spriteSize / 60);
    const g = ctx.createRadialGradient(wx, wy, 1, wx, wy, r);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(0.45, hexToRgba(stageColor, 0.85 * intensity));
    g.addColorStop(1, 'rgba(56,232,245,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(wx, wy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = hexToRgba(stageColor, 0.9);
    ctx.lineWidth = 1.6;
    for (let i = 0; i < sparkCount; i++) {
      const ph = (time * (7.5 + stage * 2) + i / sparkCount + (side > 0 ? 0.35 : 0)) % 1;
      const sx = wx + dragSign * ph * spriteSize * 0.26 + Math.sin(time * 24 + i * 3) * 3;
      const sy = wy + ph * spriteSize * 0.42;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + dragSign * 4, sy + 6);
      ctx.stroke();
    }
  }

  if (active) {
    ctx.strokeStyle = hexToRgba(stageColor, 0.72);
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(0, -spriteSize * 0.56);
    ctx.lineTo(0, -spriteSize * 0.24);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Solid luminous electromagnetic bow-wave shield & streamlined speed aura.
 * Shown during Maglev Slingshot Launch or positive speed-shield invulnerability
 * (ZERO flickering or sprite hiding).
 */
export function drawMagneticSpeedShield(
  ctx: CanvasRenderingContext2D,
  spriteSize: number,
  stage: number,
  isDriftModel: boolean,
  time: number
): void {
  const primary = isDriftModel
    ? (stage >= 3 ? '#C96BFF' : stage === 2 ? '#F5C451' : '#38E8F5')
    : '#FFE066';
  const bright = isDriftModel
    ? (stage >= 3 ? '#F2D2FF' : stage === 2 ? '#FFF4C4' : '#CCF9FF')
    : '#FFF8D6';
  const breathe = 0.9 + 0.1 * Math.sin(time * 9);
  const half = spriteSize * 0.5;

  ctx.save();
  // 1. Steady streamlined electromagnetic aura envelope around fuselage
  const aura = ctx.createRadialGradient(0, -half * 0.1, half * 0.22, 0, 0, half * 1.38);
  aura.addColorStop(0, hexToRgba(bright, 0.14 * breathe));
  aura.addColorStop(0.58, hexToRgba(primary, 0.28 * breathe));
  aura.addColorStop(0.86, hexToRgba(primary, 0.12 * breathe));
  aura.addColorStop(1, 'rgba(56,232,245,0)');
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.ellipse(0, -half * 0.04, half * 1.18, half * 1.42, 0, 0, Math.PI * 2);
  ctx.fill();

  // 2. Crisp aerodynamic bow-wave shield parabola ahead of the nose
  ctx.lineCap = 'round';
  ctx.strokeStyle = hexToRgba(primary, 0.55 * breathe);
  ctx.lineWidth = Math.max(4.5, spriteSize * 0.095);
  ctx.beginPath();
  ctx.moveTo(-half * 1.04, half * 0.42);
  ctx.quadraticCurveTo(-half * 0.88, -half * 0.96, 0, -half * 1.24);
  ctx.quadraticCurveTo(half * 0.88, -half * 0.96, half * 1.04, half * 0.42);
  ctx.stroke();

  ctx.strokeStyle = hexToRgba(bright, 0.94);
  ctx.lineWidth = Math.max(2.0, spriteSize * 0.042);
  ctx.beginPath();
  ctx.moveTo(-half * 0.98, half * 0.34);
  ctx.quadraticCurveTo(-half * 0.82, -half * 0.92, 0, -half * 1.2);
  ctx.quadraticCurveTo(half * 0.82, -half * 0.92, half * 0.98, half * 0.34);
  ctx.stroke();

  // 3. Streamlined magnetic slipstream rails flowing continuously past the wings
  for (const side of [-1, 1]) {
    const rx = side * half * 0.94;
    const ph = (time * 4.5 + (side > 0 ? 0.5 : 0)) % 1;
    const g = ctx.createLinearGradient(rx, -half * 0.5, rx, half * 1.15);
    g.addColorStop(0, hexToRgba(bright, 0));
    g.addColorStop(0.28, hexToRgba(bright, 0.88));
    g.addColorStop(0.7, hexToRgba(primary, 0.62));
    g.addColorStop(1, hexToRgba(primary, 0));
    ctx.strokeStyle = g;
    ctx.lineWidth = Math.max(1.8, spriteSize * 0.036);
    ctx.beginPath();
    ctx.moveTo(rx * 0.82, -half * 0.52);
    ctx.quadraticCurveTo(rx * 1.08, half * 0.18, rx * 0.9, half * 1.08);
    ctx.stroke();

    // Flowing speed node along rail
    const ny = -half * 0.4 + ph * half * 1.3;
    ctx.fillStyle = hexToRgba('#FFFFFF', Math.sin(ph * Math.PI) * 0.92);
    ctx.beginPath();
    ctx.arc(rx * 0.98, ny, Math.max(2.0, spriteSize * 0.036), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Aerodynamic Twin-Nozzle Charge-Pressurize chevrons & Supersonic Blast Mach-V bow
 * for `rocket-pulse` (adapts to skin palette; bespoke holographic stealth lock for `rocket-pulse-apex`).
 */
export function drawRocketPulseFlare(
  ctx: CanvasRenderingContext2D,
  spriteSize: number,
  rocketCharging: boolean,
  rocketCharge01: number,
  rocketBlastTimer: number,
  rocketBlastPower: number,
  coreColor: string,
  outerColor: string,
  time: number,
  accentColor?: string,
  isStealthApex = false
): void {
  const half = spriteSize * 0.5;
  const tailY = spriteSize * 0.39;
  const charge = Math.max(0, Math.min(1, rocketCharge01));
  const blasting = rocketBlastTimer > 0;
  const fullReady = rocketCharging && charge >= 0.8;
  const primary = isStealthApex ? '#38BDF8' : outerColor;
  const accent = isStealthApex ? '#F5C451' : (accentColor ?? '#FFE27A');
  const hotCore = isStealthApex ? '#F0F9FF' : coreColor;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'miter';

  // A. Charge-Pressurize: swept aerodynamic intake chevrons + twin nozzle compression cores
  if (rocketCharging) {
    const pulse = 0.88 + 0.12 * Math.sin(time * (fullReady ? 32 : 18));
    const nozzleX = spriteSize * (isStealthApex ? 0.072 : 0.11);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // 1. Converging aerodynamic compression chevrons sweeping into the twin nozzles
    const chevCount = fullReady ? 3 : 2;
    for (let i = 0; i < chevCount; i++) {
      const ph = (time * (2.6 + charge * 2.2) + i / chevCount) % 1;
      const inv = 1 - ph;
      const span = spriteSize * (0.24 + inv * 0.34);
      const yApex = tailY + spriteSize * (0.04 + inv * 0.28);
      const yWing = yApex - spriteSize * (0.14 + inv * 0.12);
      const alpha = Math.sin(ph * Math.PI) * (0.45 + charge * 0.5);
      ctx.strokeStyle = hexToRgba(i === 0 ? accent : primary, alpha);
      ctx.lineWidth = Math.max(1.4, spriteSize * (0.022 + charge * 0.014));
      ctx.beginPath();
      ctx.moveTo(-span, yWing);
      ctx.lineTo(0, yApex);
      ctx.lineTo(span, yWing);
      ctx.stroke();
    }

    // 2. Twin streamlined intake/plasma charge streaks converging toward rear nozzles
    for (const side of [-1, 1] as const) {
      const sx = side * spriteSize * (0.42 - charge * 0.14);
      const nx = side * nozzleX;
      ctx.strokeStyle = hexToRgba(fullReady ? hotCore : primary, 0.45 + charge * 0.45);
      ctx.lineWidth = Math.max(1.3, spriteSize * 0.02);
      ctx.beginPath();
      ctx.moveTo(sx, spriteSize * 0.14);
      ctx.lineTo(nx, tailY);
      ctx.stroke();

      // Twin incandescent nozzle compression cores (tight, crisp, never bloated)
      const coreR = spriteSize * (0.065 + charge * 0.085) * pulse;
      const cg = ctx.createRadialGradient(nx, tailY, 0.5, nx, tailY, coreR);
      cg.addColorStop(0, '#FFFFFF');
      cg.addColorStop(0.42, hexToRgba(fullReady ? accent : hotCore, 0.92));
      cg.addColorStop(1, hexToRgba(primary, 0));
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(nx, tailY, coreR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Bespoke stealth holographic target-lock chevrons flanking the diamond nose
    if (isStealthApex) {
      const lockSpread = spriteSize * (0.44 - charge * 0.16);
      const lockY = -spriteSize * 0.24;
      const bLen = spriteSize * 0.095;
      ctx.strokeStyle = hexToRgba(fullReady ? accent : '#7DD3FC', 0.55 + charge * 0.42);
      ctx.lineWidth = Math.max(1.3, spriteSize * 0.022);
      for (const side of [-1, 1] as const) {
        const bx = side * lockSpread;
        ctx.beginPath();
        ctx.moveTo(bx - side * bLen * 0.6, lockY - bLen);
        ctx.lineTo(bx, lockY);
        ctx.lineTo(bx - side * bLen * 0.6, lockY + bLen);
        ctx.stroke();
      }
    }

    // 4. Full-pressure readiness: razor-sharp forward Mach-V ignition chevron ahead of nose
    if (fullReady) {
      const readyW = half * (0.96 + 0.08 * Math.sin(time * 28));
      const readyY = -half * 1.06;
      ctx.strokeStyle = hexToRgba(accent, 0.85 * pulse);
      ctx.lineWidth = Math.max(1.8, spriteSize * 0.032);
      ctx.beginPath();
      ctx.moveTo(-readyW, half * 0.22);
      ctx.lineTo(0, readyY);
      ctx.lineTo(readyW, half * 0.22);
      ctx.stroke();
    }
    ctx.restore();
  }

  // B. Rocket Blast release: razor-sharp swept V-chevron Mach shockwave bow + twin thrust flash
  if (blasting) {
    const pwr = Math.max(0.35, Math.min(1, rocketBlastPower));
    const pulse = 0.9 + 0.1 * Math.sin(time * 54);
    const fullBlast = pwr >= 0.8;
    const wingX = half * (1.18 + pwr * 0.42);
    const noseY = -half * (1.14 + pwr * 0.34);
    const sweepY = half * 0.52;

    // Outer swept Mach shockwave chevron (dark ink backing + vivid cyan/gold, never blinding white)
    ctx.save();
    ctx.strokeStyle = hexToRgba('#041024', 0.52 * pwr);
    ctx.lineWidth = Math.max(5.2, spriteSize * (0.088 + pwr * 0.03));
    ctx.beginPath();
    ctx.moveTo(-wingX, sweepY);
    ctx.lineTo(-wingX * 0.44, -half * 0.26);
    ctx.lineTo(0, noseY);
    ctx.lineTo(wingX * 0.44, -half * 0.26);
    ctx.lineTo(wingX, sweepY);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(primary, (0.72 + pwr * 0.24) * pulse);
    ctx.lineWidth = Math.max(3.2, spriteSize * (0.056 + pwr * 0.022));
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(fullBlast ? hotCore : accent, 0.9);
    ctx.lineWidth = Math.max(1.4, spriteSize * 0.024);
    ctx.beginPath();
    ctx.moveTo(-wingX * 0.88, sweepY * 0.86);
    ctx.lineTo(0, noseY * 0.97);
    ctx.lineTo(wingX * 0.88, sweepY * 0.86);
    ctx.stroke();

    ctx.strokeStyle = hexToRgba(accent, 0.65 * pwr);
    ctx.lineWidth = Math.max(1.1, spriteSize * 0.018);
    ctx.beginPath();
    ctx.moveTo(-wingX * 1.08, sweepY * 1.12);
    ctx.lineTo(0, noseY * 0.76);
    ctx.lineTo(wingX * 1.08, sweepY * 1.12);
    ctx.stroke();

    // Twin focused nozzle ignition lances
    const nozzleX = spriteSize * (isStealthApex ? 0.072 : 0.11);
    for (const side of [-1, 1] as const) {
      const nx = side * nozzleX;
      const flareR = spriteSize * (0.14 + pwr * 0.09) * pulse;
      const fg = ctx.createRadialGradient(nx, tailY, 1, nx, tailY, flareR);
      fg.addColorStop(0, '#FFFFFF');
      fg.addColorStop(0.45, hexToRgba(primary, 0.8));
      fg.addColorStop(1, hexToRgba(primary, 0));
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(nx, tailY, flareR, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.restore();
}

/**
 * Articulated ornithopter wing-flap golden crescent wind-gust waves & calm wide-wing glide sheen.
 */
export function drawOrnithopterWingArcs(
  ctx: CanvasRenderingContext2D,
  spriteSize: number,
  wingFlapPhase: number,
  flapStrokeActive: boolean,
  kunpengActive: boolean,
  accentColor: string,
  time: number
): void {
  const half = spriteSize * 0.5;
  ctx.save();
  ctx.lineCap = 'round';

  // Active flap stroke: dramatic expanding golden crescent wind-gust wave behind the bird
  if (flapStrokeActive || wingFlapPhase > 0.01) {
    const p = Math.max(0, Math.min(1, wingFlapPhase));
    const fade = Math.sin(p * Math.PI);
    const span = half * (0.95 + p * (kunpengActive ? 1.55 : 1.25));
    const gustY = half * (0.18 + p * (kunpengActive ? 1.55 : 1.28));
    const archDip = half * (0.36 + p * 0.34);

    // Outer luminous golden-amber crescent gust wave
    ctx.strokeStyle = hexToRgba(kunpengActive ? '#24D8B8' : '#F5C451', fade * 0.72);
    ctx.lineWidth = Math.max(4.5, spriteSize * (0.11 - p * 0.04));
    ctx.beginPath();
    ctx.moveTo(-span, gustY - archDip * 0.45);
    ctx.quadraticCurveTo(0, gustY + archDip, span, gustY - archDip * 0.45);
    ctx.stroke();

    // Crisp incandescent golden inner crescent edge
    ctx.strokeStyle = hexToRgba('#FFF6C2', fade * 0.96);
    ctx.lineWidth = Math.max(2.0, spriteSize * (0.048 - p * 0.018));
    ctx.beginPath();
    ctx.moveTo(-span * 0.92, gustY - archDip * 0.48);
    ctx.quadraticCurveTo(0, gustY + archDip * 0.86, span * 0.92, gustY - archDip * 0.48);
    ctx.stroke();

    // Twin wingtip vortex curls sweeping behind each articulated wing
    for (const side of [-1, 1]) {
      const tipX = side * half * (0.72 + Math.sin(p * Math.PI) * 0.48);
      ctx.strokeStyle = hexToRgba(kunpengActive ? '#FFE885' : accentColor, fade * 0.85);
      ctx.lineWidth = Math.max(1.8, spriteSize * 0.036);
      ctx.beginPath();
      ctx.moveTo(tipX, -half * 0.05);
      ctx.quadraticCurveTo(tipX + side * half * 0.24, gustY * 0.65, tipX * 0.84, gustY + half * 0.42);
      ctx.stroke();
    }
  }

  // Kunpeng 3rd-flap burst: secondary golden-jade gale crescent aura
  if (kunpengActive) {
    const wavePh = (time * 3.8) % 1;
    const waveAlpha = Math.sin(wavePh * Math.PI) * 0.82;
    const kSpan = half * (1.25 + wavePh * 1.15);
    const ky = half * (0.1 + wavePh * 1.35);
    ctx.strokeStyle = hexToRgba('#FFE066', waveAlpha);
    ctx.lineWidth = Math.max(2.6, spriteSize * 0.058 * (1 - wavePh * 0.45));
    ctx.beginPath();
    ctx.moveTo(-kSpan, ky - half * 0.24);
    ctx.quadraticCurveTo(0, ky + half * 0.56, kSpan, ky - half * 0.24);
    ctx.stroke();
  }

  // Calm wide-winged gliding posture: subtle serene leading-edge airflow sheen
  if (!flapStrokeActive && !kunpengActive) {
    const calm = 0.22 + 0.06 * Math.sin(time * 3.2);
    ctx.strokeStyle = hexToRgba('#FFE8A6', calm);
    ctx.lineWidth = 1.6;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * half * 0.36, -half * 0.2);
      ctx.quadraticCurveTo(side * half * 0.82, -half * 0.04, side * half * 1.06, half * 0.26);
      ctx.stroke();
    }
  }
  ctx.restore();
}

export function drawPitchAirflowCue(
  ctx: CanvasRenderingContext2D,
  spriteSize: number,
  climb01: number,
  dive01: number,
  powerDiving: boolean,
  time: number
): void {
  ctx.save();
  ctx.lineCap = 'round';
  if (dive01 > 0.04) {
    const col = powerDiving ? '#7BF5FF' : '#C6F7FF';
    const slipLen = spriteSize * (0.44 + dive01 * 0.46);
    ctx.strokeStyle = hexToRgba(col, dive01 * 0.88);
    ctx.lineWidth = 1.4 + dive01 * 1.6;
    for (const side of [-1, 1]) {
      for (let lane = 0; lane < 2; lane++) {
        const wx = side * spriteSize * (0.31 + lane * 0.13);
        const phase = ((time * (9 + lane * 3) + (side > 0 ? 0.45 : 0) + lane * 0.3) % 1) * 12;
        ctx.beginPath();
        ctx.moveTo(wx, -spriteSize * 0.24 + phase);
        ctx.lineTo(wx * 1.07, -spriteSize * 0.24 + slipLen + phase);
        ctx.stroke();
      }
    }
    const haloR = spriteSize * (0.28 + dive01 * 0.14);
    const ng = ctx.createRadialGradient(0, -spriteSize * 0.36, 2, 0, -spriteSize * 0.36, haloR);
    ng.addColorStop(0, hexToRgba('#FFFFFF', 0.52 * dive01));
    ng.addColorStop(0.55, hexToRgba('#5CEBFF', 0.32 * dive01));
    ng.addColorStop(1, 'rgba(92,235,255,0)');
    ctx.fillStyle = ng;
    ctx.beginPath();
    ctx.arc(0, -spriteSize * 0.36, haloR, 0, Math.PI * 2);
    ctx.fill();
  } else if (climb01 > 0.04) {
    const gleam = ctx.createRadialGradient(0, -spriteSize * 0.14, 2, 0, -spriteSize * 0.1, spriteSize * 0.46);
    gleam.addColorStop(0, hexToRgba('#FFFBE0', 0.38 * climb01));
    gleam.addColorStop(0.55, hexToRgba('#FFE08A', 0.18 * climb01));
    gleam.addColorStop(1, 'rgba(255,224,138,0)');
    ctx.fillStyle = gleam;
    ctx.beginPath();
    ctx.arc(0, -spriteSize * 0.1, spriteSize * 0.46, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = hexToRgba('#FFF4C4', climb01 * 0.82);
    ctx.lineWidth = 1.4 + climb01 * 1.3;
    ctx.beginPath();
    ctx.arc(0, spriteSize * 0.04, spriteSize * 0.44, -Math.PI * 0.84, -Math.PI * 0.16);
    ctx.stroke();
    for (const side of [-1, 1]) {
      const wx = side * spriteSize * 0.42;
      const sway = Math.sin(time * 12 + side) * 3;
      ctx.strokeStyle = hexToRgba('#FFE8A3', climb01 * 0.76);
      ctx.beginPath();
      ctx.moveTo(wx, spriteSize * 0.04);
      ctx.quadraticCurveTo(wx + side * 4 + sway, spriteSize * 0.34, wx + sway, spriteSize * (0.48 + climb01 * 0.24));
      ctx.stroke();
    }
  }
  ctx.restore();
}
