/**
 * World-locked 16-bit pixel-art tile bakery.
 * Converts cached 256×256 DZI tiles into crisp, palette-quantized pixel tiles
 * on demand so every pixel block and 4×4 Bayer dither dot stays anchored to the
 * Beijing map geometry (zero pixel swimming or shimmer during flight/roll/zoom).
 */

import type { DziLayerSpec, TileMetrics } from './dzi';
import type { Pixel16StyleParams } from './mapStyleConfig';
import type { TileDrawable } from './tileCache';

// Curated 32-color retro arcade palette harmonized with Sky Beijing's aircraft sprites.
const RETRO_PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  // Deep indigo-plum shadows (3)
  [28, 24, 38], [48, 42, 64], [74, 68, 92],
  // Vivid foliage greens (5)
  [32, 74, 52], [46, 112, 66], [76, 152, 74], [122, 186, 82], [172, 206, 104],
  // Turquoise / cobalt water (4)
  [30, 68, 112], [42, 108, 152], [56, 154, 174], [118, 198, 204],
  // Warm stone / sand / cream roads & courtyards (5)
  [124, 110, 96], [162, 144, 120], [198, 178, 146], [226, 208, 174], [246, 236, 212],
  // Terracotta / ochre / imperial gold roofs (5)
  [118, 54, 46], [168, 76, 54], [204, 114, 62], [222, 162, 68], [240, 204, 108],
  // Cool slate-blue buildings & hutong roofs (5)
  [68, 80, 98], [98, 114, 134], [134, 150, 168], [172, 186, 198], [210, 220, 226],
  // Warm earth & Western Hills mountain scrub (5)
  [90, 74, 64], [132, 102, 78], [166, 130, 92], [112, 126, 86], [154, 162, 112],
];

// Normalized zero-bias 4×4 Bayer ordered dithering thresholds.
const BAYER_4X4 = new Float32Array([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
].map((v) => v / 16 - 0.46875));

// 32×32×32 (5-bit/channel) nearest-palette RGB lookup table for O(1) quantization.
let paletteLut: Uint8Array | null = null;

function getPaletteLut(): Uint8Array {
  if (paletteLut) return paletteLut;
  const lut = new Uint8Array(32 * 32 * 32 * 3);
  const palLen = RETRO_PALETTE.length;
  let ptr = 0;

  for (let ri = 0; ri < 32; ri += 1) {
    const r = (ri * 255) / 31;
    for (let gi = 0; gi < 32; gi += 1) {
      const g = (gi * 255) / 31;
      for (let bi = 0; bi < 32; bi += 1) {
        const b = (bi * 255) / 31;
        let bestDist = Infinity;
        let bestIdx = 0;
        for (let p = 0; p < palLen; p += 1) {
          const [pr, pg, pb] = RETRO_PALETTE[p];
          const dr = r - pr;
          const dg = g - pg;
          const db = b - pb;
          const dist = dr * dr * 2 + dg * dg * 4 + db * db * 3;
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = p;
          }
        }
        const [br, bg, bb] = RETRO_PALETTE[bestIdx];
        lut[ptr++] = br;
        lut[ptr++] = bg;
        lut[ptr++] = bb;
      }
    }
  }

  paletteLut = lut;
  return lut;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Maps the UI `pixelSize` slider (2..8) to a per-256px tile grid count that is
 * strictly a multiple of 4 so the 4×4 Bayer matrix stays seamless across tiles.
 */
export function resolveTileGridCells(pixelSize: number): number {
  const raw = Math.round(256 / Math.max(2, Math.min(8, pixelSize)));
  const snapped = Math.max(32, Math.min(128, Math.round(raw / 4) * 4));
  return snapped;
}

function paramsSignature(p: Pixel16StyleParams): string {
  return `${resolveTileGridCells(p.pixelSize)}|${p.paletteMix.toFixed(2)}|${p.dither.toFixed(2)}|${p.outline.toFixed(2)}`;
}

export class PixelTileBakery {
  private maxEntries: number;
  private readonly cache = new Map<string, HTMLCanvasElement>();
  private scratchCanvas: HTMLCanvasElement | null = null;
  private scratchCtx: CanvasRenderingContext2D | null = null;
  private activeSig = '';
  private gradedBuf = new Float32Array(0);
  private lumaBuf = new Float32Array(0);

  constructor(maxEntries = 360) {
    this.maxEntries = maxEntries;
  }

  setMaxEntries(maxEntries: number): void {
    this.maxEntries = Math.max(8, Math.round(maxEntries));
    this.evictIfNeeded();
  }

  /**
   * Returns a cached world-locked 16-bit pixel canvas cropped to the tile's
   * non-overlapping core, or null if Canvas2D is unavailable (headless tests).
   */
  getBakedTile(
    layer: DziLayerSpec,
    metrics: TileMetrics,
    rawTile: TileDrawable,
    params: Pixel16StyleParams
  ): HTMLCanvasElement | null {
    if (typeof document === 'undefined') return null;

    const sig = paramsSignature(params);
    if (sig !== this.activeSig) {
      this.clearCache();
      this.activeSig = sig;
    }

    const key = `${layer.id}:${metrics.level}:${metrics.col}:${metrics.row}`;
    const existing = this.cache.get(key);
    if (existing) {
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing;
    }

    const baked = this.bake(metrics, rawTile, params);
    if (!baked) return null;

    this.cache.set(key, baked);
    this.evictIfNeeded();
    return baked;
  }

  dispose(): void {
    this.clearCache();
    if (this.scratchCanvas) {
      this.scratchCanvas.width = 0;
      this.scratchCanvas.height = 0;
    }
    this.scratchCanvas = null;
    this.scratchCtx = null;
    this.activeSig = '';
  }

  private clearCache(): void {
    for (const canvas of this.cache.values()) {
      canvas.width = 0;
      canvas.height = 0;
    }
    this.cache.clear();
  }

  private evictIfNeeded(): void {
    if (this.cache.size <= this.maxEntries) return;
    for (const [key, canvas] of this.cache.entries()) {
      if (this.cache.size <= this.maxEntries) break;
      canvas.width = 0;
      canvas.height = 0;
      this.cache.delete(key);
    }
  }

  private bake(
    metrics: TileMetrics,
    rawTile: TileDrawable,
    params: Pixel16StyleParams
  ): HTMLCanvasElement | null {
    const tileCells = resolveTileGridCells(params.pixelSize);
    const gw = Math.max(1, Math.round((metrics.coreW / 256) * tileCells));
    const gh = Math.max(1, Math.round((metrics.coreH / 256) * tileCells));

    if (!this.scratchCanvas) {
      this.scratchCanvas = document.createElement('canvas');
      this.scratchCtx = this.scratchCanvas.getContext('2d', { willReadFrequently: true });
    }
    const sCanvas = this.scratchCanvas;
    const sCtx = this.scratchCtx;
    if (!sCanvas || !sCtx) return null;

    if (sCanvas.width !== gw || sCanvas.height !== gh) {
      sCanvas.width = gw;
      sCanvas.height = gh;
    }

    // High-quality box downsample collapses noisy satellite specks into clean blocks.
    sCtx.clearRect(0, 0, gw, gh);
    sCtx.imageSmoothingEnabled = true;
    sCtx.imageSmoothingQuality = 'high';
    try {
      sCtx.drawImage(
        rawTile as CanvasImageSource,
        metrics.padLeft,
        metrics.padTop,
        metrics.coreW,
        metrics.coreH,
        0,
        0,
        gw,
        gh
      );
    } catch {
      return null;
    }

    const imgData = sCtx.getImageData(0, 0, gw, gh);
    const data = imgData.data;
    const count = gw * gh;

    if (this.gradedBuf.length < count * 3) {
      this.gradedBuf = new Float32Array(count * 3);
      this.lumaBuf = new Float32Array(count);
    }
    const graded = this.gradedBuf;
    const luma = this.lumaBuf;

    // Pass 1: Pre-quantization arcade color grade (foliage green, turquoise water, warm stone).
    for (let idx = 0; idx < count; idx += 1) {
      const p4 = idx * 4;
      const a = data[p4 + 3];
      if (a === 0) {
        luma[idx] = 0;
        continue;
      }
      let r = Math.pow(clamp01((data[p4] / 255 - 0.03) * 1.12), 0.94);
      let g = Math.pow(clamp01((data[p4 + 1] / 255 - 0.03) * 1.12), 0.94);
      let b = Math.pow(clamp01((data[p4 + 2] / 255 - 0.03) * 1.12), 0.94);

      const y0 = 0.299 * r + 0.587 * g + 0.114 * b;
      r = (y0 + (r - y0) * 1.52) * 1.04;
      g = (y0 + (g - y0) * 1.52) * 1.01;
      b = (y0 + (b - y0) * 1.52) * 0.95;

      const gMask = smoothstep(0.01, 0.12, g - Math.max(r, b) * 0.94);
      r += -0.03 * gMask;
      g += 0.09 * gMask;
      b += -0.02 * gMask;

      const y1 = 0.299 * r + 0.587 * g + 0.114 * b;
      const wMask = smoothstep(0.02, 0.13, b - r * 1.04) * smoothstep(0.14, 0.26, y1);
      r = clamp01(r - 0.04 * wMask);
      g = clamp01(g + 0.04 * wMask);
      b = clamp01(b + 0.11 * wMask);

      const p3 = idx * 3;
      graded[p3] = r;
      graded[p3 + 1] = g;
      graded[p3 + 2] = b;
      luma[idx] = 0.299 * r + 0.587 * g + 0.114 * b;
    }

    // Pass 2: Seamless 4×4 Bayer dithering + O(1) 32-color palette LUT + 1-pixel ink outline.
    const lut = getPaletteLut();
    const ditherAmp = 0.14 * params.dither;
    const palMix = params.paletteMix;
    const outlineStr = params.outline * 0.78;
    const doOutline = outlineStr > 0.004;

    for (let y = 0; y < gh; y += 1) {
      const by = (y & 3) << 2;
      const rowOff = y * gw;
      const yUp = y > 0 ? rowOff - gw : rowOff;
      const yDn = y + 1 < gh ? rowOff + gw : rowOff;

      for (let x = 0; x < gw; x += 1) {
        const idx = rowOff + x;
        const p4 = idx * 4;
        if (data[p4 + 3] === 0) continue;

        const p3 = idx * 3;
        const gr = graded[p3];
        const gg = graded[p3 + 1];
        const gb = graded[p3 + 2];

        const dither = BAYER_4X4[by | (x & 3)] * ditherAmp;
        const dr = clamp01(gr + dither);
        const dg = clamp01(gg + dither);
        const db = clamp01(gb + dither);

        const lutIdx = (((dr * 31 + 0.5) | 0) << 10) | (((dg * 31 + 0.5) | 0) << 5) | ((db * 31 + 0.5) | 0);
        const lOff = lutIdx * 3;
        let outR = gr * 255 + (lut[lOff] - gr * 255) * palMix;
        let outG = gg * 255 + (lut[lOff + 1] - gg * 255) * palMix;
        let outB = gb * 255 + (lut[lOff + 2] - gb * 255) * palMix;

        if (doOutline) {
          const lC = luma[idx];
          const xL = x > 0 ? x - 1 : x;
          const xR = x + 1 < gw ? x + 1 : x;
          const rise = Math.max(
            luma[rowOff + xL] - lC,
            luma[rowOff + xR] - lC,
            luma[yUp + x] - lC,
            luma[yDn + x] - lC
          );
          if (rise > 0.085) {
            const ink = smoothstep(0.085, 0.24, rise) * outlineStr;
            outR += (28 - outR) * ink;
            outG += (24 - outG) * ink;
            outB += (38 - outB) * ink;
          }
        }

        data[p4] = outR + 0.5;
        data[p4 + 1] = outG + 0.5;
        data[p4 + 2] = outB + 0.5;
      }
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = gw;
    outCanvas.height = gh;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return null;
    outCtx.putImageData(imgData, 0, 0);
    return outCanvas;
  }
}
