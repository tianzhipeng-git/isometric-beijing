/**
 * Procedural pixel-dithered soft-edge thunderstorm cloud renderer (Edition 5 · Celeste/Eastward style).
 * - 100% crisp pixel art (binary 0/255 alpha, zero Gaussian blur, zero hard black outline)
 * - 4x4 Bayer + interleaved gradient noise pixel-dithered feathering & downwind cirrus wisps
 * - Multi-scale inverted Worley cauliflower domes + 5-step directional self-shadow raymarch
 * - Crevice-masked cyan subsurface sheet-lightning pulse + 1px stepped Bresenham pixel bolts
 * - 2-tier pixel-dithered NW ground shadow matching Beijing's pixel-art map granularity
 */

import { getActiveQualityProfile } from '../engine/mobileProfile';
import { getShadowTransform, hexToRgba } from './palette';

const WIND_ANG = (-20 * Math.PI) / 180;
const WIND_COS = Math.cos(WIND_ANG);
const WIND_SIN = Math.sin(WIND_ANG);

// 4x4 Bayer ordered dithering matrix normalized to (0.5..15.5)/16
const BAYER_4X4 = new Float32Array([
  0.5, 8.5, 2.5, 10.5,
  12.5, 4.5, 14.5, 6.5,
  3.5, 11.5, 1.5, 9.5,
  15.5, 7.5, 13.5, 5.5,
].map((v) => v / 16));

// 9-step crisp high-contrast palette (deep violet-indigo -> clear slate-blue -> crisp silver-white)
const CLOUD_PALETTE: readonly [number, number, number][] = [
  [30, 31, 64], [44, 48, 92], [63, 73, 122],
  [86, 102, 150], [114, 136, 178], [146, 170, 206],
  [182, 204, 232], [218, 233, 249], [246, 251, 255],
];
const GLOW_PALETTE: readonly [number, number, number][] = [
  [42, 116, 184], [72, 196, 238], [176, 246, 255],
];

interface LobeSpec { ox: number; oy: number; rx: number; ry: number; weight: number; }
interface GlowAnchor { x: number; y: number; r: number; strength: number; }
interface BoltAnchor { x0: number; y0: number; x1: number; y1: number; }

interface BakedDitherStorm {
  cloudCanvas: HTMLCanvasElement;
  glowCanvas: HTMLCanvasElement;
  shadowCanvas: HTMLCanvasElement;
  gridW: number; gridH: number;
  spanRatioX: number; spanRatioY: number;
  bolts: BoltAnchor[];
  flashPeriod: number; flashOffset: number; arcSeed: number;
}

const stormCache = new Map<number, BakedDitherStorm>();

function seededRand(seed: number): () => number {
  let s = (Math.floor(seed) ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iy: number, seed: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n & 0xffff) / 65535;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0 + 1e-6));
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
  const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
  const n00 = hash2(xi, yi, seed);
  const n10 = hash2(xi + 1, yi, seed);
  const n01 = hash2(xi, yi + 1, seed);
  const n11 = hash2(xi + 1, yi + 1, seed);
  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  return nx0 + (nx1 - nx0) * v;
}

function fbm2D(x: number, y: number, octaves: number, seed: number): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise2D(x * freq, y * freq, seed + i * 37);
    norm += amp;
    freq *= 2.02;
    amp *= 0.5;
  }
  return val / norm;
}

function worleyBillow2D(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let minD2 = 10;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const cx = xi + dx;
      const cy = yi + dy;
      const px = cx + 0.16 + 0.68 * hash2(cx, cy, seed);
      const py = cy + 0.16 + 0.68 * hash2(cx, cy, seed + 7919);
      const d2 = (x - px) * (x - px) + (y - py) * (y - py);
      if (d2 < minD2) minD2 = d2;
    }
  }
  const d = Math.sqrt(minD2 > 1.5 ? 1.5 : minD2);
  const billow = clamp01(1 - d * 0.98);
  return Math.pow(billow, 0.85);
}

function segmentDistance(
  px: number, py: number, ax: number, ay: number, bx: number, by: number, bow: number
): { dist: number; t: number } {
  const abx = bx - ax, aby = by - ay;
  const abLen = Math.hypot(abx, aby) + 1e-6;
  const t = clamp01(((px - ax) * abx + (py - ay) * aby) / (abx * abx + aby * aby + 1e-6));
  const arch = bow * Math.sin(Math.PI * t);
  const cx = ax + t * abx + (-aby / abLen) * arch;
  const cy = ay + t * aby + (abx / abLen) * arch;
  return { dist: Math.hypot(px - cx, py - cy), t };
}

function ignNoise(x: number, y: number, offset: number): number {
  const v = 52.9829189 * (((0.06711056 * (x + offset) + 0.00583715 * (y + offset * 1.3)) % 1 + 1) % 1);
  return ((v % 1) + 1) % 1;
}

function bakeDitherStorm(seed: number): BakedDitherStorm | null {
  if (typeof document === 'undefined') return null;
  const key = (Math.floor(seed * 1000) & 0x7fffffff) || 1337;
  const cached = stormCache.get(key);
  if (cached) return cached;

  const rng = seededRand(key);
  const baseSeed = Math.floor(rng() * 50000) + 100;
  const morphRoll = rng();
  const isSquall = morphRoll < 0.28;

  // Wide round-to-flat shape & aspect variety (squalls are plump bands, never thin needles)
  const gridW = isSquall ? 124 : 96;
  const gridH = isSquall ? 92 : 96;
  const cx = gridW * 0.5;
  const cy = gridH * 0.5;
  const scale = isSquall ? 0.78 + rng() * 0.22 : 0.78 + rng() * 0.3;

  // Build shape parameters
  let p0x = 0, p0y = 0, p1x = 0, p1y = 0, halfW = 18, bow = 0;
  const lobes: LobeSpec[] = [];
  const glows: GlowAnchor[] = [];
  const bolts: BoltAnchor[] = [];
  let lobeCos = 1;
  let lobeSin = 0;

  if (isSquall) {
    // Full-bodied curved wind-sheared squall band (~1.8:1 .. 2.6:1)
    const ang = (rng() - 0.5) * 1.35;
    const halfLen = 30 + rng() * 12;
    p0x = cx - Math.cos(ang) * halfLen;
    p0y = cy - Math.sin(ang) * halfLen;
    p1x = cx + Math.cos(ang) * halfLen;
    p1y = cy + Math.sin(ang) * halfLen;
    halfW = 16.5 + rng() * 7.5;
    bow = (rng() < 0.5 ? -1 : 1) * (3.5 + rng() * 6.5);

    const g0x = p0x + (p1x - p0x) * 0.35;
    const g0y = p0y + (p1y - p0y) * 0.35;
    const g1x = p0x + (p1x - p0x) * 0.68;
    const g1y = p0y + (p1y - p0y) * 0.68;
    glows.push({ x: g0x, y: g0y, r: 16, strength: 1.2 });
    if (rng() > 0.35) glows.push({ x: g1x, y: g1y, r: 14, strength: 1.05 });
    bolts.push({ x0: g0x, y0: g0y, x1: g0x - 8 + (rng() - 0.5) * 6, y1: g0y + 14 + rng() * 8 });
  } else {
    const rot = (rng() - 0.5) * Math.PI * 2;
    lobeCos = Math.cos(rot);
    lobeSin = Math.sin(rot);
    const isRound = morphRoll < 0.64;
    const stretchX = isRound ? 0.92 + rng() * 0.2 : 1.15 + rng() * 0.45;
    const squashY = isRound ? 0.9 + rng() * 0.2 : 0.55 + rng() * 0.34;
    const count = 4 + Math.floor(rng() * 3);

    lobes.push({ ox: 0, oy: 0, rx: 22 * stretchX, ry: 21 * squashY, weight: 1.0 });
    for (let i = 0; i < count; i++) {
      const a = (Math.PI * 2 * i) / count + (rng() - 0.5) * 0.6;
      const dist = 10 + rng() * 12;
      lobes.push({
        ox: Math.cos(a) * dist * stretchX,
        oy: Math.sin(a) * dist * squashY,
        rx: (12 + rng() * 11) * stretchX,
        ry: (11 + rng() * 10) * squashY,
        weight: 0.68 + rng() * 0.32,
      });
    }

    // Place subsurface glow & bolt on NW dark flank for crisp contrast
    const gx = cx - 8 - rng() * 8;
    const gy = cy - 4 - rng() * 6;
    glows.push({ x: gx, y: gy, r: 17 + rng() * 5, strength: 1.2 });
    if (rng() > 0.45) {
      glows.push({ x: cx + 4 + rng() * 6, y: cy - 8 + rng() * 6, r: 14, strength: 1.0 });
    }
    bolts.push({ x0: gx, y0: gy, x1: gx - 6 - rng() * 6, y1: gy + 14 + rng() * 9 });
  }

  const total = gridW * gridH;
  const density = new Float32Array(total);
  const height = new Float32Array(total);
  const crevice = new Float32Array(total);

  // Pass 1: Density, 3-scale inverted Worley cauliflower height & dark crevices
  for (let py = 0; py < gridH; py++) {
    for (let px = 0; px < gridW; px++) {
      const idx = py * gridW + px;
      const wx = px * WIND_COS + py * WIND_SIN;
      const wy = -px * WIND_SIN + py * WIND_COS;

      const warpX = (fbm2D(px * 0.036, py * 0.036, 3, baseSeed + 11) - 0.5) * 11.5 * scale;
      const warpY = (fbm2D(px * 0.036, py * 0.036, 3, baseSeed + 29) - 0.5) * 10.0 * scale;

      let macro = 0;
      let downwindEnv = 0;

      if (isSquall) {
        const seg = segmentDistance(px + warpX * 0.7, py + warpY * 0.7, p0x, p0y, p1x, p1y, bow);
        const sinT = Math.max(0, Math.sin(Math.PI * seg.t));
        const taper = Math.pow(sinT, 0.52);
        const wMod = halfW * (0.45 + 0.72 * taper) * (0.72 + 0.56 * fbm2D(px * 0.06, py * 0.06, 2, baseSeed + 53));
        macro = Math.pow(clamp01(1 - seg.dist / (wMod + 1e-5)), 0.85);

        const dw = segmentDistance(px - 11 + warpX * 0.75, py + 4.5 + warpY * 0.75, p0x, p0y, p1x, p1y, bow);
        const dwSin = Math.max(0, Math.sin(Math.PI * dw.t));
        const dwW = halfW * 1.85 * (0.35 + 0.65 * Math.pow(dwSin, 0.42));
        downwindEnv = clamp01(1 - dw.dist / (dwW + 1e-5));
      } else {
        const dx = px - cx + warpX * 0.35;
        const dy = py - cy + warpY * 0.35;
        const lx = dx * lobeCos + dy * lobeSin;
        const ly = -dx * lobeSin + dy * lobeCos;
        let acc = 0;
        let dwAcc = 0;
        for (let i = 0; i < lobes.length; i++) {
          const lb = lobes[i];
          const d = Math.hypot((lx - lb.ox) / lb.rx, (ly - lb.oy) / lb.ry);
          const v = clamp01(1 - d);
          acc += v * v * (3 - 2 * v) * lb.weight;

          const shx = lb.ox + lb.rx * 0.46;
          const shy = lb.oy - lb.ry * 0.14;
          const dDw = Math.hypot((lx - shx) / (lb.rx * 1.32), (ly - shy) / (lb.ry * 0.96));
          const vDw = clamp01(1 - dDw);
          dwAcc += vDw * vDw * (3 - 2 * vDw) * lb.weight;
        }
        macro = clamp01(1 - Math.exp(-acc * 1.55));
        downwindEnv = clamp01(1 - Math.exp(-dwAcc * 1.15));
      }

      // Soft canvas-border safety clip so wisps never clip harshly at edges
      const edgeX = Math.min(px, gridW - 1 - px) / 7;
      const edgeY = Math.min(py, gridH - 1 - py) / 7;
      const borderFade = smoothstep(0, 1, Math.min(edgeX, edgeY));

      if (macro < 0.005 && downwindEnv < 0.005) continue;

      const invScale = 1 / scale;
      const wBig = worleyBillow2D((px + warpX * 0.35) * 0.068 * invScale, (py + warpY * 0.35) * 0.068 * invScale, baseSeed + 101);
      const wMid = worleyBillow2D((px + warpX * 0.25) * 0.125 * invScale, (py + warpY * 0.25) * 0.125 * invScale, baseSeed + 211);
      const wFine = worleyBillow2D((px + warpX * 0.15) * 0.21 * invScale, (py + warpY * 0.15) * 0.21 * invScale, baseSeed + 313);
      const pFbm = fbm2D((px + warpX * 0.55) * 0.072 * invScale, (py + warpY * 0.55) * 0.072 * invScale, 3, baseSeed + 409);

      const wispNoise = fbm2D((wx + warpX * 0.65) * 0.032 * invScale, (wy + warpY * 0.45) * 0.115 * invScale, 2, baseSeed + 521);
      const wispFine = fbm2D((wx + warpX * 0.4) * 0.07 * invScale, (wy + warpY * 0.3) * 0.2 * invScale, 2, baseSeed + 617);

      const pwBody = 0.38 * wBig + 0.3 * wMid + 0.14 * wFine + 0.18 * pFbm;
      const outerErode = (1 - macro) * (0.56 * (1 - wispNoise) + 0.44 * (1 - pFbm));
      let dVal = macro * (0.74 + 0.44 * pwBody) - outerErode * 0.5;
      const filament = downwindEnv * smoothstep(0.38, 0.8, 0.65 * wispNoise + 0.35 * wispFine) * 0.52;
      dVal = clamp01(Math.max(dVal, filament)) * borderFade;

      density[idx] = dVal;
      const domeBase = smoothstep(0.05, 0.82, macro) * 0.5 + smoothstep(0.08, 0.85, dVal) * 0.5;
      height[idx] = clamp01(domeBase * (0.38 + 0.34 * wBig + 0.2 * wMid + 0.08 * wFine));
      crevice[idx] = smoothstep(0.32, 0.72, dVal) * (1 - smoothstep(0.22, 0.68, 0.6 * wBig + 0.4 * wMid));
    }
  }

  // Pass 2: 5-step directional self-shadow lighting + pixel-dithered feathering & shadow bake
  const cloudCanvas = document.createElement('canvas');
  const glowCanvas = document.createElement('canvas');
  const shadowCanvas = document.createElement('canvas');
  cloudCanvas.width = glowCanvas.width = shadowCanvas.width = gridW;
  cloudCanvas.height = glowCanvas.height = shadowCanvas.height = gridH;
  const cCtx = cloudCanvas.getContext('2d');
  const gCtx = glowCanvas.getContext('2d');
  const sCtx = shadowCanvas.getContext('2d');
  if (!cCtx || !gCtx || !sCtx) return null;

  const cImg = cCtx.createImageData(gridW, gridH);
  const gImg = gCtx.createImageData(gridW, gridH);
  const sImg = sCtx.createImageData(gridW, gridH);

  const lx = 0.52;
  const ly = 0.34;
  const lz = 0.78;
  const raySteps: readonly [number, number][] = [
    [1.8, 0.16],
    [3.8, 0.24],
    [6.4, 0.24],
    [9.4, 0.2],
    [13.0, 0.16],
  ];
  const maxPal = CLOUD_PALETTE.length - 1;

  for (let py = 0; py < gridH; py++) {
    const y0 = py > 0 ? py - 1 : 0;
    const y1 = py < gridH - 1 ? py + 1 : gridH - 1;
    for (let px = 0; px < gridW; px++) {
      const idx = py * gridW + px;
      const d = density[idx];
      if (d <= 0.02) continue;

      const bayer = BAYER_4X4[((py & 3) << 2) | (px & 3)];
      const blue = ignNoise(px, py, 19.7);
      const ditherEdge = clamp01(0.7 * bayer + 0.3 * blue);
      const p4 = idx * 4;

      // 2-tier pixel-dithered ground shadow
      const sProb1 = smoothstep(0.06, 0.52, d);
      const sProb2 = smoothstep(0.36, 0.8, d);
      if (sProb2 > bayer) {
        sImg.data[p4] = 18; sImg.data[p4 + 1] = 22; sImg.data[p4 + 2] = 44; sImg.data[p4 + 3] = 152;
      } else if (sProb1 > ditherEdge) {
        sImg.data[p4] = 22; sImg.data[p4 + 1] = 26; sImg.data[p4 + 2] = 52; sImg.data[p4 + 3] = 96;
      }

      // Binary pixel-dithered feathering (zero Gaussian blur, crisp 1x1 wispy pixels)
      const edgeProb = smoothstep(0.03, 0.56, d);
      if (edgeProb <= ditherEdge) continue;

      const x0 = px > 0 ? px - 1 : 0;
      const x1 = px < gridW - 1 ? px + 1 : gridW - 1;
      const h = height[idx];
      const gx = (height[py * gridW + x1] - height[py * gridW + x0]) * 3.6;
      const gy = (height[y1 * gridW + px] - height[y0 * gridW + px]) * 3.6;
      const invLen = 1 / Math.hypot(gx, gy, 1);
      const ndotl = clamp01((-gx * lx - gy * ly + lz) * invLen);

      let occ = 0;
      for (let s = 0; s < raySteps.length; s++) {
        const [distStep, wStep] = raySteps[s];
        const sx = Math.min(gridW - 1, Math.max(0, Math.round(px + lx * distStep * 1.5)));
        const sy = Math.min(gridH - 1, Math.max(0, Math.round(py + ly * distStep * 1.5)));
        const diff = Math.max(0, height[sy * gridW + sx] - h - 0.022 * (distStep / 5));
        occ += smoothstep(0, 0.22, diff) * wStep;
      }
      const shadowFactor = Math.max(0.08, Math.min(1, 1 - occ * 1.25));

      let lit =
        0.4 * Math.pow(ndotl, 1.12) * shadowFactor +
        0.46 * Math.pow(h, 1.15) * (0.28 + 0.72 * shadowFactor) +
        0.12 * shadowFactor -
        0.22 * crevice[idx] * (1 - 0.35 * ndotl);
      lit = clamp01((lit - 0.06) / 0.78);

      // Protect outer wispy edge pixels from turning dark/muddy
      const outerWisp = 1 - smoothstep(0.12, 0.54, d);
      const minWispLit = 0.36 + 0.3 * ndotl;
      lit = clamp01(Math.max(lit, minWispLit * outerWisp + lit * (1 - outerWisp)));

      const palIdx = Math.min(maxPal, Math.max(0, Math.round(lit * maxPal + (bayer - 0.5) * 0.55)));
      const col = CLOUD_PALETTE[palIdx];
      cImg.data[p4] = col[0];
      cImg.data[p4 + 1] = col[1];
      cImg.data[p4 + 2] = col[2];
      cImg.data[p4 + 3] = 255;

      // Subsurface sheet-lightning glow layer (pulsed dynamically at render time)
      if (d > 0.28 && glows.length > 0) {
        let glowAcc = 0;
        const gNoise = fbm2D(px * 0.1, py * 0.1, 2, baseSeed + 777);
        const darkness = 1 - smoothstep(0.2, 0.72, lit);
        const seamBoost = 0.55 + 0.45 * crevice[idx];
        for (let gi = 0; gi < glows.length; gi++) {
          const gl = glows[gi];
          const gd = Math.hypot(px - gl.x, py - gl.y) / gl.r;
          const g = Math.pow(clamp01(1 - gd), 1.35) * gl.strength * (0.28 + 0.72 * darkness) * seamBoost * (0.65 + 0.65 * gNoise);
          if (g > glowAcc) glowAcc = g;
        }
        let gCol: readonly [number, number, number] | null = null;
        if (glowAcc > 0.5 + bayer * 0.16) gCol = GLOW_PALETTE[2];
        else if (glowAcc > 0.3 + bayer * 0.18) gCol = GLOW_PALETTE[1];
        else if (glowAcc > 0.14 + ditherEdge * 0.2) gCol = GLOW_PALETTE[0];
        if (gCol) {
          gImg.data[p4] = gCol[0];
          gImg.data[p4 + 1] = gCol[1];
          gImg.data[p4 + 2] = gCol[2];
          gImg.data[p4 + 3] = 255;
        }
      }
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  gCtx.putImageData(gImg, 0, 0);
  sCtx.putImageData(sImg, 0, 0);

  const baked: BakedDitherStorm = {
    cloudCanvas,
    glowCanvas,
    shadowCanvas,
    gridW,
    gridH,
    spanRatioX: isSquall ? 3.45 : 2.95,
    spanRatioY: isSquall ? 2.55 : 2.95,
    bolts,
    flashPeriod: 2.0 + rng() * 2.6,
    flashOffset: rng() * 10,
    arcSeed: rng() * 1000,
  };

  const maxStormEntries = getActiveQualityProfile().isMobile ? 48 : 160;
  if (stormCache.size >= maxStormEntries) {
    for (const entry of stormCache.values()) {
      entry.cloudCanvas.width = 0; entry.cloudCanvas.height = 0;
      entry.glowCanvas.width = 0; entry.glowCanvas.height = 0;
      entry.shadowCanvas.width = 0; entry.shadowCanvas.height = 0;
    }
    stormCache.clear();
  }
  stormCache.set(key, baked);
  return baked;
}

export interface StormDrawOptions {
  sx: number;
  sy: number;
  radiusPx: number;
  time: number;
  seed: number;
  altitude01: number;
  alpha: number;
  sameBand: boolean;
}

/**
 * Renders a pixel-dithered soft-edge cumulonimbus storm cell with NW dithered
 * ground shadow, pulsing crevice sheet-lightning, and 1px stepped pixel bolts.
 */
export function drawProceduralStormCell(
  ctx: CanvasRenderingContext2D,
  opts: StormDrawOptions
): void {
  const { sx, sy, radiusPx, time, seed, altitude01, alpha, sameBand } = opts;
  const r = Math.max(16, radiusPx);
  const storm = bakeDitherStorm(seed);
  if (!storm) return;

  const phase = ((time + storm.flashOffset) % storm.flashPeriod) / storm.flashPeriod;
  const flashA = Math.exp(-Math.pow((phase - 0.12) / 0.032, 2));
  const flashB = 0.72 * Math.exp(-Math.pow((phase - 0.21) / 0.025, 2));
  const sheetFlash = Math.min(1, flashA + flashB);

  const drawW = Math.round(r * storm.spanRatioX);
  const drawH = Math.round(r * storm.spanRatioY);
  const halfW = drawW * 0.5;
  const halfH = drawH * 0.5;
  const bob = Math.sin(time * 1.8 + storm.arcSeed) * 1.5;

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // 1. NW pixel-dithered ground shadow
  const sh = getShadowTransform(altitude01, r / 38);
  ctx.save();
  ctx.globalAlpha = sh.alpha * alpha * 0.9;
  ctx.drawImage(
    storm.shadowCanvas,
    Math.round(sx + sh.dx * 0.85 - halfW * sh.scale),
    Math.round(sy + sh.dy * 0.85 - halfH * sh.scale),
    Math.round(drawW * sh.scale),
    Math.round(drawH * sh.scale)
  );
  ctx.restore();

  // 2. Crisp 1x->Nx nearest-neighbor pixel-dithered cloud body
  const left = Math.round(sx - halfW);
  const top = Math.round(sy + bob - halfH);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.drawImage(storm.cloudCanvas, left, top, drawW, drawH);

  // 3. Pulsing crevice-masked subsurface cyan glow
  const glowAlpha = Math.min(1, 0.32 + sheetFlash * 0.68) * alpha;
  ctx.globalAlpha = glowAlpha;
  ctx.drawImage(storm.glowCanvas, left, top, drawW, drawH);

  // 4. Stepped 1px pixel lightning bolt during flash peak
  if (sheetFlash > 0.26 && storm.bolts.length > 0) {
    const pxSize = Math.max(1.5, drawW / storm.gridW);
    const stepTick = Math.floor(time * 9);
    const b = storm.bolts[0];
    const x0 = left + (b.x0 / storm.gridW) * drawW;
    const y0 = top + (b.y0 / storm.gridH) * drawH;
    const x1 = left + (b.x1 / storm.gridW) * drawW;
    const y1 = top + (b.y1 / storm.gridH) * drawH;
    drawSteppedPixelBolt(ctx, x0, y0, x1, y1, pxSize, storm.arcSeed + stepTick * 3.1, sheetFlash * alpha);
  }
  ctx.restore();

  // 5. Subtle altitude-mismatch dashed ring when in a different altitude band
  if (!sameBand) {
    ctx.strokeStyle = hexToRgba('#C8D6F0', 0.28 * alpha);
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 5]);
    ctx.beginPath();
    ctx.arc(sx, sy, r * 0.96, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.restore();
}

function drawSteppedPixelBolt(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  pxSize: number,
  seed: number,
  alpha: number
): void {
  const segs = 5;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const jitter = len * 0.2;

  const pts: Array<[number, number]> = [[x0, y0]];
  for (let i = 1; i < segs; i++) {
    const t = i / segs;
    const off = Math.sin(seed * 11.3 + i * 5.9) * jitter;
    pts.push([x0 + dx * t + nx * off, y0 + dy * t + ny * off]);
  }
  pts.push([x1, y1]);

  // Rasterize stepped Bresenham pixel blocks aligned to pxSize
  const stamp = (x: number, y: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x / pxSize) * pxSize, Math.round(y / pxSize) * pxSize, pxSize, pxSize);
  };

  ctx.save();
  ctx.globalAlpha = alpha;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const steps = Math.max(2, Math.ceil(Math.hypot(bx - ax, by - ay) / pxSize));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const px = ax + (bx - ax) * t;
      const py = ay + (by - ay) * t;
      if (s % 2 === 0) stamp(px + pxSize, py, '#48C4EE');
      stamp(px, py, '#FCFFFF');
    }
  }
  ctx.restore();
}
