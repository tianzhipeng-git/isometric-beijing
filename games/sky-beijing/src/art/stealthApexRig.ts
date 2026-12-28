/**
 * 2.5D Multi-Layer Articulated & Real-Time Normal-Mapped Rig for "玄影天穹" (`rocket-pulse-apex`).
 */

import { hexToRgba } from './palette';
import { clamp01, drawRadialGlow, drawStar4, safePos } from './skinOverdriveRenderer';

export type ApexLayerKey =
  | 'fuselage'
  | 'wingtipLeft'
  | 'wingtipRight'
  | 'emissive'
  | 'normalMap'
  | 'radarRing'
  | 'machCone'
  | 'plume';

const APEX_LAYER_FILES: Record<ApexLayerKey, string> = {
  fuselage: 'skins/stealth-apex/fuselage-core.webp',
  wingtipLeft: 'skins/stealth-apex/wingtip-left.webp',
  wingtipRight: 'skins/stealth-apex/wingtip-right.webp',
  emissive: 'skins/stealth-apex/emissive-core.webp',
  normalMap: 'skins/stealth-apex/normal-map.webp',
  radarRing: 'skins/stealth-apex/radar-ring.webp',
  machCone: 'skins/stealth-apex/mach-cone.webp',
  plume: 'skins/stealth-apex/afterburner-plume.webp',
};

const loadedLayers = new Map<ApexLayerKey, HTMLImageElement>();
const inflightLayers = new Map<ApexLayerKey, Promise<void>>();
const failedLayers = new Set<ApexLayerKey>();
let onLayerReadyCallback: (() => void) | null = null;

// --- Real-time 2.5D Normal-Map Lighting Cache (128x128 offscreen buffer) ---
const LIGHT_RES = 128;
interface NormalLightingCache {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imageData: ImageData;
  indices: Uint32Array;
  nx: Float32Array;
  ny: Float32Array;
  nz: Float32Array;
  alpha: Float32Array;
  lastKey: string;
}
let normalCache: NormalLightingCache | null = null;

function resolveRigSpriteUrl(file: string): string {
  const env = (import.meta as { env?: { BASE_URL?: string } }).env;
  const base = env?.BASE_URL ?? '/';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}assets/sprites/${file}`;
}

function canLoadDomImages(): boolean {
  return typeof window !== 'undefined' && typeof Image !== 'undefined';
}

export function setStealthApexReadyListener(cb: () => void): void {
  onLayerReadyCallback = cb;
}

function buildNormalLightingCache(img: HTMLImageElement): NormalLightingCache | null {
  if (typeof document === 'undefined') return null;
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = LIGHT_RES;
  sampleCanvas.height = LIGHT_RES;
  const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  if (!sCtx) return null;

  sCtx.clearRect(0, 0, LIGHT_RES, LIGHT_RES);
  sCtx.imageSmoothingEnabled = true;
  sCtx.imageSmoothingQuality = 'high';
  sCtx.drawImage(img, 0, 0, LIGHT_RES, LIGHT_RES);
  const src = sCtx.getImageData(0, 0, LIGHT_RES, LIGHT_RES).data;

  const minX = Math.floor(LIGHT_RES * 0.138);
  const maxX = Math.ceil(LIGHT_RES * 0.86);

  let count = 0;
  for (let y = 0; y < LIGHT_RES; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (src[(y * LIGHT_RES + x) * 4 + 3] > 28) count++;
    }
  }
  if (count === 0) return null;

  const indices = new Uint32Array(count);
  const nxArr = new Float32Array(count);
  const nyArr = new Float32Array(count);
  const nzArr = new Float32Array(count);
  const aArr = new Float32Array(count);

  let k = 0;
  for (let y = 0; y < LIGHT_RES; y++) {
    for (let x = minX; x <= maxX; x++) {
      const p = y * LIGHT_RES + x;
      const o = p * 4;
      const a = src[o + 3];
      if (a <= 28) continue;
      let nx = (src[o] / 127.5) - 1;
      let ny = (src[o + 1] / 127.5) - 1;
      let nz = Math.max(0.05, (src[o + 2] / 127.5) - 1);
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;
      indices[k] = p;
      nxArr[k] = nx;
      nyArr[k] = ny;
      nzArr[k] = nz;
      aArr[k] = a / 255;
      k++;
    }
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = LIGHT_RES;
  outCanvas.height = LIGHT_RES;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  return {
    canvas: outCanvas,
    ctx: outCtx,
    imageData: outCtx.createImageData(LIGHT_RES, LIGHT_RES),
    indices,
    nx: nxArr,
    ny: nyArr,
    nz: nzArr,
    alpha: aArr,
    lastKey: '',
  };
}

function updateNormalLightingCanvas(t: number, bank: number, od: number): HTMLCanvasElement | null {
  if (!normalCache) {
    const img = getLayer('normalMap');
    if (!img) return null;
    normalCache = buildNormalLightingCache(img);
    if (!normalCache) return null;
  }

  const sweepAngle = t * 0.92 + bank * 1.15;
  const lxRaw = Math.cos(sweepAngle) * 0.78 + bank * 0.35;
  const lyRaw = Math.sin(sweepAngle * 0.7) * 0.58 - 0.25;
  const lzRaw = 0.68;
  const lInv = 1 / Math.hypot(lxRaw, lyRaw, lzRaw);
  const lx = lxRaw * lInv;
  const ly = lyRaw * lInv;
  const lz = lzRaw * lInv;

  const hxRaw = lx;
  const hyRaw = ly;
  const hzRaw = lz + 1;
  const hInv = 1 / Math.hypot(hxRaw, hyRaw, hzRaw);
  const hx = hxRaw * hInv;
  const hy = hyRaw * hInv;
  const hz = hzRaw * hInv;

  const key = `${Math.round(lx * 60)}|${Math.round(ly * 60)}|${Math.round(od * 20)}`;
  if (normalCache.lastKey === key) return normalCache.canvas;
  normalCache.lastKey = key;

  const { indices, nx, ny, nz, alpha, imageData, ctx } = normalCache;
  const data = imageData.data;
  const specBoost = 0.72 + od * 0.45;
  const fresnelBoost = 0.48 + od * 0.52;

  for (let i = 0; i < indices.length; i++) {
    const x = nx[i];
    const y = ny[i];
    const z = nz[i];

    const ndotl = Math.max(0, x * lx + y * ly + z * lz);
    const ndoth = Math.max(0, x * hx + y * hy + z * hz);
    const h2 = ndoth * ndoth;
    const h4 = h2 * h2;
    const h8 = h4 * h4;
    const spec = h8 * h8 * specBoost;

    const fBase = Math.max(0, 1 - z);
    const fresnel = fBase * fBase * (0.35 + ndotl * 0.65) * fresnelBoost;

    const rCol = spec * 255 + fresnel * (110 + ndotl * 140);
    const gCol = spec * 246 + fresnel * (198 + ndotl * 45);
    const bCol = spec * 230 + fresnel * (255 - ndotl * 35);
    const outA = Math.min(255, (spec * 230 + fresnel * 155) * alpha[i]);

    const o = indices[i] * 4;
    data[o] = rCol > 255 ? 255 : rCol;
    data[o + 1] = gCol > 255 ? 255 : gCol;
    data[o + 2] = bCol > 255 ? 255 : bCol;
    data[o + 3] = outA;
  }

  ctx.putImageData(imageData, 0, 0);
  return normalCache.canvas;
}

function loadLayer(key: ApexLayerKey): Promise<void> {
  if (!canLoadDomImages() || loadedLayers.has(key) || failedLayers.has(key)) {
    return Promise.resolve();
  }
  const existing = inflightLayers.get(key);
  if (existing) return existing;

  const job = new Promise<void>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    const done = (ok: boolean) => {
      img.onload = null;
      img.onerror = null;
      inflightLayers.delete(key);
      if (ok && img.naturalWidth > 0 && img.naturalHeight > 0) {
        loadedLayers.set(key, img);
        onLayerReadyCallback?.();
      } else {
        failedLayers.add(key);
      }
      resolve();
    };
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = resolveRigSpriteUrl(APEX_LAYER_FILES[key]);
    if (img.complete && img.naturalWidth > 0) done(true);
  });
  inflightLayers.set(key, job);
  return job;
}

export function preloadStealthApexLayers(): Promise<void> {
  const keys = Object.keys(APEX_LAYER_FILES) as ApexLayerKey[];
  return Promise.all(keys.map(loadLayer)).then(() => undefined);
}

export function getStealthApexLayer(key: ApexLayerKey): HTMLImageElement | null {
  return getLayer(key);
}

function getLayer(key: ApexLayerKey): HTMLImageElement | null {
  const img = loadedLayers.get(key);
  if (img && img.complete && img.naturalWidth > 0) return img;
  if (!failedLayers.has(key) && canLoadDomImages()) {
    void loadLayer(key);
  }
  return null;
}

export interface StealthApexRigOptions {
  time: number;
  overdrive?: number;
  bank?: number;
}

/**
 * Draws the 2.5D articulated, normal-mapped tailless stealth fighter in aircraft-local space (nose = -Y).
 * Returns `true` when layered assets are ready; `false` to fall back to `rocket-pulse-apex.webp`.
 */
export function drawStealthApexRig(
  ctx: CanvasRenderingContext2D,
  drawSize: number,
  opts: StealthApexRigOptions
): boolean {
  const fuselage = getLayer('fuselage');
  const tipLeft = getLayer('wingtipLeft');
  const tipRight = getLayer('wingtipRight');
  if (!fuselage || !tipLeft || !tipRight) return false;

  const sz = safePos(drawSize, 64);
  const t = Number.isFinite(opts.time) ? opts.time : 0;
  const od = clamp01(opts.overdrive ?? 0);
  const bank = Number.isFinite(opts.bank) ? Math.max(-1, Math.min(1, opts.bank!)) : 0;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // 1. Twin serrated 2D thrust-vectoring (TVC) Mach-diamond afterburner plumes
  const plume = getLayer('plume');
  if (plume) {
    const pulse = 0.92 + 0.08 * Math.sin(t * 28);
    const plumeW = sz * (0.145 + od * 0.048);
    const plumeH = sz * (0.34 + od * 0.28) * pulse;
    const vectorRot = -bank * 0.16;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const side of [-1, 1] as const) {
      ctx.save();
      ctx.translate(side * sz * 0.068, sz * 0.365);
      ctx.rotate(vectorRot + Math.sin(t * 19 + side) * 0.018);
      ctx.globalAlpha = 0.82 + od * 0.18;
      ctx.drawImage(plume, -plumeW * 0.5, -plumeH * 0.08, plumeW, plumeH);
      ctx.restore();
    }
    ctx.restore();
  }

  // 2. Articulated All-Moving Lambda Wingtips (bank-coupled 2.5D foreshortening)
  const tipW = sz * 0.0725;
  const tipH = sz * 0.1785;
  const hingeY = sz * 0.2578;
  const idleCheck = Math.sin(t * 2.15) * 0.18 + Math.sin(t * 5.2) * 0.05;

  for (const side of [-1, 1] as const) {
    const isLeft = side === -1;
    const tipImg = isLeft ? tipLeft : tipRight;
    const hingeX = isLeft ? -sz * 0.361 : sz * 0.359;
    const deflect = (bank * 0.52 + idleCheck) * side + od * 0.22;
    const scaleX = Math.max(0.58, 1 - Math.abs(deflect) * 0.34);
    const skewY = deflect * 0.24;

    ctx.save();
    ctx.translate(hingeX, hingeY);
    ctx.transform(scaleX, skewY, 0, 1, 0, 0);
    if (isLeft) {
      ctx.drawImage(tipImg, -tipW, -tipH * 0.5, tipW, tipH);
    } else {
      ctx.drawImage(tipImg, 0, -tipH * 0.5, tipW, tipH);
    }

    const tipGlow = 0.25 + Math.abs(deflect) * 0.45 + od * 0.65;
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = hexToRgba(od > 0.2 ? '#7DD3FC' : '#38BDF8', Math.min(0.92, tipGlow));
    ctx.lineWidth = Math.max(1.1, sz * 0.011);
    ctx.beginPath();
    if (isLeft) {
      ctx.moveTo(-tipW * 0.08, -tipH * 0.46);
      ctx.lineTo(-tipW * 0.92, -tipH * 0.02);
      ctx.lineTo(-tipW * 0.14, tipH * 0.46);
    } else {
      ctx.moveTo(tipW * 0.08, -tipH * 0.46);
      ctx.lineTo(tipW * 0.92, -tipH * 0.02);
      ctx.lineTo(tipW * 0.14, tipH * 0.46);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 3. Main Tailless Stealth Lambda-Wing Fuselage Core
  ctx.drawImage(fuselage, -sz * 0.5, -sz * 0.5, sz, sz);

  // 4. Real-Time 2.5D Tangent-Space Normal-Mapped Specular & Iridescent Sheen (restrained so ink outlines stay crisp)
  const lightCanvas = updateNormalLightingCanvas(t, bank, od);
  if (lightCanvas) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.36 + od * 0.22;
    ctx.drawImage(lightCanvas, -sz * 0.5, -sz * 0.5, sz, sz);
    ctx.restore();
  }

  // 5. Emissive Stealth Sawtooth Seams & Golden Hexagonal Dorsal Intake Ignition
  const emissive = getLayer('emissive');
  if (emissive) {
    const breath = 0.5 + 0.5 * Math.sin(t * 2.8);
    const emAlpha = 0.16 + breath * 0.1 + od * 0.48;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = Math.min(0.76, emAlpha);
    ctx.drawImage(emissive, -sz * 0.5, -sz * 0.5, sz, sz);
    ctx.restore();
  }

  // 6. Iridescent Gold-Amber Bubble Canopy Dynamic Specular Glint
  const canopyY = -sz * 0.22;
  const glintShift = Math.sin(t * 1.45 + bank * 1.5) * sz * 0.025;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const cg = ctx.createRadialGradient(glintShift, canopyY, 0.5, glintShift, canopyY, sz * 0.085);
  cg.addColorStop(0, hexToRgba('#FFF8D6', 0.62 + od * 0.28));
  cg.addColorStop(0.45, hexToRgba('#F5C451', 0.26 + od * 0.18));
  cg.addColorStop(1, 'rgba(245,196,81,0)');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.arc(glintShift, canopyY, sz * 0.085, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();
  return true;
}

function drawStealthTelemetryNodes(
  ctx: CanvasRenderingContext2D,
  t: number,
  r: number,
  od: number,
  c1: string,
  c2: string,
  isFront: boolean
): void {
  const count = 4;
  const orbitRx = r * (1.22 + od * 0.14);
  const orbitRy = r * 0.4;
  const tilt = 0.22 + Math.sin(t * 0.65) * 0.06;

  ctx.save();
  ctx.rotate(tilt);
  for (let i = 0; i < count; i++) {
    const a = -t * (1.25 + od * 0.85) + (i * Math.PI * 2) / count;
    const depth = Math.sin(a);
    if (isFront ? depth < 0 : depth >= 0) continue;

    const px = Math.cos(a) * orbitRx;
    const py = depth * orbitRy;
    const depthScale = 0.72 + (depth + 1) * 0.24;
    const nodeR = r * (0.056 + od * 0.02) * depthScale;
    const alpha = (isFront ? 0.94 : 0.4) * (0.82 + 0.18 * Math.sin(t * 5.5 + i));
    const col = i % 2 === 0 ? c1 : c2;

    const g = ctx.createRadialGradient(px, py, 0.5, px, py, nodeR * 2.5);
    g.addColorStop(0, hexToRgba('#FFFFFF', alpha));
    g.addColorStop(0.4, hexToRgba(col, alpha * 0.78));
    g.addColorStop(1, hexToRgba(c1, 0));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(px, py, nodeR * 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(a + Math.PI * 0.25);
    ctx.strokeStyle = hexToRgba(i % 2 === 0 ? '#E0F2FE' : '#FEF08A', alpha);
    ctx.lineWidth = Math.max(1, r * 0.02);
    ctx.strokeRect(-nodeR * 0.7, -nodeR * 0.7, nodeR * 1.4, nodeR * 1.4);
    ctx.restore();
  }
  ctx.restore();
}

export function drawStealthApexAuraUnder(
  ctx: CanvasRenderingContext2D,
  t: number,
  r: number,
  od: number,
  c1: string,
  c2: string
): void {
  drawRadialGlow(ctx, r * (1.52 + od * 0.26), '#38BDF8', '#1D4ED8', 0.4 + od * 0.22, 0.2 + od * 0.14);
  drawRadialGlow(ctx, r * (0.92 + od * 0.18), '#FFF4D6', c2, 0.22 + od * 0.18, 0.12 + od * 0.12);

  const ring = getLayer('radarRing');
  if (ring) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const ringSize = r * (2.22 + od * 0.14);
    const tiltY = 0.84 + Math.sin(t * 0.8) * 0.05;
    const precess = Math.sin(t * 0.5) * 0.1;
    const spin = t * (0.28 + od * 0.45);
    ctx.save();
    ctx.rotate(precess);
    ctx.scale(1, tiltY);
    ctx.rotate(spin);
    ctx.globalAlpha = 0.86 + od * 0.14;
    ctx.drawImage(ring, -ringSize * 0.5, -ringSize * 0.5, ringSize, ringSize);
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.28 + 0.1 * Math.sin(t * 2.6) + od * 0.28;
    ctx.drawImage(ring, -ringSize * 0.5, -ringSize * 0.5, ringSize, ringSize);
    ctx.restore();

    if (od > 0.03) {
      const ease = od * (2 - od);
      const outerSize = r * (2.68 + ease * 0.32);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.rotate(-0.14);
      ctx.scale(1, 0.9);
      ctx.rotate(-t * 0.58);
      ctx.globalAlpha = ease * 0.58;
      ctx.drawImage(ring, -outerSize * 0.5, -outerSize * 0.5, outerSize, outerSize);
      ctx.restore();
    }
    ctx.restore();
  } else {
    ctx.save();
    ctx.rotate(t * (0.35 + od * 0.4));
    ctx.strokeStyle = hexToRgba(c1, 0.72 + od * 0.22);
    ctx.lineWidth = Math.max(1.4, r * 0.042);
    ctx.setLineDash([r * 0.26, r * 0.12]);
    ctx.beginPath();
    ctx.arc(0, 0, r * (1.12 + od * 0.08), 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = hexToRgba(c2, 0.65);
    ctx.lineWidth = Math.max(1.1, r * 0.03);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  const cone = getLayer('machCone');
  if (cone && od < 0.98) {
    const idleFade = 1 - od;
    const breath = 0.5 + 0.5 * Math.sin(t * 2.6);
    const coneW = r * (1.65 + breath * 0.08);
    const coneH = coneW * (cone.naturalHeight / cone.naturalWidth);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalCompositeOperation = 'lighter';
    ctx.scale(1, -1);
    ctx.globalAlpha = (0.2 + breath * 0.09) * idleFade;
    ctx.drawImage(cone, -coneW * 0.5, -coneH * 0.46, coneW, coneH);
    ctx.restore();
  }

  drawStealthTelemetryNodes(ctx, t, r, od, c1, c2, false);
}

export function drawStealthApexOverdrive(
  ctx: CanvasRenderingContext2D,
  t: number,
  r: number,
  od: number,
  c1: string,
  c2: string
): void {
  const ease = od * (2 - od);
  if (ease <= 0.02) return;

  const cone = getLayer('machCone');
  if (cone) {
    const pulse = 1 + Math.sin(t * 14) * 0.025;
    const coneW = r * (2.55 * (0.62 + ease * 0.46)) * pulse;
    const coneH = coneW * (cone.naturalHeight / cone.naturalWidth);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalCompositeOperation = 'screen';
    ctx.scale(1, -1);
    ctx.globalAlpha = 0.56 * ease;
    ctx.drawImage(cone, -coneW * 0.5, -coneH * 0.48, coneW, coneH);
    ctx.restore();
  } else {
    const g = ctx.createRadialGradient(0, -r * 0.35, r * 0.1, 0, 0, r * 2.1 * ease);
    g.addColorStop(0, hexToRgba('#FFFFFF', 0.72 * ease));
    g.addColorStop(0.45, hexToRgba(c1, 0.52 * ease));
    g.addColorStop(1, 'rgba(56,189,248,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(0, -r * 1.45 * ease);
    ctx.lineTo(r * 1.85 * ease, r * 0.85 * ease);
    ctx.lineTo(0, r * 0.25 * ease);
    ctx.lineTo(-r * 1.85 * ease, r * 0.85 * ease);
    ctx.closePath();
    ctx.fill();
  }

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.strokeStyle = hexToRgba('#E0F2FE', 0.85 * ease);
  ctx.lineWidth = Math.max(1.8, r * 0.055);
  ctx.beginPath();
  ctx.moveTo(-r * 1.55 * ease, r * 0.62 * ease);
  ctx.quadraticCurveTo(0, -r * 1.75 * ease, r * 1.55 * ease, r * 0.62 * ease);
  ctx.stroke();

  ctx.strokeStyle = hexToRgba(c2, 0.68 * ease);
  ctx.lineWidth = Math.max(1.1, r * 0.028);
  ctx.beginPath();
  ctx.moveTo(-r * 1.32 * ease, r * 0.75 * ease);
  ctx.quadraticCurveTo(0, -r * 1.48 * ease, r * 1.32 * ease, r * 0.75 * ease);
  ctx.stroke();
  ctx.restore();
}

export function drawStealthApexAuraOver(
  ctx: CanvasRenderingContext2D,
  t: number,
  r: number,
  od: number,
  c1: string,
  c2: string
): void {
  drawStealthTelemetryNodes(ctx, t, r, od, c1, c2, true);

  const glintAlpha = 0.42 + 0.3 * Math.sin(t * 4.5) + od * 0.25;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = hexToRgba('#FFF8D6', Math.min(0.95, glintAlpha));
  drawStar4(ctx, 0, -r * 0.78, r * (0.095 + od * 0.055), t * 1.2);
  ctx.restore();
}
