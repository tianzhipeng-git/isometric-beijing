/**
 * Atmospheric weather, snow, stratosphere cloud-deck, and altitude-breakthrough VFX
 * for Sky Beijing.
 * - Eliminates hard-edged translucent white ovals from sky layers.
 * - Delivers multi-layer parallax snow (bokeh foreground, crisp mid flakes, wind flurries).
 * - Renders starry indigo stratosphere shift + soft volumetric cloud deck beneath craft.
 * - Renders ultra-low ground-effect slipstream & dramatic Power Dive vertical rush streaks.
 */

import { getActiveQualityProfile } from '../engine/mobileProfile';
import { type SkyAtmosphereProfile, hexToRgba } from './palette';

export interface SkyLayerParams {
  camX: number;
  camY: number;
  vx: number;
  vy: number;
  zoom: number;
  viewportW: number;
  viewportH: number;
  time: number;
  altitude01: number;
  profile: SkyAtmosphereProfile;
  layer: 'under' | 'over';
  suppressStreaks?: boolean;
}

function hash01(a: number, b: number, salt = 0): number {
  const v = Math.sin(a * 127.1 + b * 311.7 + salt * 74.7) * 43758.5453123;
  return v - Math.floor(v);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Draws cohesive parallax airflow streaks and (at high/stratosphere altitude) a soft
 * feathered multi-puff cloud deck beneath the aircraft — with ZERO hard-edged ovals.
 */
export function drawParallaxAtmosphereLayer(
  ctx: CanvasRenderingContext2D,
  p: SkyLayerParams
): void {
  const {
    camX, camY, vx, vy, zoom, viewportW, viewportH, time, altitude01,
    profile, layer, suppressStreaks = false,
  } = p;

  const speed = Math.hypot(vx, vy);
  const halfW = viewportW * 0.5;
  const halfH = viewportH * 0.5;

  ctx.save();

  // 1. High-altitude / Stratosphere feathered volumetric cloud deck BENEATH the aircraft (C1-smooth fade)
  const quality = getActiveQualityProfile();
  const deckAlpha =
    layer === 'under' && quality.cloudShadows !== 'off' ? smoothstep(0.68, 1.24, altitude01) : 0;
  if (deckAlpha > 0.01) {
    const cellPx = 380;
    const parallax = 1.12;
    const ox = camX * zoom * parallax + time * 14;
    const oy = camY * zoom * parallax + time * 7;
    const minCx = Math.floor((ox - halfW) / cellPx) - 1;
    const maxCx = Math.floor((ox + halfW) / cellPx) + 1;
    const minCy = Math.floor((oy - halfH) / cellPx) - 1;
    const maxCy = Math.floor((oy + halfH) / cellPx) + 1;

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const h1 = hash01(cx, cy, 11);
        if (h1 < (quality.cloudShadows === 'reduced' ? 0.74 : 0.62)) continue;
        const h2 = hash01(cx, cy, 29);
        const h3 = hash01(cx, cy, 53);
        const baseX = (cx + 0.15 + h1 * 0.7) * cellPx - ox + halfW;
        const baseY = (cy + 0.15 + h2 * 0.7) * cellPx - oy + halfH;

        // Soft multi-puff feathered mist cluster (radial gradients only, zero hard edges)
        const puffs = Math.max(1, Math.round((3 + Math.floor(h3 * 2)) * quality.weatherDensity));
        for (let k = 0; k < puffs; k++) {
          const pk = hash01(cx + k * 7, cy - k * 5, 83);
          const px = baseX + (k - (puffs - 1) * 0.5) * (34 + pk * 24);
          const py = baseY + Math.sin(k * 2.3 + h3 * 6) * 18;
          const r = 46 + pk * 48;
          const g = ctx.createRadialGradient(px, py, r * 0.05, px, py, r);
          g.addColorStop(0, hexToRgba(profile.cloudTintHex, 0.18 * deckAlpha));
          g.addColorStop(0.55, hexToRgba(profile.cloudTintHex, 0.08 * deckAlpha));
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(px, py, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  // 2. Crisp directional airflow streaks for exhilarating velocity feel
  if (!suppressStreaks && speed > 22) {
    const parallax = layer === 'under' ? 1.24 : 1.58;
    const cellPx = layer === 'under' ? 275 : 210;
    const ox = camX * zoom * parallax + time * (layer === 'under' ? 16 : 32);
    const oy = camY * zoom * parallax + time * (layer === 'under' ? 9 : 17);
    const minCx = Math.floor((ox - halfW) / cellPx) - 1;
    const maxCx = Math.floor((ox + halfW) / cellPx) + 1;
    const minCy = Math.floor((oy - halfH) / cellPx) - 1;
    const maxCy = Math.floor((oy + halfH) / cellPx) + 1;

    const heading = Math.atan2(vy, vx);
    const cos = Math.cos(heading);
    const sin = Math.sin(heading);
    const streakLen = Math.min(78, 14 + speed * 0.4);
    const alpha = Math.min(0.44, ((speed - 22) / 115) * (layer === 'over' ? 0.42 : 0.26));

    ctx.strokeStyle = hexToRgba(profile.windLineHex, alpha);
    ctx.lineWidth = layer === 'over' ? 1.7 : 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath();

    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const p1 = hash01(cx, cy, layer === 'over' ? 41 : 7);
        if (p1 < 0.45) continue;
        const p2 = hash01(cx, cy, layer === 'over' ? 67 : 19);
        const sx = (cx + p1) * cellPx - ox + halfW;
        const sy = (cy + p2) * cellPx - oy + halfH;
        const l = streakLen * (0.6 + p1 * 0.7);
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - cos * l, sy - sin * l);
      }
    }
    ctx.stroke();
  }

  ctx.restore();
}

export interface SnowOverlayParams {
  width: number;
  height: number;
  time: number;
  intensity: number;
  windX: number;
  windY: number;
  camX: number;
  camY: number;
}

/**
 * Renders multi-layer parallax Beijing snowfall ("瑞雪京城"):
 * - Far wind-blown diagonal snow flurries
 * - Mid-layer crisp crystalline snowflakes with gentle horizontal sway
 * - Soft bokeh foreground snow orbs
 * - Delicate crystalline winter frost rim glow
 */
export function drawSnowWeatherOverlay(
  ctx: CanvasRenderingContext2D,
  p: SnowOverlayParams
): void {
  const intensity = Math.max(0, Math.min(1, p.intensity));
  if (intensity <= 0.02) return;

  const { width, height, time, windX, windY, camX, camY } = p;
  const driftX = (windX * 4.2 + 52);
  const driftY = (windY * 2.2 + 128);

  ctx.save();

  // 1. Subtle crystalline frost rim glow (winter silver-porcelain edges)
  const frostR = Math.hypot(width, height) * 0.56;
  const frost = ctx.createRadialGradient(
    width * 0.5,
    height * 0.5,
    Math.min(width, height) * 0.34,
    width * 0.5,
    height * 0.5,
    frostR
  );
  frost.addColorStop(0, 'rgba(220, 238, 255, 0)');
  frost.addColorStop(0.72, hexToRgba('#D8EEFF', 0.1 * intensity));
  frost.addColorStop(1, hexToRgba('#F0F8FF', 0.3 * intensity));
  ctx.fillStyle = frost;
  ctx.fillRect(0, 0, width, height);

  // 2. Far layer: wind-blown diagonal fine snow flurries
  const quality = getActiveQualityProfile();
  const density = quality.weatherDensity;
  const farCount = Math.round(132 * intensity * density);
  ctx.strokeStyle = hexToRgba('#F2F9FF', 0.54 * intensity);
  ctx.lineWidth = 1.3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < farCount; i++) {
    const s1 = hash01(i, 3, 101);
    const s2 = hash01(i, 9, 107);
    const rawX = s1 * (width + 120) + time * (driftX * (0.8 + s2 * 0.5)) - camX * 0.25;
    const rawY = s2 * (height + 120) + time * (driftY * (0.9 + s1 * 0.55)) - camY * 0.25;
    const fx = ((rawX % (width + 120)) + (width + 120)) % (width + 120) - 60;
    const fy = ((rawY % (height + 120)) + (height + 120)) % (height + 120) - 60;
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + 6.5, fy + 9.5);
  }
  ctx.stroke();

  // 3. Mid layer: crisp drifting snowflakes + rotating 6-spoke crystal stars
  const midCount = Math.round(110 * intensity * density);
  for (let i = 0; i < midCount; i++) {
    const s1 = hash01(i, 17, 211);
    const s2 = hash01(i, 23, 223);
    const sway = Math.sin(time * (1.6 + s1 * 1.4) + i * 2.1) * 20;
    const rawX = s1 * (width + 140) + time * (driftX * (0.65 + s2 * 0.45)) + sway - camX * 0.48;
    const rawY = s2 * (height + 140) + time * (driftY * (0.72 + s1 * 0.4)) - camY * 0.48;
    const sx = ((rawX % (width + 140)) + (width + 140)) % (width + 140) - 70;
    const sy = ((rawY % (height + 140)) + (height + 140)) % (height + 140) - 70;
    const r = 2.0 + s1 * 2.8;

    if (i % 4 === 0) {
      // Delicate 6-point rotating snow crystal
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(time * (0.8 + s2) + i);
      ctx.strokeStyle = hexToRgba('#FFFFFF', (0.74 + s2 * 0.24) * intensity);
      ctx.lineWidth = 1.25;
      const arm = r * 1.7;
      ctx.beginPath();
      for (let k = 0; k < 3; k++) {
        const a = (Math.PI * k) / 3;
        ctx.moveTo(-Math.cos(a) * arm, -Math.sin(a) * arm);
        ctx.lineTo(Math.cos(a) * arm, Math.sin(a) * arm);
      }
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = hexToRgba('#FFFFFF', (0.7 + s2 * 0.28) * intensity);
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 4. Foreground bokeh layer: soft translucent drifting winter snow orbs
  const fgCount = quality.cloudShadows === 'off' ? 0 : Math.round(34 * intensity * density);
  for (let i = 0; i < fgCount; i++) {
    const s1 = hash01(i, 31, 307);
    const s2 = hash01(i, 37, 313);
    const sway = Math.sin(time * (1.1 + s2 * 0.8) + i * 3.7) * 32;
    const rawX = s1 * (width + 200) + time * (driftX * 1.25) + sway - camX * 0.85;
    const rawY = s2 * (height + 200) + time * (driftY * 1.2) - camY * 0.85;
    const bx = ((rawX % (width + 200)) + (width + 200)) % (width + 200) - 100;
    const by = ((rawY % (height + 200)) + (height + 200)) % (height + 200) - 100;
    const br = 7.5 + s1 * 13;

    const g = ctx.createRadialGradient(bx, by, 1.2, bx, by, br);
    g.addColorStop(0, hexToRgba('#FFFFFF', 0.48 * intensity));
    g.addColorStop(0.55, hexToRgba('#E0F2FF', 0.24 * intensity));
    g.addColorStop(1, 'rgba(220, 238, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Renders starry indigo atmospheric shift when flying in the Stratosphere (`altitude01 > 0.96`),
 * plus dramatic vertical/radial rush streaks during a Power Dive.
 */
export function drawAltitudeBreakthroughOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  altitude01: number,
  powerDiveIntensity: number,
  time: number
): void {
  ctx.save();

  // 1. Stratosphere starry indigo atmospheric shift (C1-smooth Hermite ramp)
  const strato01 = smoothstep(0.88, 1.32, altitude01);
  if (strato01 > 0.01) {

    // Deep stratospheric indigo top-band & periphery tint
    const skyGrad = ctx.createLinearGradient(0, 0, 0, height * 0.55);
    skyGrad.addColorStop(0, hexToRgba('#0B1538', 0.44 * strato01));
    skyGrad.addColorStop(0.55, hexToRgba('#1A2B66', 0.18 * strato01));
    skyGrad.addColorStop(1, 'rgba(26, 43, 102, 0)');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, width, height * 0.55);

    // Crisp subtle starfield twinkling around the upper/outer sky canopy
    const starCount = Math.round(46 * strato01);
    for (let i = 0; i < starCount; i++) {
      const s1 = hash01(i, 5, 401);
      const s2 = hash01(i, 13, 419);
      const sx = s1 * width;
      const sy = s2 * height;
      // Keep center cockpit clear so Beijing landmarks remain sharp
      const dx = (sx - width * 0.5) / (width * 0.5);
      const dy = (sy - height * 0.5) / (height * 0.5);
      const radial = Math.hypot(dx, dy);
      if (radial < 0.52) continue;

      const twinkle = 0.45 + 0.55 * Math.sin(time * (2.2 + s1 * 3.5) + i * 4.3);
      const starAlpha = Math.min(1, (radial - 0.52) * 1.9) * strato01 * twinkle * 0.85;
      const size = 1 + (i % 3 === 0 ? 1.1 : 0.4);
      ctx.fillStyle = hexToRgba(i % 4 === 0 ? '#FFE8A3' : '#DCEEFF', starAlpha);
      ctx.beginPath();
      ctx.arc(sx, sy, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 2. Dramatic Power Dive plunging vertical/radial rush streaks
  if (powerDiveIntensity > 0.04) {
    const k = Math.min(1, powerDiveIntensity);
    const cx = width * 0.5;
    const cy = height * 0.5;
    const lines = 32;
    ctx.lineCap = 'round';

    for (let i = 0; i < lines; i++) {
      const a = (Math.PI * 2 * i) / lines + Math.sin(time * 12 + i) * 0.02;
      const phase = (time * 9.5 + i * 0.29) % 1;
      const rIn = Math.min(width, height) * (0.28 + phase * 0.22);
      const rOut = rIn + Math.min(width, height) * (0.16 + k * 0.16);
      ctx.strokeStyle = hexToRgba(i % 3 === 0 ? '#FFE47A' : '#7BF5FF', k * 0.42 * (1 - phase * 0.5));
      ctx.lineWidth = 1.6 + k * 1.4;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
      ctx.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
      ctx.stroke();
    }
  }

  ctx.restore();
}
