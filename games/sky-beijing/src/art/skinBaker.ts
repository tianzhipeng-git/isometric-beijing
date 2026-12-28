/**
 * Procedural offscreen Canvas livery baker for Sky Beijing's 24-skin system.
 * Transforms each base aircraft PNG according to `SkinLiverySpec` (hue shift,
 * saturation, brightness, contrast, hybrid tint, metallic/gloss/ink/holographic
 * finish, and crisp silhouette-matched rim glow) while strictly preserving
 * transparent alpha. Results are cached once per `SkinId`.
 */

import type { SkinFinish, SkinId, SkinLiverySpec, SkinSpec } from '../types';

const bakedSkinCache = new Map<string, HTMLCanvasElement>();

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
      : clean;
  const num = Number.parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hueToRgb(p: number, q: number, t: number): number {
  let tt = t;
  if (tt < 0) tt += 1;
  if (tt > 1) tt -= 1;
  if (tt < 1 / 6) return p + (q - p) * 6 * tt;
  if (tt < 1 / 2) return q;
  if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
  return p;
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s <= 0.0001) {
    const v = clampByte(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    clampByte(hueToRgb(p, q, h + 1 / 3) * 255),
    clampByte(hueToRgb(p, q, h) * 255),
    clampByte(hueToRgb(p, q, h - 1 / 3) * 255),
  ];
}

/** True when the skin applies any visible transformation over the raw sprite PNG. */
export function hasVisibleLiveryTransform(livery?: SkinLiverySpec): boolean {
  if (!livery) return false;
  if (livery.hueShiftDeg && Math.abs(livery.hueShiftDeg) > 0.5) return true;
  if (livery.saturate !== undefined && Math.abs(livery.saturate - 1) > 0.02) return true;
  if (livery.brightness !== undefined && Math.abs(livery.brightness - 1) > 0.02) return true;
  if (livery.contrast !== undefined && Math.abs(livery.contrast - 1) > 0.02) return true;
  if (livery.tintColor && (livery.tintAlpha ?? 0) > 0.01) return true;
  if (livery.rimGlowColor) return true;
  if (livery.finish && livery.finish !== 'matte' && livery.finish !== 'gloss') return true;
  return false;
}

function applyFinishHighlight(
  r: number,
  g: number,
  b: number,
  nx: number,
  ny: number,
  finish: SkinFinish
): [number, number, number] {
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  if (finish === 'metallic') {
    const band = Math.sin((nx * 0.72 + ny * 0.48) * Math.PI * 2.6);
    const sheen = Math.max(0, band) ** 2.4 * (0.16 + lum * 0.34);
    const deep = band < -0.35 ? (-band - 0.35) * 0.16 : 0;
    const mul = 1 - deep;
    return [
      clampByte(r * mul + sheen * 245),
      clampByte(g * mul + sheen * 248),
      clampByte(b * mul + sheen * 255),
    ];
  }

  if (finish === 'holographic') {
    const phase = (nx * 0.85 + ny * 0.65) * Math.PI * 2.2;
    const iridR = 0.5 + 0.5 * Math.sin(phase);
    const iridG = 0.5 + 0.5 * Math.sin(phase + 2.094);
    const iridB = 0.5 + 0.5 * Math.sin(phase + 4.188);
    const strength = 0.16 + lum * 0.22;
    return [
      clampByte(r * (1 - strength * 0.45) + iridR * 255 * strength),
      clampByte(g * (1 - strength * 0.45) + iridG * 255 * strength),
      clampByte(b * (1 - strength * 0.45) + iridB * 255 * strength),
    ];
  }

  if (finish === 'ink') {
    // High-contrast sumi-e & porcelain curve: crisp dark outlines, luminous rice-paper highlights
    const curved = lum < 0.38 ? lum * 0.78 : Math.min(1, 0.3 + (lum - 0.38) * 1.2);
    const ratio = lum > 0.01 ? curved / lum : 1;
    return [clampByte(r * ratio), clampByte(g * ratio), clampByte(b * ratio)];
  }

  if (finish === 'gloss') {
    const spec = Math.max(0, 1 - Math.hypot((nx - 0.34) * 1.6, (ny - 0.3) * 1.4)) ** 2.6;
    const add = spec * (26 + lum * 36);
    return [clampByte(r + add), clampByte(g + add), clampByte(b + add)];
  }

  return [r, g, b];
}

/**
 * Bakes a transformed offscreen Canvas for `skin` from the base sprite image.
 * Returns `null` when DOM canvas/2D context is unavailable (e.g. headless Vitest).
 */
export function bakeSkinLivery(
  source: HTMLImageElement,
  skin: SkinSpec
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const srcW = source.naturalWidth || source.width;
  const srcH = source.naturalHeight || source.height;
  if (srcW <= 0 || srcH <= 0) return null;

  const livery = skin.livery;
  if (!hasVisibleLiveryTransform(livery)) return null;

  // Cap baking dimension at 512px for crisp detail and <3ms one-time bake
  const scale = Math.min(1, 512 / Math.max(srcW, srcH));
  const w = Math.max(1, Math.round(srcW * scale));
  const h = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);

  let imgData: ImageData;
  try {
    imgData = ctx.getImageData(0, 0, w, h);
  } catch {
    return null;
  }

  const data = imgData.data;
  const hueShift = ((livery?.hueShiftDeg ?? 0) / 360) % 1;
  const satMult = livery?.saturate ?? 1;
  const brightMult = livery?.brightness ?? 1;
  const contrastMult = livery?.contrast ?? 1;
  const tintAlpha = livery?.tintColor ? Math.max(0, Math.min(0.85, livery.tintAlpha ?? 0)) : 0;
  const tintRgb = livery?.tintColor ? parseHexRgb(livery.tintColor) : null;
  const rimRgb = livery?.rimGlowColor ? parseHexRgb(livery.rimGlowColor) : null;
  const finish: SkinFinish = livery?.finish ?? 'matte';

  // Copy original alpha for crisp inner-rim edge detection when rimGlowColor is set
  const alphaSnapshot = rimRgb ? new Uint8Array(w * h) : null;
  if (alphaSnapshot) {
    for (let i = 0; i < w * h; i++) {
      alphaSnapshot[i] = data[i * 4 + 3];
    }
  }
  const rimStride = Math.max(2, Math.round(Math.min(w, h) * 0.014));

  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const a = data[idx + 3];
      if (a === 0) continue;

      let r = data[idx];
      let g = data[idx + 1];
      let b = data[idx + 2];

      // 1. Hue shift & saturation in HSL space
      if (Math.abs(hueShift) > 0.001 || Math.abs(satMult - 1) > 0.01) {
        const [hh, ss, ll] = rgbToHsl(r, g, b);
        let nh = (hh + hueShift) % 1;
        if (nh < 0) nh += 1;
        const ns = Math.max(0, Math.min(1, ss * satMult));
        [r, g, b] = hslToRgb(nh, ns, ll);
      }

      // 2. Brightness & contrast
      if (Math.abs(brightMult - 1) > 0.01) {
        r *= brightMult;
        g *= brightMult;
        b *= brightMult;
      }
      if (Math.abs(contrastMult - 1) > 0.01) {
        r = (r - 128) * contrastMult + 128;
        g = (g - 128) * contrastMult + 128;
        b = (b - 128) * contrastMult + 128;
      }
      r = clampByte(r);
      g = clampByte(g);
      b = clampByte(b);

      // 3. Hybrid tint preserving dark ink lines and bright highlights
      if (tintRgb && tintAlpha > 0.01) {
        const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
        // Weight tint strongest in midtones so dark outlines stay crisp and speculars pop
        const midWeight = Math.min(1, Math.max(0.28, 1 - Math.abs(lum - 0.52) * 1.15));
        const ta = tintAlpha * midWeight;
        const multR = (r * tintRgb[0]) / 255;
        const multG = (g * tintRgb[1]) / 255;
        const multB = (b * tintRgb[2]) / 255;
        const blendedR = multR * 0.45 + tintRgb[0] * 0.55;
        const blendedG = multG * 0.45 + tintRgb[1] * 0.55;
        const blendedB = multB * 0.45 + tintRgb[2] * 0.55;
        r = clampByte(r * (1 - ta) + blendedR * ta);
        g = clampByte(g * (1 - ta) + blendedG * ta);
        b = clampByte(b * (1 - ta) + blendedB * ta);
      }

      // 4. Material finish pass (metallic / holographic / ink / gloss)
      if (finish !== 'matte') {
        [r, g, b] = applyFinishHighlight(r, g, b, x / w, ny, finish);
      }

      // 5. Crisp alpha-silhouette inner rim glow
      if (rimRgb && alphaSnapshot && a > 36) {
        const up = y >= rimStride ? alphaSnapshot[(y - rimStride) * w + x] : 0;
        const dn = y + rimStride < h ? alphaSnapshot[(y + rimStride) * w + x] : 0;
        const lf = x >= rimStride ? alphaSnapshot[y * w + (x - rimStride)] : 0;
        const rt = x + rimStride < w ? alphaSnapshot[y * w + (x + rimStride)] : 0;
        const minNeighbor = Math.min(up, dn, lf, rt);
        if (minNeighbor < 130) {
          const edgeStrength = ((130 - minNeighbor) / 130) * 0.58;
          r = clampByte(r * (1 - edgeStrength) + rimRgb[0] * edgeStrength);
          g = clampByte(g * (1 - edgeStrength) + rimRgb[1] * edgeStrength);
          b = clampByte(b * (1 - edgeStrength) + rimRgb[2] * edgeStrength);
        }
      }

      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      // data[idx + 3] untouched -> exact original crisp alpha
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/** True when the skin uses a bespoke sprite under `skins/` (never hue-shifted/tinted). */
export function isBespokeSkinSprite(spriteFile: string): boolean {
  return spriteFile.startsWith('skins/');
}

/**
 * Returns the visually transformed cached sprite (`HTMLCanvasElement` or unmodified
 * `HTMLImageElement`) for a given base image and `SkinSpec`.
 * Bespoke `skins/` sprites skip hue/tint baking and preserve their authored art directly
 * (only applying optional subtle rimGlowColor if explicitly requested).
 */
export function getOrBakeSkinSprite(
  source: HTMLImageElement,
  skin: SkinSpec
): HTMLImageElement | HTMLCanvasElement {
  if (isBespokeSkinSprite(skin.spriteFile)) {
    const rim = skin.livery?.rimGlowColor;
    if (!rim) return source;
    const cacheKey = `${skin.id}:${skin.spriteFile}`;
    const cached = bakedSkinCache.get(cacheKey);
    if (cached) return cached;
    const baked = bakeSkinLivery(source, { ...skin, livery: { rimGlowColor: rim, finish: 'matte' } });
    if (!baked) return source;
    bakedSkinCache.set(cacheKey, baked);
    return baked;
  }
  if (!hasVisibleLiveryTransform(skin.livery)) return source;
  const cacheKey = `${skin.id}:${skin.spriteFile}`;
  const cached = bakedSkinCache.get(cacheKey);
  if (cached) return cached;
  const baked = bakeSkinLivery(source, skin);
  if (!baked) return source;
  bakedSkinCache.set(cacheKey, baked);
  return baked;
}

export function clearBakedSkinCache(): void {
  bakedSkinCache.clear();
}

export function hasCachedSkin(skinId: SkinId, spriteFile: string): boolean {
  return bakedSkinCache.has(`${skinId}:${spriteFile}`);
}
